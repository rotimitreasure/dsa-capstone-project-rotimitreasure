// Turning data into text people can read. No page touches the DOM here, so
// these are easy to test. Money is ALWAYS formatted by formatPrice.

export const EVENT_TIME_ZONE = "Africa/Lagos"; // every event is shown in Nigerian time

// 250000 -> "₦2,500"     250050 -> "₦2,500.50"     0 -> "₦0"
export function formatPrice(kobo) {
  if (!Number.isSafeInteger(kobo) || kobo < 0) {
    throw new TypeError("a price is a whole number of kobo, 0 or more");
  }
  const naira = Math.floor(kobo / 100);
  const rest = kobo % 100;
  const grouped = String(naira).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `₦${grouped}${rest === 0 ? "" : "." + String(rest).padStart(2, "0")}`;
}

// "2026-12-05T17:00:00.000Z" -> "Sat, 5 Dec 2026, 6:00 pm"
export function formatDate(iso, timeZone = EVENT_TIME_ZONE) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "Date to be confirmed";
  return new Intl.DateTimeFormat("en-GB", {
    weekday: "short", day: "numeric", month: "short", year: "numeric",
    hour: "numeric", minute: "2-digit", hour12: true, timeZone,
  }).format(date);
}

// "2026-12-05T17:00:00.000Z" -> { month: "DEC", day: "5", weekday: "Sat" }  (for the little date badge)
export function dateParts(iso, timeZone = EVENT_TIME_ZONE) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return { month: "TBC", day: "-", weekday: "" };
  const get = (options) => new Intl.DateTimeFormat("en-GB", { ...options, timeZone }).format(date);
  return { month: get({ month: "short" }).toUpperCase(), day: get({ day: "numeric" }), weekday: get({ weekday: "short" }) };
}

// "2026-12-05T17:00:00.000Z" -> "6:00 pm"
export function formatTime(iso, timeZone = EVENT_TIME_ZONE) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return new Intl.DateTimeFormat("en-GB", { hour: "numeric", minute: "2-digit", hour12: true, timeZone }).format(date);
}

// 600 -> "10:00"     59 -> "0:59"     0 -> "0:00"
export function formatCountdown(totalSeconds) {
  const seconds = Math.max(0, Math.floor(totalSeconds));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

// Words for the number of seats left. Never rely on colour alone.
export function describeAvailability(seatsLeft) {
  if (seatsLeft <= 0) return "Sold out";
  if (seatsLeft <= 10) return `Only ${seatsLeft} left`;
  return `${seatsLeft} seats left`;
}

// The words for a booking's status. Never rely on colour alone.
const STATUS_WORDS = {
  PENDING: ["Waiting for payment", "badge-few"],
  PAID: ["Paid", "badge-ok"],
  CANCELLED: ["Cancelled", "badge-soldout"],
  REFUNDED: ["Refunded", "badge-soldout"],
  CHECKED_IN: ["Checked in", "badge-ok"],
};

export function describeBookingStatus(status, { expired = false } = {}) {
  if (status === "CANCELLED" && expired) return { text: "Expired", badge: "badge-soldout" };
  const [text, badge] = STATUS_WORDS[status] ?? [String(status), "badge-few"];
  return { text, badge };
}

