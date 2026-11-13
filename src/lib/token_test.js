const test = require("node:test");
const assert = require("node:assert/strict");
const { createHmac } = require("node:crypto");
const { signToken, verifyToken } = require("./token");

const SECRET = "a-test-secret-that-is-at-least-32-characters-long";
const OTHER = "a-different-secret-that-is-also-32-characters!!";
const NOW = 1_800_000_000;
const clock = (seconds) => () => seconds;
const b64 = (value) => Buffer.from(typeof value === "string" ? value : JSON.stringify(value)).toString("base64url");
const mac = (data, secret = SECRET) => createHmac("sha256", secret).update(data).digest("base64url");
const refused = (token, options = { now: clock(NOW) }) => assert.throws(() => verifyToken(token, SECRET, options), { code: "UNAUTHENTICATED" });
// A token built by hand, so tests can forge bad ones.
const forge = (header, payload, { secret = SECRET, signature } = {}) => {
  const data = `${b64(header)}.${b64(payload)}`;
  return `${data}.${signature ?? mac(data, secret)}`;
};
const goodPayload = { sub: "user-1", role: "attendee", iat: NOW, exp: NOW + 3600 };

test("a signed token round-trips and carries who, role and expiry", () => {
  const token = signToken({ sub: "user-1", role: "organizer" }, SECRET, { now: clock(NOW), ttlSeconds: 600 });
  assert.equal(token.split(".").length, 3);
  const payload = verifyToken(token, SECRET, { now: clock(NOW + 10) });
  assert.deepEqual(payload, { sub: "user-1", role: "organizer", iat: NOW, exp: NOW + 600 });
});

test("a token expires", () => {
  const token = signToken({ sub: "u", role: "attendee" }, SECRET, { now: clock(NOW), ttlSeconds: 600 });
  assert.ok(verifyToken(token, SECRET, { now: clock(NOW + 599) }));
  refused(token, { now: clock(NOW + 600) });
  refused(token, { now: clock(NOW + 100000) });
});

test("the caller cannot choose their own expiry (iat and exp are always set by us)", () => {
  const token = signToken({ sub: "u", exp: 9999999999, iat: 1 }, SECRET, { now: clock(NOW), ttlSeconds: 60 });
  assert.equal(verifyToken(token, SECRET, { now: clock(NOW) }).exp, NOW + 60);
});

test("editing the payload (to become an organizer) breaks the signature", () => {
  const token = signToken({ sub: "user-1", role: "attendee" }, SECRET, { now: clock(NOW) });
  const [header, , sig] = token.split(".");
  refused(`${header}.${b64({ ...goodPayload, role: "organizer" })}.${sig}`);
  refused(`${header}.${b64({ ...goodPayload, sub: "someone-else" })}.${sig}`);
});

test("a token signed with another secret, or with a damaged signature, is refused", () => {
  refused(signToken({ sub: "u", role: "attendee" }, OTHER, { now: clock(NOW) }));
  const token = signToken({ sub: "u", role: "attendee" }, SECRET, { now: clock(NOW) });
  refused(token.slice(0, -2) + (token.endsWith("AA") ? "BB" : "AA"));
  refused(token.slice(0, -1));
  refused(token + "A");
});

test("alg 'none' is refused: nobody can ask us to skip the signature check", () => {
  refused(`${b64({ alg: "none", typ: "JWT" })}.${b64(goodPayload)}.`);
  refused(`${b64({ alg: "none", typ: "JWT" })}.${b64(goodPayload)}.${mac("x")}`);
  refused(forge({ alg: "none", typ: "JWT" }, goodPayload));
  refused(forge({ alg: "None", typ: "JWT" }, goodPayload));
});

test("any algorithm other than HS256 is refused, even with a correct signature for it", () => {
  for (const alg of ["HS512", "HS384", "RS256", "ES256", "hs256", "HS256 ", "", null, 256, undefined]) {
    refused(forge({ alg, typ: "JWT" }, goodPayload));
  }
  const data = `${b64({ alg: "HS512", typ: "JWT" })}.${b64(goodPayload)}`;
  refused(`${data}.${createHmac("sha512", SECRET).update(data).digest("base64url")}`);
});

test("a header that is not an object, or has a strange type, is refused", () => {
  refused(forge("[1]", goodPayload));
  refused(forge('"HS256"', goodPayload));
  refused(forge({ alg: "HS256", typ: "other" }, goodPayload));
  refused(forge("not json", goodPayload));
});

test("a payload without a subject, expiry or issue time is refused", () => {
  const header = { alg: "HS256", typ: "JWT" };
  refused(forge(header, { role: "attendee", iat: NOW, exp: NOW + 60 }));
  refused(forge(header, { sub: "", iat: NOW, exp: NOW + 60 }));
  refused(forge(header, { sub: 7, iat: NOW, exp: NOW + 60 }));
  refused(forge(header, { sub: "u", iat: NOW }));
  refused(forge(header, { sub: "u", exp: NOW + 60 }));
  refused(forge(header, { sub: "u", iat: NOW, exp: "tomorrow" }));
  refused(forge(header, { sub: "u", iat: NOW, exp: null }));
  refused(forge(header, [1, 2]));
  assert.ok(verifyToken(forge(header, { sub: "u", iat: NOW, exp: NOW + 60 }), SECRET, { now: clock(NOW) }));
});

test("a token from the future is refused (but a little clock difference is fine)", () => {
  const header = { alg: "HS256", typ: "JWT" };
  refused(forge(header, { sub: "u", iat: NOW + 3600, exp: NOW + 7200 }));
  assert.ok(verifyToken(forge(header, { sub: "u", iat: NOW + 30, exp: NOW + 600 }), SECRET, { now: clock(NOW) }));
});

test("garbage is refused without an error other than UNAUTHENTICATED", () => {
  const long = "a".repeat(3000);
  for (const bad of ["", "abc", "a.b", "a.b.c.d", "...", "a..c", "a b.c.d", "é.é.é", "%%.%%.%%", long, `${long}.${long}.${long}`,
    null, undefined, 42, {}, [], true]) {
    refused(bad);
  }
});

test("a weak secret is a configuration error, not a quiet success", () => {
  assert.throws(() => signToken({ sub: "u" }, "short"), /at least 32/);
  assert.throws(() => signToken({ sub: "u" }, undefined), /at least 32/);
  assert.throws(() => verifyToken("a.b.c", ""), /at least 32/);
});
