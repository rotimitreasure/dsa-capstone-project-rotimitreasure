const test = require("node:test");
const assert = require("node:assert/strict");
const { createMockPaymentGateway, SUCCESS_TOKEN, DECLINED_TOKEN } = require("./mockPaymentGateway");

test("a good token is charged and the charge is remembered", async () => {
  const gateway = createMockPaymentGateway();
  const result = await gateway.charge({ amountKobo: 500000, reference: "BK-1", token: SUCCESS_TOKEN });
  assert.equal(result.ok, true);
  assert.match(result.chargeId, /^ch_mock_\d{4}$/);
  assert.equal(gateway.charges.length, 1);
});

test("a declined or unknown token is declined and nothing is charged", async () => {
  const gateway = createMockPaymentGateway();
  for (const token of [DECLINED_TOKEN, "tok_other", "", undefined]) {
    const result = await gateway.charge({ amountKobo: 100, reference: "BK-1", token });
    assert.deepEqual(result, { ok: false, reason: "card_declined" });
  }
  assert.equal(gateway.charges.length, 0);
});

test("charge is really async (it returns a promise)", () => {
  const gateway = createMockPaymentGateway();
  const promise = gateway.charge({ amountKobo: 100, reference: "BK-1", token: SUCCESS_TOKEN });
  assert.ok(promise instanceof Promise);
  return promise;
});

test("a bad amount is a programming mistake and throws, it is not a decline", async () => {
  const gateway = createMockPaymentGateway();
  await assert.rejects(() => gateway.charge({ amountKobo: 12.5, reference: "BK-1", token: SUCCESS_TOKEN }));
  await assert.rejects(() => gateway.charge({ amountKobo: -1, reference: "BK-1", token: SUCCESS_TOKEN }));
});
