// Signed login tokens (HS256, the same format as a "JWT"), made with node:crypto.
//
//   header.payload.signature      (each part is base64url text)
//
// The payload says WHO (sub), WHAT ROLE, and WHEN IT STOPS WORKING (exp).
// The signature is an HMAC of header+payload made with a secret only the
// server knows. If anyone edits even one letter, the signature no longer
// matches and the token is refused.
//
// Safety rules in verifyToken:
//   - the header must say alg = "HS256", exactly. "none" or any other algorithm
//     is refused, so nobody can ask us to skip the check;
//   - the token must not be expired;
//   - the signature is compared in constant time.

const { createHmac, timingSafeEqual } = require("node:crypto");
const { DomainError } = require("../errors");

const MAX_TOKEN_LENGTH = 2048;
const CLOCK_SKEW_SECONDS = 60;
const PART = /^[A-Za-z0-9_-]+$/;

const nowInSeconds = () => Math.floor(Date.now() / 1000);
const encode = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");

function requireSecret(secret) {
  if (typeof secret !== "string" || secret.length < 32) {
    throw new Error("the token secret must be text of at least 32 characters");
  }
}

const signature = (data, secret) => createHmac("sha256", secret).update(data).digest();

// payload: { sub, role }. We add iat (issued at) and exp (expires at).
function signToken(payload, secret, { now = nowInSeconds, ttlSeconds = 7200 } = {}) {
  requireSecret(secret);
  const issuedAt = now();
  const body = { ...payload, iat: issuedAt, exp: issuedAt + ttlSeconds }; // they cannot be overridden
  const data = `${encode({ alg: "HS256", typ: "JWT" })}.${encode(body)}`;
  return `${data}.${signature(data, secret).toString("base64url")}`;
}

function readJson(part) {
  try {
    const value = JSON.parse(Buffer.from(part, "base64url").toString("utf8"));
    return value !== null && typeof value === "object" && !Array.isArray(value) ? value : null;
  } catch {
    return null;
  }
}

// Returns the payload, or throws UNAUTHENTICATED. It never says WHY (no hints for attackers).
function verifyToken(token, secret, { now = nowInSeconds } = {}) {
  requireSecret(secret);
  const refuse = () => { throw new DomainError("UNAUTHENTICATED"); };

  if (typeof token !== "string" || token.length > MAX_TOKEN_LENGTH) refuse();
  const parts = token.split(".");
  if (parts.length !== 3 || !parts.every((part) => PART.test(part))) refuse();
  const [headerPart, payloadPart, signaturePart] = parts;

  const header = readJson(headerPart);
  if (!header || header.alg !== "HS256" || (header.typ !== undefined && header.typ !== "JWT")) refuse();

  const given = Buffer.from(signaturePart, "base64url");
  const expected = signature(`${headerPart}.${payloadPart}`, secret);
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) refuse();

  const payload = readJson(payloadPart);
  if (!payload) refuse();
  if (typeof payload.sub !== "string" || payload.sub === "") refuse();
  if (!Number.isFinite(payload.exp) || !Number.isFinite(payload.iat)) refuse();
  const current = now();
  if (payload.exp <= current) refuse(); // expired
  if (payload.iat > current + CLOCK_SKEW_SECONDS) refuse(); // from the future
  return payload;
}

module.exports = { signToken, verifyToken };
