// One event: its tiers, a quantity picker for each, and then checkout.
import { getEvent, createBooking, ApiError } from "../api.js";
import { el, clear } from "../ui.js";
import { formatPrice, formatDate, describeAvailability } from "../format.js";
import { checkQuantity, maxQuantity } from "../rules.js";
import { openCheckout } from "./checkout.js";
import { renderNav } from "../nav.js";
import { isLoggedIn, goToLogin } from "../session.js";

const $ = (id) => document.getElementById(id);
let currentEvent = null;
let holding = false; // true while a booking is waiting at checkout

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
  clear($("event-error"), [
    el("p", { class: "form-error", text }),
    canRetry ? el("button", { type: "button", text: "Try again", onclick: () => load() }) : null,
    el("p", {}, [el("a", { href: "index.html", text: "Back to all events" })]),
  ]);
}

async function load(notice) {
  const id = new URLSearchParams(location.search).get("id");
  if (!id) return showProblem("No event was chosen.", false);
  try {
    const { event } = await getEvent(id);
    currentEvent = event;
    document.title = `${event.title} - Event Ticketing`;
    clear($("event-error"));
    render(event);
    setNotice(notice);
  } catch (error) {
    if (error instanceof ApiError && error.code === "NOT_FOUND") {
      showProblem("We could not find that event. It may have been removed.", false);
    } else {
      console.error(error);
      showProblem("We could not load this event. Please try again.", true);
    }
  }
}

function render(event) {
  clear($("event"), [
    el("h1", { text: event.title }),
    el("p", { class: "meta", text: formatDate(event.startsAt) }),
    el("p", { class: "meta", text: `${event.venue}, ${event.city}` }),
    el("h2", { text: "Tickets" }),
    isLoggedIn() ? null : el("p", { class: "notice" }, [
      "Please ",
      el("a", { href: `login.html?next=${encodeURIComponent(`event.html${location.search}`)}`, text: "log in or sign up" }),
      " to book tickets.",
    ]),
    el("fieldset", { id: "tiers", class: "tier-fieldset", disabled: holding }, [
      el("legend", { class: "visually-hidden", text: "Choose your tickets" }),
      el("ul", { class: "tiers" }, event.tiers.map((tier, index) => tierItem(tier, index))),
    ]),
  ]);
  $("event").setAttribute("aria-busy", "false");
}

function tierItem(tier, index) {
  const soldOut = tier.available <= 0;
  const head = el("div", { class: "tier-head" }, [
    el("h3", { text: tier.name }),
    el("span", { class: "price", text: formatPrice(tier.priceKobo) }),
  ]);
  const availability = el("p", { class: "seats" }, [
    el("span", {
      class: `badge ${soldOut ? "badge-soldout" : tier.available <= 10 ? "badge-few" : "badge-ok"}`,
      text: describeAvailability(tier.available),
    }),
  ]);

  // A sold-out tier has no quantity box, and its button is disabled.
  if (soldOut) {
    return el("li", { class: "tier soldout" }, [
      head, availability,
      el("div", { class: "tier-controls" }, [el("button", { type: "button", disabled: true, text: "Sold out" })]),
    ]);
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
    button.textContent = "Booking...";
    try {
      const { booking } = await createBooking({ eventId: currentEvent.id, tierId: tier.id, quantity: check.quantity });
      holding = true;
      $("tiers").disabled = true;
      for (const note of document.querySelectorAll("#tiers .field-error")) note.textContent = ""; // old messages would only confuse
      openCheckout({
        event: currentEvent, tier, booking,
        onPaid: () => { holding = false; load(); }, // refresh the seat numbers
        onClose: ({ reason }) => { holding = false; load(NOTICES[reason]).then(() => $("event").scrollIntoView()); },
      });
    } catch (problem) {
      if (problem instanceof ApiError && problem.code === "UNAUTHENTICATED") return goToLogin(); // the login ran out
      if (problem instanceof ApiError && problem.code === "SOLD_OUT") {
        await load("Sorry, someone else just took those tickets. The numbers below are up to date.");
        return;
      }
      console.error(problem);
      error.textContent = problem instanceof ApiError && problem.code === "VALIDATION"
        ? "That quantity was not accepted. Please check it and try again."
        : problem instanceof ApiError && problem.code === "NETWORK"
          ? problem.message
          : "We could not book these tickets. Please try again.";
    } finally {
      button.disabled = false;
      button.textContent = "Book tickets";
    }
  } }, [
    el("div", { class: "field" }, [
      el("label", { for: inputId, text: `Quantity (up to ${maxQuantity(tier.available)})` }),
      input, error,
    ]),
    total, button,
  ]);

  return el("li", { class: "tier" }, [head, availability, form]);
}

renderNav();
load();
