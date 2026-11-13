// The home page: browse, search, filter and sort events.
import { listEvents } from "../api.js";
import { el, clear } from "../ui.js";
import { formatPrice, formatDate, describeAvailability } from "../format.js";
import { parseMaxPriceNaira } from "../rules.js";
import { renderNav } from "../nav.js";

const $ = (id) => document.getElementById(id);
let latestRequest = 0; // so a slow, old answer never replaces a newer one
let timer = null;

// ---- reading the form -----------------------------------------------------------

function readCriteria() {
  const price = parseMaxPriceNaira($("maxPrice").value);
  $("maxPrice-error").textContent = price.ok ? "" : price.message;
  $("maxPrice").setAttribute("aria-invalid", price.ok ? "false" : "true");
  if (!price.ok) return null;

  const criteria = { sortBy: $("sortBy").value };
  if ($("q").value.trim()) criteria.q = $("q").value.trim();
  if ($("city").value) criteria.city = $("city").value;
  if (price.kobo !== undefined) criteria.maxPriceKobo = price.kobo;
  if ($("onlyAvailable").checked) criteria.onlyAvailable = true;
  return criteria;
}

// Keep the filters in the address bar, so "Back" from an event brings them back.
function saveToUrl() {
  const params = new URLSearchParams();
  if ($("q").value.trim()) params.set("q", $("q").value.trim());
  if ($("city").value) params.set("city", $("city").value);
  if ($("maxPrice").value.trim()) params.set("max", $("maxPrice").value.trim());
  if ($("sortBy").value !== "date") params.set("sort", $("sortBy").value);
  if ($("onlyAvailable").checked) params.set("avail", "1");
  const query = params.toString();
  history.replaceState(null, "", query ? `?${query}` : location.pathname);
}

function loadFromUrl() {
  const params = new URLSearchParams(location.search);
  $("q").value = params.get("q") ?? "";
  $("maxPrice").value = params.get("max") ?? "";
  $("onlyAvailable").checked = params.get("avail") === "1";
  const sort = params.get("sort");
  if (["date", "price", "availability"].includes(sort)) $("sortBy").value = sort;
  const city = params.get("city");
  if (city && [...$("city").options].some((option) => option.value === city)) $("city").value = city;
}

// ---- drawing the results --------------------------------------------------------

function availabilityBadge(seatsLeft) {
  const kind = seatsLeft <= 0 ? "badge-soldout" : seatsLeft <= 10 ? "badge-few" : "badge-ok";
  return el("span", { class: `badge ${kind}`, text: describeAvailability(seatsLeft) });
}

function eventCard(event) {
  return el("li", {}, [
    el("article", { class: "card card-link" }, [
      el("h3", {}, [el("a", { href: `event.html?id=${encodeURIComponent(event.id)}`, text: event.title })]),
      el("p", { class: "meta", text: `${formatDate(event.startsAt)}` }),
      el("p", { class: "meta", text: `${event.venue}, ${event.city}` }),
      el("p", { class: "price", text: event.cheapestPriceKobo === null ? "No tickets yet" : `From ${formatPrice(event.cheapestPriceKobo)}` }),
      el("p", { class: "seats" }, [availabilityBadge(event.seatsLeft)]),
    ]),
  ]);
}

function showError(error) {
  console.error(error);
  clear($("error"), [
    el("p", { class: "form-error", text: "We could not load the events. Please try again." }),
    el("button", { type: "button", text: "Try again", onclick: () => search() }),
  ]);
  $("result-count").textContent = "";
}

async function search() {
  clearTimeout(timer);
  const criteria = readCriteria();
  if (criteria === null) return;
  saveToUrl();

  const request = ++latestRequest;
  $("results").setAttribute("aria-busy", "true");
  clear($("error"));
  try {
    const { events } = await listEvents(criteria);
    if (request !== latestRequest) return; // an newer search is already running
    clear($("results"), events.map(eventCard));
    $("result-count").textContent = events.length === 0
      ? "No events match your search. Try removing a filter."
      : `${events.length} event${events.length === 1 ? "" : "s"} found`;
  } catch (error) {
    if (request === latestRequest) showError(error);
  } finally {
    if (request === latestRequest) $("results").setAttribute("aria-busy", "false");
  }
}

function searchSoon() {
  clearTimeout(timer);
  timer = setTimeout(search, 200);
}

// ---- start ---------------------------------------------------------------------------

async function init() {
  renderNav();
  try {
    const { events } = await listEvents({}); // all events, just to learn the cities
    const cities = [...new Set(events.map((event) => event.city))].sort();
    for (const city of cities) $("city").append(el("option", { value: city, text: city }));
  } catch (error) {
    showError(error);
    return;
  }
  loadFromUrl();

  $("filters").addEventListener("submit", (event) => { event.preventDefault(); search(); });
  $("q").addEventListener("input", searchSoon);
  $("maxPrice").addEventListener("input", searchSoon);
  for (const id of ["city", "sortBy", "onlyAvailable"]) $(id).addEventListener("change", search);
  $("reset-filters").addEventListener("click", () => {
    $("filters").reset();
    search();
    $("q").focus();
  });
  search();
}

init();
