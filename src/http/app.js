// The web server, built on node:http only.
//
// This is the TOP layer. It turns HTTP into a plain call and turns the result
// (or the error) back into HTTP. It must NOT contain business rules: those live
// in the domain files (event.js, bookingStateMachine.js, ...).
//
// Every error the client sees has the same shape:
//   { "error": { "code": "NOT_FOUND", "message": "Not found" } }
// A stack trace or an internal message NEVER reaches the client.

const http = require("node:http");
const fs = require("node:fs/promises");
const path = require("node:path");
const { DomainError } = require("../errors");
const { createRouter } = require("./router");
const { BASE_HEADERS, PAGE_HEADERS, HSTS } = require("./securityHeaders");

const MAX_BODY_BYTES = 1024 * 1024; // 1 MB
const BODY_METHODS = new Set(["POST", "PUT", "PATCH"]);

// One place that turns a domain error code into an HTTP status and a safe message.
const ERRORS = {
  VALIDATION: [400, "The request was not valid"],
  BAD_JSON: [400, "The request body is not valid JSON"],
  INVALID_PRICE: [400, "The price was not valid"],
  INVALID_CAPACITY: [400, "The capacity was not valid"],
  NOT_FOUND: [404, "Not found"],
  TICKET_TIER_NOT_FOUND: [404, "Ticket tier not found"],
  BOOKING_NOT_FOUND: [404, "Booking not found"],
  METHOD_NOT_ALLOWED: [405, "Method not allowed"],
  SOLD_OUT: [409, "Not enough tickets left"],
  INVALID_STATE: [409, "That is not allowed in the current state"],
  INVALID_TRANSITION: [409, "That booking cannot move to that status"],
  ALREADY_CANCELLED: [409, "The booking is already cancelled"],
  DUPLICATE_BOOKING_REFERENCE: [409, "That booking reference is already used"],
  DUPLICATE_TICKET_TIER: [409, "That ticket tier already exists"],
  PAYLOAD_TOO_LARGE: [413, "The request body is too large"],
  UNAUTHENTICATED: [401, "Please log in"],
  INVALID_CREDENTIALS: [401, "Wrong email or password"],
  EMAIL_TAKEN: [409, "That email is already registered"],
  FORBIDDEN: [403, "You are not allowed to do that"],
  PAYMENT_DECLINED: [402, "The payment was declined"],
  // Build 8
  EVENT_STARTED: [409, "The event has already started"],
  BOOKING_EXPIRED: [409, "The time to pay for this booking has run out"],
  NOT_SOLD_OUT: [409, "This ticket tier still has seats: book one instead"],
  ALREADY_ON_WAITLIST: [409, "You are already on the waitlist for this ticket tier"],
  OFFER_EXPIRED: [409, "The time to accept this offer has run out"],
  NO_OFFER: [409, "There is no offer to accept"],
  WAITLIST_ENTRY_NOT_FOUND: [404, "Waitlist entry not found"],
  REFUND_FAILED: [502, "The refund could not be paid out"],
  // Build 11
  ALREADY_ASSIGNED: [409, "You already work this event"],
  REQUEST_PENDING: [409, "You already asked to work this event: the organizer has not answered yet"],
  REQUEST_NOT_FOUND: [404, "Request not found"],
  // Build 10
  IMAGE_INVALID: [400, "Please choose a JPG, PNG or WebP picture"],
  IMAGE_TOO_LARGE: [413, "That picture is too big. Please choose a smaller one"],
  // Build 9
  INVALID_TICKET: [400, "This ticket code is not valid"],
  WRONG_EVENT: [409, "This ticket is for a different event"],
  DUPLICATE_SCAN: [409, "This ticket was already used"],
  TICKET_CANCELLED: [409, "This booking was cancelled or refunded"],
  STAFF_NOT_FOUND: [404, "There is no staff account with that email"],
  RATE_LIMITED: [429, "Too many attempts. Please wait a moment and try again"],
};

// A few errors carry one extra fact the screen needs. Only these fields are
// ever sent, so an internal detail cannot leak by accident.
const SAFE_DETAILS = {
  DUPLICATE_SCAN: ["checkedInAt"],
  RATE_LIMITED: ["retryAfterSeconds"],
};

const CONTENT_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".ico": "image/x-icon",
  ".webp": "image/webp",
  ".ttf": "font/ttf",
  ".woff2": "font/woff2",
  ".webmanifest": "application/manifest+json",
};

function sendJson(res, status, body, { head = false, headers = {} } = {}) {
  const text = JSON.stringify(body);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(text),
    "Cache-Control": "no-store",
    ...(res.baseHeaders ?? BASE_HEADERS),
    ...headers,
  });
  res.end(head ? undefined : text);
}

// Turn ANY error into the standard shape. Unknown errors become a plain 500.
function sendError(res, error, logger, head = false) {
  if (res.headersSent) {
    res.destroy();
    return;
  }
  let status = 500;
  let code = "INTERNAL_ERROR";
  let message = "Something went wrong";
  let details;
  if (error instanceof DomainError && ERRORS[error.code]) {
    [status, message] = ERRORS[error.code];
    code = error.code;
    const allowed = SAFE_DETAILS[code];
    if (allowed) {
      details = Object.fromEntries(allowed.filter((key) => error.details?.[key] !== undefined).map((key) => [key, error.details[key]]));
    }
  } else {
    // The real details stay on the SERVER, in the log. The client never sees them.
    logger(error);
  }
  const headers = error?.details?.allow ? { Allow: error.details.allow } : {};
  if (code === "RATE_LIMITED" && details?.retryAfterSeconds) headers["Retry-After"] = String(details.retryAfterSeconds);
  const body = details && Object.keys(details).length > 0 ? { error: { code, message, details } } : { error: { code, message } };
  sendJson(res, status, body, { head, headers });
}

// We read the path ourselves instead of using new URL(): the URL parser treats
// "//something" as a HOST name, which silently changes what the path means.
function parseUrl(req) {
  const raw = req.url || "";
  if (!raw.startsWith("/")) throw new DomainError("VALIDATION");
  const questionMark = raw.indexOf("?");
  return {
    pathname: questionMark === -1 ? raw : raw.slice(0, questionMark),
    query: new URLSearchParams(questionMark === -1 ? "" : raw.slice(questionMark + 1)),
  };
}

async function readJsonBody(req) {
  const chunks = [];
  let total = 0;
  let tooLarge = false;
  // Keep reading (so the response can still be sent) but stop storing.
  for await (const chunk of req) {
    total += chunk.length;
    if (total > MAX_BODY_BYTES) tooLarge = true;
    else chunks.push(chunk);
  }
  if (tooLarge) throw new DomainError("PAYLOAD_TOO_LARGE");
  const text = Buffer.concat(chunks).toString("utf8");
  if (text.trim() === "") return undefined;
  try {
    return JSON.parse(text);
  } catch {
    throw new DomainError("BAD_JSON");
  }
}

// ---- static files ------------------------------------------------------------

function isInside(root, target) {
  return target === root || target.startsWith(root + path.sep);
}

// Find a file inside publicDir, or throw NOT_FOUND. A path that tries to
// escape the folder (../, %2e%2e, symlinks, hidden files) is just "not found".
async function resolvePublicFile(publicDir, pathname) {
  let decoded;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    throw new DomainError("VALIDATION");
  }
  if (decoded.includes("\0")) throw new DomainError("VALIDATION");
  if (decoded.split("/").some((segment) => segment.startsWith("."))) {
    throw new DomainError("NOT_FOUND"); // no ../  and no hidden files like .env
  }

  try {
    const root = await fs.realpath(publicDir);
    let target = path.join(root, decoded);
    if (!isInside(root, target)) throw new DomainError("NOT_FOUND");

    target = await fs.realpath(target); // follows symlinks
    if (!isInside(root, target)) throw new DomainError("NOT_FOUND");

    if ((await fs.stat(target)).isDirectory()) {
      target = await fs.realpath(path.join(target, "index.html"));
      if (!isInside(root, target)) throw new DomainError("NOT_FOUND");
    }
    return target;
  } catch (error) {
    if (error instanceof DomainError) throw error;
    if (error.code === "ENOENT" || error.code === "ENOTDIR") throw new DomainError("NOT_FOUND");
    throw error;
  }
}

async function serveStatic(publicDir, pathname, method, res) {
  if (method !== "GET" && method !== "HEAD") throw new DomainError("METHOD_NOT_ALLOWED");
  const file = await resolvePublicFile(publicDir, pathname);
  const data = await fs.readFile(file);
  const isHtml = path.extname(file).toLowerCase() === ".html";
  const ext = path.extname(file).toLowerCase();
  const longLived = ext === ".ttf" || ext === ".woff2" || ext === ".webp" || ext === ".svg" || ext === ".png" || ext === ".jpg";
  res.writeHead(200, {
    ...(isHtml ? PAGE_HEADERS : {}),
    ...(res.baseHeaders ?? BASE_HEADERS),
    "Content-Type": CONTENT_TYPES[ext] || "application/octet-stream",
    "Content-Length": data.length,
    "Cache-Control": longLived ? "public, max-age=604800" : "no-cache",
  });
  res.end(method === "HEAD" ? undefined : data);
}

// ---- the app -----------------------------------------------------------------

// createApp returns a node:http Server that is NOT listening yet.
// Handlers get ({ params, query, body, headers }) and return { status, body }.
//   trustProxy: true behind Render/Vercel, so the visitor's real address
//               (X-Forwarded-For) is used for rate limiting, and HSTS is sent.
function createApp({
  router = createRouter(),
  publicDir = path.join(__dirname, "..", "..", "public"),
  logger = console.error,
  trustProxy = false,
} = {}) {
  if (!router.match("GET", "/health")) {
    router.get("/health", () => ({ status: 200, body: { status: "ok" } }));
  }

  // Who is asking? Behind a proxy the first X-Forwarded-For address is the visitor.
  function clientIp(req) {
    if (trustProxy) {
      const forwarded = String(req.headers["x-forwarded-for"] ?? "").split(",")[0].trim();
      if (forwarded) return forwarded;
    }
    return req.socket.remoteAddress ?? "unknown";
  }

  async function handle(req, res) {
    res.baseHeaders = trustProxy ? { ...BASE_HEADERS, ...HSTS } : BASE_HEADERS;
    const { pathname, query } = parseUrl(req);
    const isHead = req.method === "HEAD";
    const method = isHead ? "GET" : req.method; // HEAD uses the GET route

    const match = router.match(method, pathname);
    if (match) {
      const body = BODY_METHODS.has(method) ? await readJsonBody(req) : undefined;
      const result = (await match.handler({ params: match.params, query, body, headers: req.headers, ip: clientIp(req) })) || {};
      const status = result.status ?? 200;
      if (result.raw) { // a file, not JSON (an event's picture)
        res.writeHead(status, {
          // Nothing in a picture may ever run as a script or a page.
          "Content-Security-Policy": "default-src 'none'; sandbox",
          "Content-Type": result.contentType,
          "Content-Length": result.raw.length,
          "Cache-Control": "public, max-age=31536000, immutable", // the ?v= in the address changes with the picture
          ...(res.baseHeaders ?? BASE_HEADERS),
        });
        res.end(isHead ? undefined : result.raw);
        return;
      }
      if (status === 204 || result.body === undefined) {
        res.writeHead(status, res.baseHeaders ?? BASE_HEADERS);
        res.end();
        return;
      }
      sendJson(res, status, result.body, { head: isHead });
      return;
    }

    const allowed = router.allowedMethods(pathname);
    if (allowed.length > 0) {
      throw new DomainError("METHOD_NOT_ALLOWED", { allow: allowed.join(", ") });
    }
    if (pathname === "/api" || pathname.startsWith("/api/")) {
      throw new DomainError("NOT_FOUND");
    }
    await serveStatic(publicDir, pathname, req.method, res);
  }

  return http.createServer((req, res) => {
    handle(req, res).catch((error) => sendError(res, error, logger, req.method === "HEAD"));
  });
}

module.exports = { createApp };
