// The rules the screens follow. Pure functions, no DOM.
// The server checks all of these again: the screen only helps people sooner.

export const MAX_PER_BOOKING = 10;
export const HOLD_SECONDS = 10 * 60; // how long seats are held at checkout

// The most tickets this person may ask for: never above 10, never above seats left.
export function maxQuantity(available) {
  const left = Number.isInteger(available) ? available : 0;
  return Math.max(0, Math.min(MAX_PER_BOOKING, left));
}

// -> { ok: true, quantity } or { ok: false, message }
export function checkQuantity(value, available) {
  const text = String(value ?? "").trim();
  if (!/^\d+$/.test(text)) return { ok: false, message: "Enter a whole number of tickets." };
  const quantity = Number(text);
  if (quantity < 1) return { ok: false, message: "Choose at least 1 ticket." };
  if (quantity > MAX_PER_BOOKING) {
    return { ok: false, message: `You can book at most ${MAX_PER_BOOKING} tickets at a time.` };
  }
  if (quantity > available) {
    return { ok: false, message: available === 1 ? "Only 1 ticket is left." : `Only ${available} tickets are left.` };
  }
  return { ok: true, quantity };
}

// The price box is in naira, the API wants kobo.  "" -> no limit.
export function parseMaxPriceNaira(text) {
  const value = String(text ?? "").trim();
  if (value === "") return { ok: true, kobo: undefined };
  if (!/^\d{1,9}$/.test(value)) return { ok: false, message: "Enter a whole number of naira, like 5000." };
  return { ok: true, kobo: Number(value) * 100 };
}

// -> an object with one message per wrong field. Empty object = all good.
export function validateCard({ name = "", number = "", expiry = "", cvc = "" } = {}, now = new Date()) {
  const errors = {};
  if (String(name).trim() === "") errors.name = "Enter the name on the card.";
  if (!/^\d{13,19}$/.test(String(number).replace(/[\s-]/g, ""))) {
    errors.number = "Enter the card number (13 to 19 digits).";
  }
  const match = /^(0[1-9]|1[0-2])\s*\/\s*(\d{2})$/.exec(String(expiry).trim());
  if (!match) {
    errors.expiry = "Enter the expiry date as MM/YY.";
  } else {
    const year = 2000 + Number(match[2]);
    const month = Number(match[1]);
    if (year < now.getFullYear() || (year === now.getFullYear() && month < now.getMonth() + 1)) {
      errors.expiry = "This card has expired.";
    }
  }
  if (!/^\d{3,4}$/.test(String(cvc).trim())) errors.cvc = "Enter the 3 or 4 digit security code.";
  return errors;
}
