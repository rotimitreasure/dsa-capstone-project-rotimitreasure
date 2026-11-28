// "My tickets": bookings with QR codes, cancel with a refund preview, and the waitlist.
import { listMyBookings, cancelBooking, refundPreview, listMyWaitlist, acceptOffer, leaveWaitlist, ApiError } from "../api.js";
import { el, clear, toast, askDialog } from "../ui.js";
import { formatPrice, formatDate, describeBookingStatus, formatCountdown } from "../format.js";
import { isLoggedIn, goToLogin } from "../session.js";
import { renderNav } from "../nav.js";
import { qrSvg } from "../qr.js";

const $ = (id) => document.getElementById(id);
const timers = new Set(); // countdowns on the page; stopped before every redraw

function stopTimers() {
  for (const id of timers) clearInterval(id);
  timers.clear();
}

// A live countdown inside `node`. When it hits zero, `onZero` runs once.
function countdown(node, seconds, onZero) {
  const end = Date.now() + seconds * 1000;
  const tick = () => {
    const left = Math.max(0, Math.ceil((end - Date.now()) / 1000));
    node.textContent = formatCountdown(left);
    if (left === 0) { clearInterval(id); timers.delete(id); onZero?.(); }
  };
  const id = setInterval(tick, 500);
  timers.add(id);
  tick();
}

// When a countdown ends, look again in a moment (the server cancels the booking or passes the offer on).
// A short wait, so a clock that has just reached zero cannot make the page reload in a tight loop.
function reloadSoon() {
  const id = setTimeout(() => load(), 2500);
  timers.add(id);
}

function showProblem(error) {
  if (error instanceof ApiError && error.code === "UNAUTHENTICATED") return goToLogin("tickets.html");
  if (!(error instanceof ApiError)) console.error(error);
  clear($("tickets-error"), [
    el("p", { class: "form-error", text: error.code === "NETWORK" ? error.message : "We could not load your bookings. Please try again." }),
    el("button", { type: "button", text: "Try again", onclick: () => load() }),
  ]);
}

function say(text) {
  $("tickets-message").textContent = text;
  $("tickets-message").hidden = !text;
}

// ---- one booking ------------------------------------------------------------------------------------
function bookingCard(booking) {
  const status = describeBookingStatus(booking.status, { expired: booking.expired });
  const dead = ["CANCELLED", "REFUNDED"].includes(booking.status);
  const actions = [];
  let stub = null;

  if (booking.status === "PENDING") {
    const clock = el("strong", { class: "ref" });
    countdown(clock, booking.secondsLeft ?? 0, reloadSoon);
    actions.push(el("a", { class: "button", href: `event.html?id=${encodeURIComponent(booking.eventId)}&pay=${encodeURIComponent(booking.reference)}`, text: "Pay now" }));
    actions.push(el("button", { type: "button", class: "secondary", text: "Cancel booking", "aria-label": `Cancel booking ${booking.reference}`, onclick: (click) => cancel(booking, click.currentTarget) }));
    stub = el("div", { class: "ticket-stub" }, [el("p", { class: "stub-note", text: "Pay within" }), clock, el("p", { class: "stub-note", text: "or the seats are released" })]);
  } else if (booking.status === "PAID" || booking.status === "CHECKED_IN") {
    stub = el("div", { class: "ticket-stub" }, [
      booking.ticketCode ? qrSvg(booking.ticketCode, { label: `QR ticket for booking ${booking.reference}` }) : null,
      el("p", { class: "stub-note", text: booking.status === "CHECKED_IN" ? "Used at the door" : "Show this at the door" }),
    ]);
    if (booking.status === "PAID") {
      actions.push(el("button", { type: "button", class: "secondary", text: "Cancel and get a refund", "aria-label": `Cancel booking ${booking.reference} and see the refund`, onclick: (click) => cancel(booking, click.currentTarget) }));
    }
  } else {
    stub = el("div", { class: "ticket-stub" }, [
      el("p", { class: "stub-note", text: booking.status === "REFUNDED" ? `${formatPrice(booking.refundKobo)} refunded` : booking.expired ? "The time to pay ran out" : "No refund due" }),
    ]);
  }

  return el("li", {}, [el("article", { class: `ticket booking${dead ? " dead" : ""}` }, [
    el("div", { class: "ticket-main" }, [
      el("p", {}, [el("span", { class: `badge ${status.badge}`, text: status.text })]),
      el("h3", {}, [el("a", { href: `event.html?id=${encodeURIComponent(booking.eventId)}`, text: booking.eventTitle })]),
      el("p", { class: "meta", text: formatDate(booking.startsAt) }),
      el("p", { class: "meta", text: `${booking.venue}, ${booking.city}` }),
      el("p", { class: "price", text: `${booking.quantity} x ${booking.tierName} - ${formatPrice(booking.totalKobo)}` }),
      el("p", { class: "meta" }, ["Reference: ", el("span", { class: "ref", text: booking.reference })]),
      booking.status === "CHECKED_IN" && booking.checkedInAt ? el("p", { class: "meta", text: `Checked in ${formatDate(booking.checkedInAt)}` }) : null,
      actions.length ? el("div", { class: "actions ticket-actions" }, actions) : null,
    ]),
    stub,
  ])]);
}

// ---- cancelling: show the refund FIRST, then ask --------------------------------------------------------
async function cancel(booking, button) {
  button.disabled = true;
  try {
    const { refund } = await refundPreview(booking.reference);
    const dialog = $("cancel-dialog");
    $("cancel-event").textContent = `${booking.quantity} x ${booking.tierName} for ${booking.eventTitle}`;
    const lines = refund.nothingPaid
      ? [el("p", { text: "You have not paid for this booking yet, so nothing is charged." })]
      : [
        el("p", { class: "meta", text: `You paid ${formatPrice(refund.totalKobo)}` }),
        el("p", { class: "big", text: `${formatPrice(refund.refundKobo)} back` }),
        el("p", { class: "meta", text: refund.percent === 0 ? "This event is less than 2 days away, so there is no refund." : `${refund.percent}% of what you paid` }),
      ];
    clear($("refund-box"), lines);
    $("cancel-note").textContent = "The seats go back on sale (or to the waitlist) straight away. This cannot be undone.";
    const confirmed = await askDialog(dialog);
    if (!confirmed) { button.disabled = false; return; }
    const { booking: done } = await cancelBooking(booking.reference);
    await load();
    toast(done.status === "REFUNDED" ? `Cancelled. ${formatPrice(done.refundKobo)} is on its way back to you.` : "Booking cancelled.");
  } catch (error) {
    button.disabled = false;
    if (error instanceof ApiError && error.code === "EVENT_STARTED") { toast("This event has already started, so it cannot be cancelled.", "bad"); await load(); return; }
    if (error instanceof ApiError && error.code === "ALREADY_CANCELLED") { await load(); return; }
    showProblem(error);
  }
}

// ---- the waitlist --------------------------------------------------------------------------------------------
function offerCard(entry) {
  const clock = el("span", { class: "timer" });
  countdown(clock, entry.secondsLeft ?? 0, reloadSoon);
  const accept = el("button", { type: "button", text: "Take my seat" });
  const decline = el("button", { type: "button", class: "secondary", text: "No thanks" });
  const note = el("p", { class: "field-error", role: "alert" });
  accept.addEventListener("click", async () => {
    accept.disabled = decline.disabled = true;
    try {
      const { booking } = await acceptOffer(entry.id);
      location.assign(`event.html?id=${encodeURIComponent(booking.eventId)}&pay=${encodeURIComponent(booking.reference)}`);
    } catch (error) {
      accept.disabled = decline.disabled = false;
      if (error instanceof ApiError && ["OFFER_EXPIRED", "NO_OFFER"].includes(error.code)) {
        toast("Sorry, that offer ran out of time and went to the next person.", "bad");
        await load();
        return;
      }
      note.textContent = error instanceof ApiError && error.code === "NETWORK" ? error.message : "We could not take the seat. Please try again.";
    }
  });
  decline.addEventListener("click", async () => {
    accept.disabled = decline.disabled = true;
    try { await leaveWaitlist(entry.id); await load(); toast("Okay, we passed the seat to the next person."); } catch (error) { accept.disabled = decline.disabled = false; showProblem(error); }
  });
  return el("li", {}, [el("article", { class: "offer" }, [
    el("h3", { text: entry.eventTitle }),
    el("p", { text: `${entry.tierName} - ${formatPrice(entry.priceKobo)} - ${formatDate(entry.startsAt)}` }),
    el("p", {}, ["Take it within ", clock, "."]),
    el("div", { class: "actions" }, [accept, decline]),
    note,
  ])]);
}

function waitingCard(entry) {
  const leave = el("button", { type: "button", class: "secondary small", text: "Leave the waitlist", "aria-label": `Leave the waitlist for ${entry.eventTitle}` });
  leave.addEventListener("click", async () => {
    leave.disabled = true;
    try { await leaveWaitlist(entry.id); await load(); toast("You left the waitlist."); } catch (error) { leave.disabled = false; showProblem(error); }
  });
  return el("li", {}, [el("article", { class: "ticket" }, [
    el("div", { class: "ticket-main" }, [
      el("h3", {}, [el("a", { href: `event.html?id=${encodeURIComponent(entry.eventId)}`, text: entry.eventTitle })]),
      el("p", { class: "meta", text: `${entry.tierName} - ${formatDate(entry.startsAt)}` }),
      el("div", { class: "actions ticket-actions" }, [leave]),
    ]),
    el("div", { class: "ticket-stub" }, [
      el("span", { class: "queue-pos", text: `#${entry.position}` }),
      el("p", { class: "stub-note", text: entry.position === 1 ? "You are next in line" : `${entry.position - 1} ahead of you` }),
    ]),
  ])]);
}

// ---- the whole page ---------------------------------------------------------------------------------------------
async function load() {
  stopTimers();
  clear($("tickets-error"));
  $("tickets").setAttribute("aria-busy", "true");
  try {
    const [{ bookings }, { entries }] = await Promise.all([listMyBookings(), listMyWaitlist()]);
    const offers = entries.filter((entry) => entry.status === "OFFERED");
    const waiting = entries.filter((entry) => entry.status === "WAITING");
    clear($("offers"), offers.map(offerCard));
    $("offers-section").hidden = offers.length === 0;
    clear($("tickets"), bookings.map(bookingCard));
    clear($("waitlist"), waiting.map(waitingCard));
    $("waitlist-section").hidden = waiting.length === 0;
    $("tickets-count").textContent = bookings.length === 0 ? "" : `${bookings.length} booking${bookings.length === 1 ? "" : "s"}`;
    $("empty").hidden = bookings.length > 0 || entries.length > 0;
  } catch (error) {
    showProblem(error);
  } finally {
    $("tickets").setAttribute("aria-busy", "false");
  }
}

renderNav();
if (isLoggedIn()) load();
else goToLogin("tickets.html");
