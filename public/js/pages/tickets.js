// "My tickets": the logged-in person's own bookings.
import { listMyBookings, cancelBooking, ApiError } from "../api.js";
import { el, clear } from "../ui.js";
import { formatPrice, formatDate, describeBookingStatus } from "../format.js";
import { isLoggedIn, goToLogin } from "../session.js";
import { renderNav } from "../nav.js";

const $ = (id) => document.getElementById(id);

function bookingCard(booking) {
  const status = describeBookingStatus(booking.status);
  return el("li", {}, [
    el("article", { class: "card booking" }, [
      el("h3", {}, [el("a", { href: `event.html?id=${encodeURIComponent(booking.eventId)}`, text: booking.eventTitle })]),
      el("p", { class: "meta", text: formatDate(booking.startsAt) }),
      el("p", { class: "meta", text: `${booking.venue}, ${booking.city}` }),
      el("p", { text: `${booking.quantity} x ${booking.tierName} - ${formatPrice(booking.totalKobo)}` }),
      el("p", {}, [el("span", { class: `badge ${status.badge}`, text: status.text })]),
      el("p", { class: "meta" }, ["Reference: ", el("span", { class: "ref", text: booking.reference })]),
      booking.status === "PENDING"
        ? el("div", { class: "actions" }, [
          el("button", {
            type: "button", class: "secondary", text: "Cancel booking",
            "aria-label": `Cancel booking ${booking.reference}`,
            onclick: (click) => cancel(booking.reference, click.currentTarget),
          }),
        ])
        : null,
    ]),
  ]);
}

function showProblem(error) {
  if (error instanceof ApiError && error.code === "UNAUTHENTICATED") return goToLogin("tickets.html");
  console.error(error);
  clear($("tickets-error"), [
    el("p", { class: "form-error", text: error.code === "NETWORK" ? error.message : "We could not load your bookings. Please try again." }),
    el("button", { type: "button", text: "Try again", onclick: () => load() }),
  ]);
}

async function cancel(reference, button) {
  button.disabled = true;
  try {
    await cancelBooking(reference);
    await load();
    $("tickets-message").textContent = `Booking ${reference} was cancelled and the seats were released.`;
  } catch (error) {
    button.disabled = false;
    showProblem(error);
  }
}

async function load() {
  clear($("tickets-error"));
  $("tickets-message").textContent = "";
  $("tickets").setAttribute("aria-busy", "true");
  try {
    const { bookings } = await listMyBookings();
    clear($("tickets"), bookings.map(bookingCard));
    $("tickets-count").textContent = bookings.length === 0
      ? "You have no bookings yet."
      : `${bookings.length} booking${bookings.length === 1 ? "" : "s"}`;
    $("empty").hidden = bookings.length > 0;
  } catch (error) {
    showProblem(error);
  } finally {
    $("tickets").setAttribute("aria-busy", "false");
  }
}

renderNav();
if (isLoggedIn()) load();
else goToLogin("tickets.html");
