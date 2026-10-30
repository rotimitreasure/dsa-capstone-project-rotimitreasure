// The API routes. This is the ROUTES layer: it reads the request, calls ONE
// service method, and wraps the result. It makes no business decisions.
//
// Until Build 7 (real login), the caller says who they are with the
// x-user-id header.

const { DomainError } = require("../errors");

const USER_ID_PATTERN = /^[\w.@:-]{1,64}$/;

// Writes need a user. Missing header -> 401. Strange characters -> 400.
function requireUser(headers) {
  const raw = headers["x-user-id"];
  if (typeof raw !== "string" || raw.trim() === "") throw new DomainError("UNAUTHENTICATED");
  const userId = raw.trim();
  if (!USER_ID_PATTERN.test(userId)) throw new DomainError("VALIDATION");
  return userId;
}

// Reading a single event: the user is optional (an organizer may see their draft).
function optionalUser(headers) {
  return headers["x-user-id"] === undefined ? null : requireUser(headers);
}

// ?q=jazz&city=lagos&maxPriceKobo=500000&sortBy=price  ->  { criteria, sortBy }
// Empty values (?q=) count as "not given". Values of the wrong kind are passed
// on as they are, and the rules answer VALIDATION.
function parseSearchQuery(query) {
  const get = (name) => {
    const value = query.get(name);
    return value === null || value === "" ? undefined : value;
  };
  const criteria = { q: get("q"), city: get("city"), from: get("from"), to: get("to") };

  const maxPrice = get("maxPriceKobo");
  if (maxPrice !== undefined) criteria.maxPriceKobo = /^\d+$/.test(maxPrice) ? Number(maxPrice) : maxPrice;

  const onlyAvailable = get("onlyAvailable");
  if (onlyAvailable !== undefined) {
    criteria.onlyAvailable = onlyAvailable === "true" ? true : onlyAvailable === "false" ? false : onlyAvailable;
  }
  return { criteria, sortBy: get("sortBy") ?? "date" };
}

function registerRoutes(router, { eventService, bookingService }) {
  // ---- events ----
  router.post("/api/events", async ({ headers, body }) => ({
    status: 201,
    body: { event: await eventService.createEvent(requireUser(headers), body) },
  }));

  router.get("/api/events", async ({ query }) => {
    const { criteria, sortBy } = parseSearchQuery(query);
    return { status: 200, body: { events: await eventService.searchEvents(criteria, sortBy) } };
  });

  router.get("/api/events/:id", async ({ params, headers }) => ({
    status: 200,
    body: { event: await eventService.getEvent(params.id, optionalUser(headers)) },
  }));

  router.post("/api/events/:id/tiers", async ({ params, headers, body }) => ({
    status: 201,
    body: { tier: await eventService.addTier(requireUser(headers), params.id, body) },
  }));

  router.post("/api/events/:id/publish", async ({ params, headers }) => ({
    status: 200,
    body: { event: await eventService.publishEvent(requireUser(headers), params.id) },
  }));

  router.post("/api/events/:id/unpublish", async ({ params, headers }) => ({
    status: 200,
    body: { event: await eventService.unpublishEvent(requireUser(headers), params.id) },
  }));

  // ---- bookings ----
  router.post("/api/bookings", async ({ headers, body }) => ({
    status: 201,
    body: { booking: await bookingService.createBooking(requireUser(headers), body) },
  }));

  router.post("/api/bookings/:reference/pay", async ({ params, headers, body }) => ({
    status: 200,
    body: { booking: await bookingService.payBooking(requireUser(headers), params.reference, body) },
  }));

  router.post("/api/bookings/:reference/cancel", async ({ params, headers }) => ({
    status: 200,
    body: { booking: await bookingService.cancelBooking(requireUser(headers), params.reference) },
  }));
}

module.exports = { registerRoutes, requireUser, parseSearchQuery };
