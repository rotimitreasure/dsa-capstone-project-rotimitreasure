// Checkout: the seat-hold countdown and the (pretend) card payment.
import { pay, cancelBooking, tokenizeCard, ApiError } from "../api.js";
import { el, clear } from "../ui.js";
import { formatPrice, formatDate, formatCountdown } from "../format.js";
import { HOLD_SECONDS, validateCard } from "../rules.js";
import { qrSvg } from "../qr.js";

const $ = (id) => document.getElementById(id);
const FIELDS = ["name", "number", "expiry", "cvc"]; // also the order we focus a wrong field
let session = null; // { booking, event, tier, expiresAt, timerId, paying, ... }

function details(rows) {
  return rows.flatMap(([label, value]) => [el("dt", { text: label }), el("dd", { text: value })]);
}

function summaryRows(s) {
  return [
    ["Event", s.event.title],
    ["When", formatDate(s.event.startsAt)],
    ["Tickets", `${s.booking.quantity} x ${s.tier.name}`],
    ["Total", formatPrice(s.booking.totalKobo)],
  ];
}

// ---- opening and closing ------------------------------------------------------------

export function openCheckout({ event, tier, booking, onPaid, onClose }) {
  stopTimer();
  // the SERVER says how long is left (secondsLeft), so a wrong phone clock cannot extend the hold
  session = { event, tier, booking, onPaid, onClose, expiresAt: Date.now() + (Number.isFinite(booking.secondsLeft) ? booking.secondsLeft : HOLD_SECONDS) * 1000, timerId: null, paying: false, warned: false, shown: null };

  $("pay-form").reset();
  clearErrors();
  $("hold-status").textContent = "";
  $("checkout").hidden = false;
  $("checkout-heading").hidden = false;
  $("checkout-flow").hidden = false;
  $("pay-form").hidden = false;
  $("expired").hidden = true;
  $("confirmation").hidden = true;
  $("pay-fields").disabled = false;
  clear($("summary"), details(summaryRows(session)));
  $("pay-button").textContent = `Pay ${formatPrice(booking.totalKobo)}`;

  startTimer();
  $("checkout-heading").focus();
  $("checkout").scrollIntoView();
}

function hideCheckout() {
  stopTimer();
  session = null;
  $("checkout").hidden = true;
}

// ---- the countdown ---------------------------------------------------------------------

function stopTimer() {
  if (session?.timerId) clearInterval(session.timerId);
  if (session) session.timerId = null;
}

function startTimer() {
  const tick = () => {
    if (!session) return;
    // Work from the clock, not from counting ticks, so a sleeping tab cannot drift.
    const remaining = Math.max(0, Math.ceil((session.expiresAt - Date.now()) / 1000));
    if (remaining !== session.shown) {
      session.shown = remaining;
      $("countdown").textContent = formatCountdown(remaining);
      $("countdown").classList.toggle("urgent", remaining <= 60);
    }
    if (remaining <= 60 && remaining > 0 && !session.warned) {
      session.warned = true;
      $("hold-status").textContent = "Less than a minute left to finish your payment.";
    }
    if (remaining === 0 && !session.paying) expire();
  };
  tick();
  session.timerId = setInterval(tick, 250);
  session.tick = tick;
}

document.addEventListener("visibilitychange", () => session?.tick?.());

async function expire() {
  const s = session;
  stopTimer();
  $("pay-form").hidden = true;
  $("expired").hidden = false;
  $("hold-status").textContent = "";
  $("restart-button").focus();
  try {
    await cancelBooking(s.booking.reference); // give the seats back
  } catch (error) {
    console.error(error);
  }
}

// ---- paying ------------------------------------------------------------------------------------

function clearErrors() {
  for (const key of FIELDS) setFieldError(key, "");
  $("pay-error").textContent = "";
}

function setFieldError(key, message) {
  $(`card-${key}-error`).textContent = message;
  $(`card-${key}`).setAttribute("aria-invalid", message ? "true" : "false");
}

function setPaying(paying) {
  session.paying = paying;
  $("pay-button").disabled = paying;
  $("cancel-button").disabled = paying;
  $("pay-button").setAttribute("aria-busy", String(paying));
  $("pay-button").textContent = paying ? "Paying..." : `Pay ${formatPrice(session.booking.totalKobo)}`;
}

function payProblem(error) {
  if (error instanceof ApiError) {
    if (error.code === "PAYMENT_DECLINED") {
      return "Your card was declined. Please check the details or try a different card.";
    }
    if (error.code === "UNAUTHENTICATED") {
      return "Your login has ended. Please log in again. Your booking is saved under My tickets.";
    }
    if (error.code === "FORBIDDEN") return "This booking belongs to another account.";
    if (error.code === "NETWORK") return error.message;
    if (error.code === "BOOKING_EXPIRED") return "Time is up: this booking expired before the payment went through. No money was taken.";
    if (["INVALID_TRANSITION", "BOOKING_NOT_FOUND"].includes(error.code)) return "This booking can no longer be paid.";
  }
  return "Something went wrong with the payment. Please try again.";
}

async function submitPayment(submitEvent) {
  submitEvent.preventDefault();
  if (!session || session.paying) return;
  clearErrors();

  const values = Object.fromEntries(FIELDS.map((key) => [key, $(`card-${key}`).value]));
  const errors = validateCard(values);
  const firstWrong = FIELDS.find((key) => errors[key]);
  if (firstWrong) {
    for (const key of FIELDS) setFieldError(key, errors[key] ?? "");
    $(`card-${firstWrong}`).focus();
    return;
  }

  const s = session;
  setPaying(true);
  try {
    // Only a TOKEN goes to the api. The card number never does.
    const { booking } = await pay(s.booking.reference, tokenizeCard(values.number));
    showConfirmation(s, booking);
    return;
  } catch (error) {
    if (!(error instanceof ApiError)) console.error(error);
    if (error instanceof ApiError && error.code === "BOOKING_EXPIRED") {
      stopTimer();
      $("pay-form").hidden = true;
      $("expired").hidden = false;
      $("restart-button").focus();
      session.paying = false;
      return; // the server already released the seats
    }
    $("pay-error").textContent = payProblem(error);
    $("card-number").focus(); // the person can fix the card and try again
  }
  if (session === s) {
    setPaying(false);
    s.tick?.(); // the hold may have run out while we waited
  }
}

function showConfirmation(s, booking) {
  stopTimer();
  session = null;
  $("pay-form").reset(); // never keep card details around
  $("checkout-heading").hidden = true; // the confirmation has its own heading
  $("checkout-flow").hidden = true;
  $("confirmation").hidden = false;
  $("reference").textContent = booking.reference;
  // The signed QR code for the door (only a paid booking has one).
  clear($("confirmation-qr"), booking.ticketCode ? [qrSvg(booking.ticketCode, { label: `QR ticket for booking ${booking.reference}` })] : []);
  clear($("confirmation-details"), details([...summaryRows({ ...s, booking }).slice(0, 3), ["Total paid", formatPrice(booking.totalKobo)]]));
  $("confirmation-heading").focus();
  $("checkout").scrollIntoView();
  s.onPaid?.();
}

// ---- cancelling and starting again ---------------------------------------------------------

$("pay-form").addEventListener("submit", submitPayment);

$("cancel-button").addEventListener("click", async () => {
  if (!session || session.paying) return;
  const s = session;
  $("cancel-button").disabled = true;
  try {
    await cancelBooking(s.booking.reference);
    hideCheckout();
    s.onClose({ reason: "cancelled" });
  } catch (error) {
    console.error(error);
    $("pay-error").textContent = "We could not cancel the booking. Please try again.";
  } finally {
    $("cancel-button").disabled = false;
  }
});

$("restart-button").addEventListener("click", () => {
  const s = session;
  hideCheckout();
  s?.onClose({ reason: "expired" });
});
