const test = require("node:test");
const assert = require("node:assert/strict");
const { signTicket, verifyTicket } = require("./ticketToken");

const SECRET = "ticket-secret-for-tests-0123456789abcdef";
const make = () => signTicket({ reference: "BK-ABCDEF1234", issuedAt: 1764000000 }, SECRET);

test("a signed ticket verifies and gives back the reference", () => {
  assert.deepEqual(verifyTicket(make(), SECRET), { reference: "BK-ABCDEF1234", issuedAt: 1764000000 });
});

test("the code holds no personal data, only the reference and a time", () => {
  const parts = make().split(".");
  assert.equal(parts.length, 4);
  assert.deepEqual(parts.slice(0, 3), ["v1", "BK-ABCDEF1234", "1764000000"]);
});

test("a code edited in ANY part is INVALID_TICKET", () => {
  const [v, ref, issued, sig] = make().split(".");
  for (const forged of [
    [v, "BK-ZZZZZZZZZZ", issued, sig].join("."),
    [v, ref, "1764000001", sig].join("."),
    [v, ref, issued, sig.slice(0, -1) + (sig.endsWith("A") ? "B" : "A")].join("."),
    ["v2", ref, issued, sig].join("."),
  ]) assert.throws(() => verifyTicket(forged, SECRET), { code: "INVALID_TICKET" });
});

test("a code signed with another secret is INVALID_TICKET", () => {
  const other = signTicket({ reference: "BK-ABCDEF1234", issuedAt: 1 }, "a-completely-different-secret-123456");
  assert.throws(() => verifyTicket(other, SECRET), { code: "INVALID_TICKET" });
});

test("made-up, empty and odd input is INVALID_TICKET and never crashes", () => {
  for (const junk of ["", "hello", "v1.a.b.c", "v1.BK-1.2", "....", null, undefined, 42, {}, "x".repeat(500), `${make()}.extra`, `${make()} `.replace(/ $/, "\n")]) {
    if (junk === `${make()}\n`) continue; // surrounding whitespace is trimmed on purpose
    assert.throws(() => verifyTicket(junk, SECRET), { code: "INVALID_TICKET" }, String(junk).slice(0, 20));
  }
});

test("a short or missing secret is refused: there is no default secret", () => {
  assert.throws(() => signTicket({ reference: "BK-1ABC", issuedAt: 1 }, ""), /secret/);
  assert.throws(() => verifyTicket(make(), undefined), /secret/);
});
