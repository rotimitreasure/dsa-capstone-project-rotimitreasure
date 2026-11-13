// The organizer's page: create events, add ticket tiers, publish.
import { listMyEvents, createEvent, addTier, publishEvent, unpublishEvent, ApiError } from "../api.js";
import { el, clear } from "../ui.js";
import { formatPrice, formatDate } from "../format.js";
import { parseEventForm, parseTierForm } from "../rules.js";
import { getUser, goToLogin } from "../session.js";
import { renderNav } from "../nav.js";

const $ = (id) => document.getElementById(id);

function problem(error) {
  if (!(error instanceof ApiError)) return "Something went wrong. Please try again.";
  switch (error.code) {
    case "VALIDATION": return "That was not accepted. Please check the details.";
    case "FORBIDDEN": return "Only the organizer who made this event can change it.";
    case "INVALID_STATE": return "That is not possible right now. An event needs at least one ticket tier before it can be published.";
    case "NETWORK": return error.message;
    default: return "Something went wrong. Please try again.";
  }
}

function handleProblem(error, where) {
  if (error instanceof ApiError && error.code === "UNAUTHENTICATED") return goToLogin("organizer.html");
  if (!(error instanceof ApiError)) console.error(error);
  where.textContent = problem(error);
}

// ---- one event, with its tiers, its tier form, and publish ----------------------------

function eventArticle(event, index) {
  const published = event.status === "PUBLISHED";
  const note = el("p", { class: "form-error", role: "alert" });
  const rowId = `tier-${index}`;

  const tierForm = el("form", { class: "stack", novalidate: true, "aria-label": `Add a ticket tier to ${event.title}`, onsubmit: async (submit) => {
    submit.preventDefault();
    note.textContent = "";
    const { errors, value } = parseTierForm({
      name: $(`${rowId}-name`).value, price: $(`${rowId}-price`).value, capacity: $(`${rowId}-capacity`).value,
    });
    for (const key of ["name", "price", "capacity"]) {
      $(`${rowId}-${key}-error`).textContent = errors[key] ?? "";
      $(`${rowId}-${key}`).setAttribute("aria-invalid", errors[key] ? "true" : "false");
    }
    const first = ["name", "price", "capacity"].find((key) => errors[key]);
    if (first) return $(`${rowId}-${first}`).focus();
    try {
      await addTier(event.id, value);
      await load(`Ticket tier "${value.name}" added to ${event.title}.`);
    } catch (error) {
      handleProblem(error, note);
    }
  } }, [
    el("h4", { text: "Add a ticket tier" }),
    ...[["name", "Tier name", "e.g. General"], ["price", "Price (₦, whole number)", "e.g. 5000"], ["capacity", "Number of tickets", "e.g. 100"]].map(([key, label, hint]) =>
      el("div", { class: "field" }, [
        el("label", { for: `${rowId}-${key}`, text: label }),
        el("input", { id: `${rowId}-${key}`, type: "text", inputmode: key === "name" ? "text" : "numeric", placeholder: hint, autocomplete: "off", "aria-describedby": `${rowId}-${key}-error` }),
        el("p", { id: `${rowId}-${key}-error`, class: "field-error" }),
      ])),
    el("button", { type: "submit", class: "secondary", text: "Add tier" }),
  ]);

  const toggle = el("button", {
    type: "button",
    text: published ? "Unpublish" : "Publish",
    disabled: !published && event.tiers.length === 0,
    onclick: async (click) => {
      click.currentTarget.disabled = true;
      note.textContent = "";
      try {
        await (published ? unpublishEvent(event.id) : publishEvent(event.id));
        await load(`${event.title} is now ${published ? "a draft" : "published"}.`);
      } catch (error) {
        click.currentTarget.disabled = false;
        handleProblem(error, note);
      }
    },
  });

  return el("li", {}, [el("article", { class: "card organizer-event" }, [
    el("div", { class: "tier-head" }, [
      el("h3", {}, [published ? el("a", { href: `event.html?id=${encodeURIComponent(event.id)}`, text: event.title }) : event.title]),
      el("span", { class: `badge ${published ? "badge-ok" : "badge-few"}`, text: published ? "Published" : "Draft" }),
    ]),
    el("p", { class: "meta", text: formatDate(event.startsAt) }),
    el("p", { class: "meta", text: `${event.venue || "No venue"}, ${event.city}` }),
    event.tiers.length === 0
      ? el("p", { class: "hint", text: "No ticket tiers yet. Add one before you publish." })
      : el("ul", { class: "plain" }, event.tiers.map((tier) =>
        el("li", { text: `${tier.name}: ${formatPrice(tier.priceKobo)}, ${tier.sold} of ${tier.capacity} sold` }))),
    tierForm,
    el("div", { class: "actions" }, [toggle]),
    note,
  ])]);
}

async function load(message = "") {
  $("organizer-message").textContent = message;
  $("events").setAttribute("aria-busy", "true");
  try {
    const { events } = await listMyEvents();
    clear($("events"), events.map(eventArticle));
    $("events-count").textContent = events.length === 0 ? "You have not created any events yet." : `${events.length} event${events.length === 1 ? "" : "s"}`;
  } catch (error) {
    handleProblem(error, $("organizer-error"));
  } finally {
    $("events").setAttribute("aria-busy", "false");
  }
}

// ---- the form that creates an event ------------------------------------------------------------

$("event-form").addEventListener("submit", async (submit) => {
  submit.preventDefault();
  $("create-error").textContent = "";
  const { errors, value } = parseEventForm({
    title: $("event-title").value, city: $("event-city").value, venue: $("event-venue").value, when: $("event-when").value,
  });
  for (const key of ["title", "city", "when"]) {
    $(`event-${key}-error`).textContent = errors[key] ?? "";
    $(`event-${key}`).setAttribute("aria-invalid", errors[key] ? "true" : "false");
  }
  const first = ["title", "city", "when"].find((key) => errors[key]);
  if (first) return $(`event-${first}`).focus();

  const button = $("create-button");
  button.disabled = true;
  try {
    await createEvent(value);
    $("event-form").reset();
    await load(`"${value.title}" was created as a draft. Add a ticket tier, then publish it.`);
  } catch (error) {
    handleProblem(error, $("create-error"));
  } finally {
    button.disabled = false;
  }
});

function init() {
  renderNav();
  const user = getUser();
  if (!user) return goToLogin("organizer.html");
  if (user.role !== "organizer") {
    $("not-organizer").hidden = false;
    return;
  }
  $("organizer-content").hidden = false;
  load();
}

init();
