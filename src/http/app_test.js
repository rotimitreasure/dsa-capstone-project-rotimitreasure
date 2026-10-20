const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createApp } = require("./app");
const { createRouter } = require("./router");
const { DomainError } = require("../errors");
const { getConfig } = require("../config");

// A temporary website folder, with a SECRET file next to it (outside public/).
const base = fs.mkdtempSync(path.join(os.tmpdir(), "ticketing-test-"));
const publicDir = path.join(base, "public");
fs.mkdirSync(publicDir);
fs.writeFileSync(path.join(publicDir, "index.html"), "<h1>Home page</h1>");
fs.writeFileSync(path.join(publicDir, "style.css"), "body { color: black; }");
fs.writeFileSync(path.join(publicDir, ".hidden"), "hidden");
fs.writeFileSync(path.join(base, "secret.txt"), "TOP-SECRET");

const logged = [];
const router = createRouter();
router.get("/api/events/:id", ({ params }) => ({ status: 200, body: { id: params.id } }));
router.post("/api/echo", ({ body }) => ({ status: 201, body: { got: body } }));
router.get("/api/domain-error", () => {
  throw new DomainError("SOLD_OUT");
});
router.get("/api/crash", () => {
  throw new Error("secret database password is hunter2");
});

const server = createApp({ router, publicDir, logger: (error) => logged.push(error) });
let port;

test.before(async () => {
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  port = server.address().port;
});

test.after(async () => {
  await new Promise((resolve) => server.close(resolve));
  fs.rmSync(base, { recursive: true, force: true });
});

// node:http does NOT tidy the path, so "../" reaches the server exactly as sent.
function request(rawPath, { method = "GET", body } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: "127.0.0.1", port, path: rawPath, method }, (res) => {
      let text = "";
      res.setEncoding("utf8");
      res.on("data", (chunk) => (text += chunk));
      res.on("end", () => {
        let json;
        try { json = JSON.parse(text); } catch { json = undefined; }
        resolve({ status: res.statusCode, headers: res.headers, text, json });
      });
    });
    req.on("error", reject);
    if (body !== undefined) req.write(body);
    req.end();
  });
}

const assertErrorShape = (res, status, code) => {
  assert.equal(res.status, status);
  assert.match(res.headers["content-type"], /application\/json/);
  assert.deepEqual(Object.keys(res.json), ["error"]);
  assert.deepEqual(Object.keys(res.json.error).sort(), ["code", "message"]);
  assert.equal(res.json.error.code, code);
};

// ---- /health: one real HTTP request ---------------------------------------

test("GET /health answers {\"status\":\"ok\"} with 200", async () => {
  const res = await request("/health");
  assert.equal(res.status, 200);
  assert.match(res.headers["content-type"], /application\/json/);
  assert.deepEqual(res.json, { status: "ok" });
});

test("fetch (the same call a browser makes) also works", async () => {
  const res = await fetch(`http://127.0.0.1:${port}/health`);
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { status: "ok" });
});

test("HEAD /health sends the headers and no body", async () => {
  const res = await request("/health", { method: "HEAD" });
  assert.equal(res.status, 200);
  assert.equal(res.text, "");
});

// ---- the API: errors always have the same shape ---------------------------

test("an unknown /api path is a JSON 404", async () => {
  assertErrorShape(await request("/api/nope"), 404, "NOT_FOUND");
  assertErrorShape(await request("/api"), 404, "NOT_FOUND");
});

test("the wrong method on a real path is a JSON 405 with an Allow header", async () => {
  const res = await request("/health", { method: "POST" });
  assertErrorShape(res, 405, "METHOD_NOT_ALLOWED");
  assert.equal(res.headers.allow, "GET");
});

test("bad JSON in a request body is a JSON 400", async () => {
  const res = await request("/api/echo", { method: "POST", body: "{ not json" });
  assertErrorShape(res, 400, "BAD_JSON");
});

test("good JSON reaches the handler, and a handler can choose the status", async () => {
  const res = await request("/api/echo", { method: "POST", body: JSON.stringify({ hello: "world" }) });
  assert.equal(res.status, 201);
  assert.deepEqual(res.json, { got: { hello: "world" } });
});

test("an empty body is allowed and arrives as undefined", async () => {
  const res = await request("/api/echo", { method: "POST" });
  assert.equal(res.status, 201);
  assert.deepEqual(res.json, {});
});

test("a body over 1 MB is a JSON 413", async () => {
  const res = await request("/api/echo", { method: "POST", body: JSON.stringify({ big: "x".repeat(1024 * 1024 + 10) }) });
  assertErrorShape(res, 413, "PAYLOAD_TOO_LARGE");
});

test("route params reach the handler", async () => {
  const res = await request("/api/events/abc123");
  assert.deepEqual(res.json, { id: "abc123" });
});

test("a DomainError becomes the right status and a safe message", async () => {
  const res = await request("/api/domain-error");
  assertErrorShape(res, 409, "SOLD_OUT");
  assert.equal(res.json.error.message, "Not enough tickets left");
});

test("an unexpected crash is a plain 500 and NO details reach the client", async () => {
  logged.length = 0;
  const res = await request("/api/crash");
  assertErrorShape(res, 500, "INTERNAL_ERROR");
  assert.equal(res.json.error.message, "Something went wrong");
  assert.ok(!res.text.includes("hunter2"), "the secret must not be sent");
  assert.ok(!res.text.includes("at "), "no stack trace");
  assert.ok(!res.text.includes("crash"), "no internal names");
  // ...but the server DID log it, so the developer can still find the cause.
  assert.equal(logged.length, 1);
  assert.match(logged[0].message, /hunter2/);
});

test("a broken % in the URL is a JSON 400, not a crash", async () => {
  assertErrorShape(await request("/%E0%A4%A"), 400, "VALIDATION");
});

// ---- static files ----------------------------------------------------------

test("/ serves public/index.html", async () => {
  const res = await request("/");
  assert.equal(res.status, 200);
  assert.match(res.headers["content-type"], /text\/html/);
  assert.equal(res.text, "<h1>Home page</h1>");
});

test("a file is served with the right content type", async () => {
  const res = await request("/style.css");
  assert.equal(res.status, 200);
  assert.match(res.headers["content-type"], /text\/css/);
  assert.equal(res.headers["x-content-type-options"], "nosniff");
});

test("a file that does not exist is a JSON 404", async () => {
  assertErrorShape(await request("/missing.html"), 404, "NOT_FOUND");
});

test("a path can NEVER escape public/", async () => {
  const attacks = [
    "/../secret.txt",
    "/../../secret.txt",
    "/%2e%2e/secret.txt",
    "/%2E%2E%2Fsecret.txt",
    "/..%2fsecret.txt",
    "/a/../../secret.txt",
    "/%252e%252e/secret.txt",
    "//secret.txt",
    "/..\\secret.txt",
    "/.hidden",
    "/%2ehidden",
  ];
  for (const attack of attacks) {
    const res = await request(attack);
    assert.ok(!res.text.includes("TOP-SECRET"), `leaked through ${attack}`);
    assert.ok(!res.text.includes("hidden"), `leaked hidden file through ${attack}`);
    assert.ok(res.status === 404 || res.status === 400, `${attack} gave ${res.status}`);
  }
});

test("a NUL byte in a path is refused", async () => {
  assertErrorShape(await request("/index.html%00.png"), 400, "VALIDATION");
});

test("a symlink inside public/ that points outside is not followed", async (t) => {
  try {
    fs.symlinkSync(path.join(base, "secret.txt"), path.join(publicDir, "link.txt"));
  } catch {
    t.skip("this file system does not allow symlinks");
    return;
  }
  const res = await request("/link.txt");
  assert.ok(!res.text.includes("TOP-SECRET"));
  assertErrorShape(res, 404, "NOT_FOUND");
});

test("POST to a static path is a JSON 405", async () => {
  assertErrorShape(await request("/index.html", { method: "POST", body: "{}" }), 405, "METHOD_NOT_ALLOWED");
});

// ---- config -----------------------------------------------------------------

test("the port comes from PORT, and defaults to 3000", () => {
  assert.equal(getConfig({}).port, 3000);
  assert.equal(getConfig({ PORT: "" }).port, 3000);
  assert.equal(getConfig({ PORT: "4000" }).port, 4000);
  assert.equal(getConfig({ PORT: "0" }).port, 0);
});

test("a bad PORT stops the server from starting, with a clear message", () => {
  for (const bad of ["abc", "-1", "3000.5", "70000", "80 80"]) {
    assert.throws(() => getConfig({ PORT: bad }), /PORT must be/, bad);
  }
});
