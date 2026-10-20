const test = require("node:test");
const assert = require("node:assert/strict");
const { createRouter } = require("./router");

const noop = () => ({ status: 200, body: {} });

test("matches a fixed path by method", () => {
  const router = createRouter().get("/health", noop);
  assert.ok(router.match("GET", "/health"));
  assert.equal(router.match("POST", "/health"), null);
  assert.equal(router.match("GET", "/other"), null);
});

test("captures :params", () => {
  const router = createRouter().get("/api/events/:eventId/tiers/:tierId", noop);
  const match = router.match("GET", "/api/events/e1/tiers/t9");
  assert.deepEqual(match.params, { eventId: "e1", tierId: "t9" });
});

test("a path with a different number of parts does not match", () => {
  const router = createRouter().get("/api/events/:id", noop);
  assert.equal(router.match("GET", "/api/events"), null);
  assert.equal(router.match("GET", "/api/events/e1/extra"), null);
});

test("the same path can have different handlers for different methods", () => {
  const getHandler = () => "get";
  const postHandler = () => "post";
  const router = createRouter().get("/api/events", getHandler).post("/api/events", postHandler);
  assert.equal(router.match("GET", "/api/events").handler, getHandler);
  assert.equal(router.match("POST", "/api/events").handler, postHandler);
});

test("a trailing slash makes no difference", () => {
  const router = createRouter().get("/health", noop);
  assert.ok(router.match("GET", "/health/"));
});

test("params are decoded, and a bad % sequence is VALIDATION", () => {
  const router = createRouter().get("/api/events/:id", noop);
  assert.equal(router.match("GET", "/api/events/a%20b").params.id, "a b");
  assert.throws(() => router.match("GET", "/api/events/%E0%A4%A"), { code: "VALIDATION" });
});

test("allowedMethods lists every method that exists for a path", () => {
  const router = createRouter().get("/api/events/:id", noop).delete("/api/events/:id", noop);
  assert.deepEqual(router.allowedMethods("/api/events/7").sort(), ["DELETE", "GET"]);
  assert.deepEqual(router.allowedMethods("/nothing"), []);
});

test("bad route definitions are refused when they are written, not when used", () => {
  const router = createRouter();
  assert.throws(() => router.add("FETCH", "/x", noop));
  assert.throws(() => router.add("GET", "x", noop));
  assert.throws(() => router.add("GET", "/x", "not a function"));
  router.get("/x", noop);
  assert.throws(() => router.get("/x", noop), /already exists/);
});

test("an empty router matches nothing", () => {
  const router = createRouter();
  assert.equal(router.match("GET", "/"), null);
  assert.deepEqual(router.allowedMethods("/"), []);
});
