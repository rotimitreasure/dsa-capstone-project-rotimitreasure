// One event: its tiers, a quantity picker for each, the waitlist for sold-out tiers, and then checkout.
import { getEvent, createBooking, getBooking, listMyWaitlist, joinWaitlist, ApiError } from "../api.js";
import { el, clear, toast } from "../ui.js";
import { formatPrice, formatDate, describeAvailability } from "../format.js";
import { checkQuantity, maxQuantity } from "../rules.js";
import { openCheckout } from "./checkout.js";
import { renderNav } from "../nav.js";
import { isLoggedIn, goToLogin } from "../session.js";
import { eventPicture } from "../art.js";

const $ = (id) => document.getElementById(id);
let currentEvent = null;
let holding = false; // true while a booking is waiting at checkout
let myWaitlist = new Map(); // tierId -> my active waitlist entry
let resumeRef = new URLSearchParams(location.search).get("pay"); // "Pay now" from My tickets

const NOTICES = {
  cancelled: "Your booking was cancelled and the seats were released.",
  expired: "Your hold expired and the seats were released. Choose your tickets again.",
};

function setNotice(text) {
  $("page-message").textContent = text ?? "";
  $("page-message").hidden = !text;
}

function showProblem(text, canRetry) {
  clear($("event"));
  $("event").setAttribute("aria-busy", "false");
  $("event-hero").hidden = true;
  clear($("event-error"), [
    el("p", { class: "form-error", text }),
    canRetry ? el("button", { type: "button", text: "Try again", onclick: () => load() }) : null,
    el("p", {}, [el("a", { href: "index.html", text: "Back to all events" })]),
  ]);
}

async function loadMyWaitlist() {
  myWaitlist = new Map();
  if (!isLoggedIn()) return;
  try {
    const { entries } = await listMyWaitlist();
    for (const entry of entries) if (entry.status === "WAITING" || entry.status === "OFFERED") myWaitlist.set(entry.tierId, entry);
  } catch { /* the waitlist is an extra: the page still works without it */ }
}

async function load(notice) {
  const id = new URLSearchParams(location.search).get("id");
  if (!id) return showProblem("No event was chosen.", false);
  try {
    const [{ event }] = await Promise.all([getEvent(id), loadMyWaitlist()]);
    currentEvent = event;
    document.title = `${event.title} - Gatepass`;
    clear($("event-error"));
    drawHero(event);
    render(event);
    setNotice(notice);
    if (resumeRef && !holding) await resumePayment(resumeRef);
  } catch (error) {
    if (error instanceof ApiError && error.code === "NOT_FOUND") {
      showProblem("We could not find that event. It may have been removed.", false);
    } else {
      console.error(error);
      showProblem("We could not load this event. Please try again.", true);
    }
  }
}

function drawHero(event) {
  $("event-hero").hidden = false;
  clear($("event-poster"), [eventPicture(event, { alt: `Picture for ${event.title}` })]);
  $("event-title-heading").textContent = event.title;
  $("event-when").textContent = formatDate(event.startsAt);
  $("event-where").textContent = `${event.venue || "Venue to be confirmed"}, ${event.city}`;
  $("event-aside").hidden = false;
  const cheapest = event.tiers.length ? Math.min(...event.tiers.map((tier) => tier.priceKobo)) : null;
  const left = event.tiers.reduce((sum, tier) => sum + tier.available, 0);
  const fact = (label, value) => [el("div", {}, [el("dt", { text: label }), el("dd", { text: value })])];
  clear($("facts"), [
    ...fact("When", formatDate(event.startsAt)),
    ...fact("Where", `${event.venue || "Venue to be confirmed"}, ${event.city}`),
    ...fact("Prices", cheapest === null ? "Not set yet" : `From ${formatPrice(cheapest)}`),
    ...fact("Seats left", left > 0 ? String(left) : "Sold out"),
  ]);
}

function render(event) {
  clear($("event"), [
    el("h2", { text: "Tickets" }),
    isLoggedIn() ? null : el("p", { class: "notice" }, [
      "Please ",
      el("a", { href: `login.html?next=${encodeURIComponent(`event.html${location.search}`)}`, text: "log in or sign up" }),
      " to book tickets.",
    ]),
    event.tiers.length === 0 ? el("p", { class: "hint", text: "Tickets are not on sale yet." }) : null,
    el("fieldset", { id: "tiers", class: "tier-fieldset", disabled: holding }, [
      el("legend", { class: "visually-hidden", text: "Choose your tickets" }),
      el("ul", { class: "tiers" }, event.tiers.map((tier, index) => tierItem(tier, index))),
    ]),
  ]);
  $("event").setAttribute("aria-busy", "false");
}

function meter(tier) {
  const percent = tier.capacity > 0 ? Math.round((tier.sold / tier.capacity) * 100) : 0;
  const fill = el("span");
  requestAnimationFrame(() => fill.style.setProperty("width", `${percent}%`)); // grows in, once
  return el("div", { class: "meter", role: "presentation" }, [fill]);
}

// A sold-out tier: join the waitlist, or see your place in line.
function waitlistControls(tier) {
  const entry = myWaitlist.get(tier.id);
  if (entry?.status === "OFFERED") {
    return el("div", { class: "tier-controls" }, [
      el("p", { class: "notice good", text: "A seat is being held for you!" }),
      el("a", { class: "button", href: "tickets.html", text: "Take your seat" }),
    ]);
  }
  if (entry) {
    return el("div", { class: "tier-controls" }, [
      el("p", {}, [el("span", { class: "queue-pos", text: `#${entry.position}` }), " You are in line. We will offer you a seat if one frees up."]),
      el("a", { class: "button secondary", href: "tickets.html", text: "See my waitlist" }),
    ]);
  }
  const button = el("button", { type: "button", text: "Join the waitlist" });
  const note = el("p", { class: "field-error", role: "alert" });
  button.addEventListener("click", async () => {
    if (!isLoggedIn()) return goToLogin();
    button.disabled = true;
    button.setAttribute("aria-busy", "true");
    try {
      const { entry } = await joinWaitlist(tier.id);
      toast(`You are #${entry.position} in line for ${tier.name}.`);
      await load();
    } catch (error) {
      if (error instanceof ApiError && error.code === "UNAUTHENTICATED") return goToLogin();
      if (error instanceof ApiError && error.code === "NOT_SOLD_OUT") {
        await load("Good news: seats came back. You can book them now.");
        return;
      }
      if (error instanceof ApiError && error.code === "ALREADY_ON_WAITLIST") { await load(); return; }
      note.textContent = error instanceof ApiError && error.code === "NETWORK" ? error.message : "We could not add you to the waitlist. Please try again.";
      button.disabled = false;
      button.removeAttribute("aria-busy");
    }
  });
  return el("div", { class: "tier-controls" }, [
    el("p", { class: "hint", text: "Sold out. Join the waitlist: the person who has waited longest gets the first seat that frees up." }),
    button, note,
  ]);
}

function tierItem(tier, index) {
  const soldOut = tier.available <= 0;
  const head = el("div", { class: "tier-head" }, [
    el("h3", { text: tier.name }),
    el("span", { class: "price", text: tier.priceKobo === 0 ? "Free" : formatPrice(tier.priceKobo) }),
  ]);
  const availability = el("p", { class: "seats" }, [
    el("span", {
      class: `badge ${soldOut ? "badge-soldout" : tier.available <= 10 ? "badge-few" : "badge-ok"}`,
      text: describeAvailability(tier.available),
    }),
  ]);
  if (soldOut) {
    return el("li", { class: "tier soldout" }, [head, meter(tier), availability, waitlistControls(tier)]);
  }
  const inputId = `qty-${index}`;
  const errorId = `qty-error-${index}`;
  const input = el("input", {
    id: inputId, type: "number", inputmode: "numeric", min: 1, max: maxQuantity(tier.available),
    value: 1, required: true, "aria-describedby": errorId,
  });
  const error = el("p", { id: errorId, class: "field-error", role: "alert" });
  const total = el("p", { class: "tier-total", "aria-live": "polite" });
  const button = el("button", { type: "submit", text: "Book tickets" });
  const showTotal = () => {
    const check = checkQuantity(input.value, tier.available);
    total.textContent = check.ok ? `Total: ${formatPrice(tier.priceKobo * check.quantity)}` : "";
    if (check.ok) { error.textContent = ""; input.setAttribute("aria-invalid", "false"); }
  };
  const showError = () => {
    const check = checkQuantity(input.value, tier.available);
    error.textContent = check.ok ? "" : check.message;
    input.setAttribute("aria-invalid", check.ok ? "false" : "true");
    return check;
  };
  const step = (delta) => {
    const next = Math.min(maxQuantity(tier.available), Math.max(1, (Number(input.value) || 1) + delta));
    input.value = String(next);
    showTotal();
  };
  input.addEventListener("input", showTotal);
  input.addEventListener("change", showError);
  showTotal();
  const form = el("form", { class: "tier-controls", novalidate: true, onsubmit: async (submitEvent) => {
    submitEvent.preventDefault();
    if (holding) return;
    const check = showError();
    if (!check.ok) return input.focus();
    if (!isLoggedIn()) return goToLogin(); // booking needs an account; we come back here afterwards
    button.disabled = true;
    button.setAttribute("aria-busy", "true");
    try {
      const { booking } = await createBooking({ eventId: currentEvent.id, tierId: tier.id, quantity: check.quantity });
      startCheckout(tier, booking);
    } catch (problem) {
      if (problem instanceof ApiError && problem.code === "UNAUTHENTICATED") return goToLogin(); // the login ran out
      if (problem instanceof ApiError && problem.code === "SOLD_OUT") {
        await load("Sorry, someone else just took those tickets. The numbers below are up to date.");
        return;
      }
      if (!(problem instanceof ApiError)) console.error(problem);
      error.textContent = problem instanceof ApiError && problem.code === "VALIDATION"
        ? "That quantity was not accepted. Please check it and try again."
        : problem instanceof ApiError && problem.code === "NETWORK"
          ? problem.message
          : "We could not book these tickets. Please try again.";
    } finally {
      button.disabled = false;
      button.removeAttribute("aria-busy");
    }
  } }, [
    el("div", { class: "field" }, [
      el("label", { for: inputId, text: `Quantity (up to ${maxQuantity(tier.available)})` }),
      el("div", { class: "stepper" }, [
        el("button", { type: "button", class: "secondary", text: "−", "aria-label": "One fewer ticket", onclick: () => step(-1) }),
        input,
        el("button", { type: "button", class: "secondary", text: "+", "aria-label": "One more ticket", onclick: () => step(1) }),
      ]),
      error,
    ]),
    total, button,
  ]);
  return el("li", { class: "tier" }, [head, meter(tier), availability, form]);
}

function startCheckout(tier, booking) {
  holding = true;
  $("tiers").disabled = true;
  for (const note of document.querySelectorAll("#tiers .field-error")) note.textContent = ""; // old messages would only confuse
  openCheckout({
    event: currentEvent, tier, booking,
    onPaid: () => { holding = false; load(); }, // refresh the seat numbers
    onClose: ({ reason }) => { holding = false; load(NOTICES[reason]).then(() => $("event").scrollIntoView()); },
  });
}

// "Pay now" on My tickets (or an accepted waitlist offer): carry on paying for a booking we already have.
async function resumePayment(reference) {
  resumeRef = null;
  history.replaceState(null, "", `event.html?id=${encodeURIComponent(currentEvent.id)}`);
  try {
    const { booking } = await getBooking(reference);
    const tier = currentEvent.tiers.find((item) => item.id === booking.tierId);
    if (booking.status !== "PENDING" || !tier || booking.secondsLeft <= 0) {
      setNotice(booking.expired ? "That booking expired before it was paid." : "That booking can no longer be paid.");
      return;
    }
    startCheckout(tier, booking);
  } catch (error) {
    if (error instanceof ApiError && error.code === "UNAUTHENTICATED") return goToLogin();
    setNotice("We could not find that booking.");
  }
}

renderNav();
load();
