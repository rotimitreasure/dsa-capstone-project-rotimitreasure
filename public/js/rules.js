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

// ---- forms for accounts and organizers ----------------------------------------------
// Each returns messages for the wrong fields. The server checks all of this again.

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export const MIN_PASSWORD = 8;
export const MAX_PASSWORD = 128;

export function validateLogin({ email = "", password = "" } = {}) {
  const errors = {};
  if (!EMAIL.test(String(email).trim())) errors.email = "Enter your email address.";
  if (String(password) === "") errors.password = "Enter your password.";
  return errors;
}

export function validateSignup({ email = "", password = "" } = {}) {
  const errors = {};
  const mail = String(email).trim();
  if (!EMAIL.test(mail) || mail.length > 254) errors.email = "Enter a valid email address.";
  if (String(password).length < MIN_PASSWORD) errors.password = `Use at least ${MIN_PASSWORD} characters.`;
  else if (String(password).length > MAX_PASSWORD) errors.password = `Use at most ${MAX_PASSWORD} characters.`;
  return errors;
}

// An <input type="datetime-local"> gives "2026-12-05T18:00". Our events are in
// Nigerian time (UTC+1 all year), and the server wants UTC:  -> "2026-12-05T17:00:00.000Z".
// Returns null for anything that is not a real date and time.
export function lagosLocalToIso(text) {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(String(text ?? "").trim());
  if (!match) return null;
  const [year, month, day, hour, minute, second = 0] = match.slice(1).map((part) => (part === undefined ? undefined : Number(part))); // no seconds -> 0, not NaN
  const check = new Date(Date.UTC(year, month - 1, day));
  const realDay = check.getUTCFullYear() === year && check.getUTCMonth() === month - 1 && check.getUTCDate() === day;
  if (!realDay || hour > 23 || minute > 59 || second > 59) return null;
  return new Date(Date.UTC(year, month - 1, day, hour - 1, minute, second)).toISOString();
}

// -> { errors, value }   value is ready to send to the API when errors is empty
export function parseEventForm({ title = "", city = "", venue = "", when = "" } = {}) {
  const errors = {};
  if (String(title).trim() === "") errors.title = "Enter a title.";
  if (String(city).trim() === "") errors.city = "Enter the city.";
  const startsAt = lagosLocalToIso(when);
  if (startsAt === null) errors.when = "Choose the date and time.";
  return { errors, value: { title: String(title).trim(), city: String(city).trim(), venue: String(venue).trim(), startsAt } };
}

// The price box is whole naira (0 means free), the API wants kobo.
export function parseTierForm({ name = "", price = "", capacity = "" } = {}) {
  const errors = {};
  if (String(name).trim() === "") errors.name = "Enter a name, like General.";
  const priceText = String(price).trim();
  if (!/^\d{1,9}$/.test(priceText)) errors.price = "Enter the price as a whole number of naira (0 for free).";
  const capacityText = String(capacity).trim();
  if (!/^\d{1,6}$/.test(capacityText) || Number(capacityText) < 1) errors.capacity = "Enter how many tickets there are (1 or more).";
  return {
    errors,
    value: { name: String(name).trim(), priceKobo: Number(priceText) * 100, capacity: Number(capacityText) },
  };
}

