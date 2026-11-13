// The API routes. This is the ROUTES layer: it works out WHO is asking,
// calls ONE service method, and wraps the result. It makes no business decisions.
//
// People log in with POST /api/auth/login and then send
//     Authorization: Bearer <token>
// The role inside the (signed) token decides what they may do.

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

function registerRoutes(router, { eventService, bookingService, guards }) {
  const anyUser = (headers) => guards.authenticate(headers);
  const organizer = (headers) => guards.requireRole(guards.authenticate(headers), "organizer");

  // ---- events: anyone may look ----
  router.get("/api/events", async ({ query }) => {
    const { criteria, sortBy } = parseSearchQuery(query);
    return { status: 200, body: { events: await eventService.searchEvents(criteria, sortBy) } };
  });

  // A draft is only visible to the organizer who made it.
  router.get("/api/events/:id", async ({ params, headers }) => ({
    status: 200,
    body: { event: await eventService.getEvent(params.id, guards.optionalUser(headers)?.id ?? null) },
  }));

  // ---- events: organizers only ----
  router.get("/api/organizer/events", async ({ headers }) => ({
    status: 200,
    body: { events: await eventService.listOwnEvents(organizer(headers).id) },
  }));

  router.post("/api/events", async ({ headers, body }) => ({
    status: 201,
    body: { event: await eventService.createEvent(organizer(headers).id, body) },
  }));

  router.post("/api/events/:id/tiers", async ({ params, headers, body }) => ({
    status: 201,
    body: { tier: await eventService.addTier(organizer(headers).id, params.id, body) },
  }));

  router.post("/api/events/:id/publish", async ({ params, headers }) => ({
    status: 200,
    body: { event: await eventService.publishEvent(organizer(headers).id, params.id) },
  }));

  router.post("/api/events/:id/unpublish", async ({ params, headers }) => ({
    status: 200,
    body: { event: await eventService.unpublishEvent(organizer(headers).id, params.id) },
  }));

  // ---- bookings: any logged-in person, and only their OWN ----
  router.post("/api/bookings", async ({ headers, body }) => ({
    status: 201,
    body: { booking: await bookingService.createBooking(anyUser(headers).id, body) },
  }));

  router.get("/api/bookings", async ({ headers }) => ({
    status: 200,
    body: { bookings: await bookingService.listMyBookings(anyUser(headers).id) },
  }));

  router.get("/api/bookings/:reference", async ({ params, headers }) => ({
    status: 200,
    body: { booking: await bookingService.getBooking(anyUser(headers).id, params.reference) },
  }));

  router.post("/api/bookings/:reference/pay", async ({ params, headers, body }) => ({
    status: 200,
    body: { booking: await bookingService.payBooking(anyUser(headers).id, params.reference, body) },
  }));

  router.post("/api/bookings/:reference/cancel", async ({ params, headers }) => ({
    status: 200,
    body: { booking: await bookingService.cancelBooking(anyUser(headers).id, params.reference) },
  }));
}

module.exports = { registerRoutes, parseSearchQuery };
