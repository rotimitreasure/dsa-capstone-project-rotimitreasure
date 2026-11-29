// The organizer's page: create events, add ticket tiers, publish, see bookings, choose door staff.
import { listMyEvents, createEvent, setEventImage, removeEventImage, addTier, publishEvent, unpublishEvent, listEventBookings, listEventStaff, assignStaff, listStaffRequests, answerStaffRequest, ApiError } from "../api.js";
import { el, clear, toast } from "../ui.js";
import { formatPrice, formatDate, describeBookingStatus } from "../format.js";
import { parseEventForm, parseTierForm } from "../rules.js";
import { getUser, goToLogin } from "../session.js";
import { renderNav } from "../nav.js";
import { eventPicture } from "../art.js";
import { prepareImage, previewImage, ImageProblem } from "../image.js";

const $ = (id) => document.getElementById(id);

function problem(error) {
  if (!(error instanceof ApiError)) return "Something went wrong. Please try again.";
  switch (error.code) {
    case "VALIDATION": return "That was not accepted. Please check the details.";
    case "FORBIDDEN": return "Only the organizer who made this event can change it.";
    case "INVALID_STATE": return "That is not possible right now. An event needs at least one ticket tier before it can be published.";
    case "IMAGE_INVALID": return "That file is not a picture we can use. Please choose a JPG, PNG or WebP photo.";
    case "IMAGE_TOO_LARGE": return "That picture is too big even after shrinking. Please choose a different one.";
    case "STAFF_NOT_FOUND": return "There is no staff account with that email. They need to sign up first and choose \"Check people in at the door\".";
    case "NETWORK": return error.message;
    default: return "Something went wrong. Please try again.";
  }
}

function handleProblem(error, where) {
  if (error instanceof ApiError && error.code === "UNAUTHENTICATED") return goToLogin("organizer.html");
  if (!(error instanceof ApiError)) console.error(error);
  where.textContent = problem(error);
}

function say(text) {
  $("organizer-message").textContent = text;
  $("organizer-message").hidden = !text;
}

// ---- the pieces of one event -----------------------------------------------------------------------
function tierRow(tier) {
  const percent = tier.capacity > 0 ? Math.round((tier.sold / tier.capacity) * 100) : 0;
  const fill = el("span");
  requestAnimationFrame(() => fill.style.setProperty("width", `${percent}%`));
  return el("li", { class: "mini-tier" }, [
    el("div", {}, [el("span", { text: tier.name }), el("span", { text: tier.priceKobo === 0 ? "Free" : formatPrice(tier.priceKobo) })]),
    el("div", { class: "meter", role: "presentation" }, [fill]),
    el("span", { class: "meta", text: `${tier.sold} of ${tier.capacity} sold` }),
  ]);
}

function bookingsTable(bookings) {
  if (bookings.length === 0) return el("p", { class: "hint", text: "No bookings yet." });
  const head = el("tr", {}, ["Reference", "Buyer", "Tickets", "Total", "Status"].map((text) => el("th", { scope: "col", text })));
  const rows = bookings.map((booking) => el("tr", {}, [
    el("td", {}, [el("span", { class: "ref", text: booking.reference })]),
    el("td", { text: booking.buyerEmail ?? "-" }),
    el("td", { text: `${booking.quantity} x ${booking.tierName ?? ""}` }),
    el("td", { text: formatPrice(booking.totalKobo) }),
    el("td", {}, [el("span", { class: `badge ${describeBookingStatus(booking.status).badge}`, text: describeBookingStatus(booking.status).text })]),
  ]));
  return el("div", { class: "table-scroll", tabindex: "0", role: "region", "aria-label": "Bookings for this event" }, [
    el("table", {}, [el("thead", {}, [head]), el("tbody", {}, rows)]),
  ]);
}

// Staff who asked to work this event: the organizer approves or declines each one.
function requestsBlock(event, requests, note) {
  const row = (request) => {
    const approve = el("button", { type: "button", class: "small", text: "Approve", "aria-label": `Approve ${request.email} for ${event.title}` });
    const decline = el("button", { type: "button", class: "secondary small", text: "Decline", "aria-label": `Decline ${request.email} for ${event.title}` });
    const answer = (decision) => async () => {
      approve.disabled = decline.disabled = true;
      try {
        await answerStaffRequest(event.id, request.id, decision);
        toast(decision === "approve" ? `${request.email} can now check people in for ${event.title}.` : `Declined ${request.email}.`);
        await load();
      } catch (error) {
        approve.disabled = decline.disabled = false;
        if (error instanceof ApiError && error.code === "INVALID_STATE") { await load(); return; }
        handleProblem(error, note);
      }
    };
    approve.addEventListener("click", answer("approve"));
    decline.addEventListener("click", answer("decline"));
    return el("li", { class: "work-item" }, [el("strong", { text: request.email }), el("div", { class: "actions" }, [approve, decline])]);
  };
  return el("details", { open: requests.length > 0 }, [
    el("summary", { class: "meta" }, [`Staff requests (${requests.length})`, requests.length ? el("span", { class: "badge badge-few", text: "Needs your answer" }) : null]),
    requests.length
      ? el("ul", { class: "plain work-list" }, requests.map(row))
      : el("p", { class: "hint", text: "No staff are waiting. Staff can ask to work your event from their Door check-in page." }),
  ]);
}

function staffBlock(event, staff, rowId, note) {
  const emailId = `${rowId}-staff-email`;
  const errorId = `${rowId}-staff-error`;
  const form = el("form", { class: "stack", novalidate: true, "aria-label": `Assign door staff to ${event.title}`, onsubmit: async (submit) => {
    submit.preventDefault();
    const input = $(emailId);
    const email = input.value.trim();
    $(errorId).textContent = "";
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { $(errorId).textContent = "Enter the staff member's email address."; input.setAttribute("aria-invalid", "true"); return input.focus(); }
    input.setAttribute("aria-invalid", "false");
    try {
      await assignStaff(event.id, email);
      toast(`${email} can now check people in for ${event.title}.`);
      await load();
    } catch (error) {
      if (error instanceof ApiError && error.code === "STAFF_NOT_FOUND") $(errorId).textContent = problem(error);
      else handleProblem(error, note);
    }
  } }, [
    el("div", { class: "field" }, [
      el("label", { for: emailId, text: "Add door staff by email" }),
      el("input", { id: emailId, type: "email", autocomplete: "off", "aria-describedby": errorId }),
      el("p", { id: errorId, class: "field-error" }),
    ]),
    el("button", { type: "submit", class: "secondary", text: "Assign staff" }),
  ]);
  return el("details", {}, [
    el("summary", { class: "meta", text: `Door staff (${staff.length})` }),
    staff.length ? el("ul", { class: "plain" }, staff.map((person) => el("li", { text: person.email }))) : el("p", { class: "hint", text: "Nobody is assigned yet. Staff can only scan tickets for events you assign them to." }),
    form,
  ]);
}

// Change or remove the picture of one event. The photo is shrunk on the phone first (image.js).
function imageTools(event, rowId, note) {
  const inputId = `${rowId}-image`;
  const errorId = `${rowId}-image-error`;
  const preview = el("div", { class: "image-preview", hidden: true });
  const error = el("p", { id: errorId, class: "field-error", role: "alert" });
  let prepared = null;
  const save = el("button", { type: "button", class: "secondary", text: event.imageUrl ? "Replace picture" : "Save picture", disabled: true });
  const input = el("input", { id: inputId, type: "file", accept: "image/jpeg,image/png,image/webp", "aria-describedby": errorId });

  input.addEventListener("change", async () => {
    error.textContent = "";
    prepared = null;
    save.disabled = true;
    clear(preview);
    preview.hidden = true;
    if (!input.files?.length) return;
    try {
      prepared = await prepareImage(input.files[0]);
      clear(preview, [previewImage(prepared, "Preview of the new picture")]);
      preview.hidden = false;
      save.disabled = false;
    } catch (problemFound) {
      error.textContent = problemFound instanceof ImageProblem ? problemFound.message : "We could not read that picture.";
    }
  });

  save.addEventListener("click", async () => {
    if (!prepared) return;
    save.disabled = true;
    save.setAttribute("aria-busy", "true");
    try {
      await setEventImage(event.id, prepared);
      await load(`The picture for ${event.title} was updated.`);
    } catch (caught) {
      save.disabled = false;
      save.removeAttribute("aria-busy");
      handleProblem(caught, error);
    }
  });

  const remove = event.imageUrl
    ? el("button", { type: "button", class: "danger small", text: "Remove picture", onclick: async (click) => {
      click.currentTarget.disabled = true;
      try {
        await removeEventImage(event.id);
        await load(`The picture for ${event.title} was removed. The drawn artwork is shown again.`);
      } catch (caught) {
        click.currentTarget.disabled = false;
        handleProblem(caught, note);
      }
    } })
    : null;

  return el("details", { class: "image-tools" }, [
    el("summary", { class: "meta", text: event.imageUrl ? "Change the event picture" : "Add an event picture" }),
    el("div", { class: "image-field stack" }, [
      el("label", { for: inputId, text: "Choose a photo (JPG, PNG or WebP)" }),
      input, preview, error,
      el("div", { class: "actions" }, [save, remove]),
    ]),
  ]);
}

function eventArticle(entry, index) {
  const { event, bookings, summary, staff, requests } = entry;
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
    class: published ? "secondary" : "",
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
    el("div", { class: "poster" }, [eventPicture(event, { alt: `Picture for ${event.title}` })]),
    el("div", { class: "card-body" }, [
      el("div", { class: "tier-head" }, [
        el("h3", {}, [published ? el("a", { href: `event.html?id=${encodeURIComponent(event.id)}`, text: event.title }) : event.title]),
        el("span", { class: `badge ${published ? "badge-ok" : "badge-few"}`, text: published ? "Published" : "Draft" }),
      ]),
      el("p", { class: "meta", text: formatDate(event.startsAt) }),
      el("p", { class: "meta", text: `${event.venue || "No venue"}, ${event.city}` }),
      event.tiers.length === 0
        ? el("p", { class: "hint", text: "No ticket tiers yet. Add one before you publish." })
        : el("ul", { class: "plain" }, event.tiers.map(tierRow)),
      el("p", { class: "meta", text: `${summary.ticketsSold} tickets sold - ${formatPrice(summary.revenueKobo)} - ${summary.checkedIn} checked in${summary.waitlist ? ` - ${summary.waitlist} on the waitlist` : ""}` }),
      el("details", {}, [el("summary", { class: "meta", text: `Bookings (${bookings.length})` }), bookingsTable(bookings)]),
      imageTools(event, rowId, note),
      requestsBlock(event, requests, note),
      staffBlock(event, staff, rowId, note),
      tierForm,
      el("div", { class: "actions" }, [toggle]),
      note,
    ]),
  ])]);
}

function drawStats(entries) {
  const sum = (pick) => entries.reduce((total, entry) => total + pick(entry), 0);
  const stat = (value, label) => el("div", { class: "stat" }, [el("b", { text: value }), el("span", { text: label })]);
  clear($("stats"), [
    stat(String(entries.length), "Events"),
    stat(String(entries.filter((entry) => entry.event.status === "PUBLISHED").length), "Published"),
    stat(String(sum((entry) => entry.summary.ticketsSold)), "Tickets sold"),
    stat(formatPrice(sum((entry) => entry.summary.revenueKobo)), "Sales"),
    sum((entry) => entry.requests.length) > 0 ? stat(String(sum((entry) => entry.requests.length)), "Staff requests waiting") : null,
  ].filter(Boolean));
}

async function load(message = "") {
  say(message);
  $("events").setAttribute("aria-busy", "true");
  try {
    const { events } = await listMyEvents();
    // The bookings and door staff of each event (the server only shows an organizer their own).
    const entries = await Promise.all(events.map(async (event) => {
      const [{ bookings, summary }, { staff }, { requests }] = await Promise.all([listEventBookings(event.id), listEventStaff(event.id), listStaffRequests(event.id)]);
      return { event, bookings, summary, staff, requests };
    }));
    drawStats(entries);
    clear($("events"), entries.map(eventArticle));
    $("events-count").textContent = entries.length === 0 ? "You have not created any events yet. Open \"Create an event\" above to start." : `${entries.length} event${entries.length === 1 ? "" : "s"}`;
  } catch (error) {
    handleProblem(error, $("organizer-error"));
  } finally {
    $("events").setAttribute("aria-busy", "false");
  }
}

// ---- the form that creates an event -------------------------------------------------------------------------
let newPicture = null; // the picture chosen in the create form, already shrunk

$("event-image").addEventListener("change", async () => {
  newPicture = null;
  $("event-image-error").textContent = "";
  clear($("event-image-preview"));
  $("event-image-preview").hidden = true;
  const file = $("event-image").files?.[0];
  if (!file) return;
  try {
    newPicture = await prepareImage(file);
    clear($("event-image-preview"), [previewImage(newPicture, "Preview of the event picture")]);
    $("event-image-preview").hidden = false;
  } catch (problemFound) {
    $("event-image-error").textContent = problemFound instanceof ImageProblem ? problemFound.message : "We could not read that picture.";
  }
});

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
    const { event: created } = await createEvent(value);
    let pictureNote = "";
    if (newPicture) {
      try { await setEventImage(created.id, newPicture); } catch { pictureNote = " The picture could not be saved: add it again under the event."; }
    }
    $("event-form").reset();
    newPicture = null;
    clear($("event-image-preview"));
    $("event-image-preview").hidden = true;
    $("create-panel").open = false;
    await load(`"${value.title}" was created as a draft. Add a ticket tier, then publish it.${pictureNote}`);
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
