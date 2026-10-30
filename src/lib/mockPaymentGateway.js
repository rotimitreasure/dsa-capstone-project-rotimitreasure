// A pretend payment company. It NEVER sees a card number: the caller sends a
// token, like real payment companies do ("tok_..." instead of the card).
//
//   tok_success   -> the charge works
//   anything else -> the card is declined (for example tok_declined)

const SUCCESS_TOKEN = "tok_success";
const DECLINED_TOKEN = "tok_declined";

class MockPaymentGateway {
  constructor() {
    this.charges = []; // every charge that SUCCEEDED, so tests can count them
  }

  async charge({ amountKobo, reference, token }) {
    await Promise.resolve(); // a real gateway is slow: keep this call truly async
    if (!Number.isInteger(amountKobo) || amountKobo < 0) {
      throw new Error("mock gateway: amountKobo must be a whole number"); // a bug, not a decline
    }
    if (token !== SUCCESS_TOKEN) {
      return { ok: false, reason: "card_declined" };
    }
    const chargeId = `ch_mock_${String(this.charges.length + 1).padStart(4, "0")}`;
    this.charges.push({ chargeId, amountKobo, reference });
    return { ok: true, chargeId };
  }
}

function createMockPaymentGateway() {
  return new MockPaymentGateway();
}

module.exports = { MockPaymentGateway, createMockPaymentGateway, SUCCESS_TOKEN, DECLINED_TOKEN };