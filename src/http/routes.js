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

function registerRoutes(router, { eventService, bookingService, waitlistService, checkinService, staffRequestService, guards, limiter }) {
  const anyUser = (headers) => guards.authenticate(headers);
  const organizer = (headers) => guards.requireRole(guards.authenticate(headers), "organizer");
  const staff = (headers) => guards.requireRole(guards.authenticate(headers), "staff");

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

  // The picture of an event: anyone can see it, only the event's organizer can change it.
  router.get("/api/events/:id/image", async ({ params }) => {
    const image = await eventService.getImage(params.id);
    return { status: 200, raw: image.data, contentType: image.contentType };
  });

  router.put("/api/events/:id/image", async ({ params, headers, body }) => ({
    status: 200,
    body: { event: await eventService.setImage(organizer(headers).id, params.id, body) },
  }));

  router.delete("/api/events/:id/image", async ({ params, headers }) => ({
    status: 200,
    body: { event: await eventService.removeImage(organizer(headers).id, params.id) },
  }));

  // The organizer sees the bookings of their OWN events, and chooses their door staff.
  router.get("/api/organizer/events/:id/bookings", async ({ params, headers }) => ({
    status: 200,
    body: await eventService.listEventBookings(organizer(headers).id, params.id),
  }));

  router.get("/api/events/:id/staff", async ({ params, headers }) => ({
    status: 200,
    body: await eventService.listStaff(organizer(headers).id, params.id),
  }));

  router.post("/api/events/:id/staff", async ({ params, headers, body }) => ({
    status: 201,
    body: await eventService.assignStaff(organizer(headers).id, params.id, body),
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

  // What cancelling would give back. The screen shows it BEFORE the person confirms.
  router.get("/api/bookings/:reference/refund-preview", async ({ params, headers }) => ({
    status: 200,
    body: { refund: await bookingService.refundPreview(anyUser(headers).id, params.reference) },
  }));

  router.post("/api/bookings/:reference/cancel", async ({ params, headers }) => ({
    status: 200,
    body: { booking: await bookingService.cancelBooking(anyUser(headers).id, params.reference) },
  }));

  // ---- the waitlist ----
  if (waitlistService) {
    router.get("/api/waitlist", async ({ headers }) => ({
      status: 200,
      body: { entries: await waitlistService.listMine(anyUser(headers).id) },
    }));

    router.post("/api/waitlist", async ({ headers, body }) => ({
      status: 201,
      body: { entry: await waitlistService.join(anyUser(headers).id, body) },
    }));

    router.post("/api/waitlist/:id/accept", async ({ params, headers }) => ({
      status: 200,
      body: { booking: await waitlistService.accept(anyUser(headers).id, params.id) },
    }));

    router.post("/api/waitlist/:id/leave", async ({ params, headers }) => ({
      status: 200,
      body: { entry: await waitlistService.leave(anyUser(headers).id, params.id) },
    }));
  }

  // ---- staff ask to work an event; the event's organizer answers ----
  if (staffRequestService) {
    router.get("/api/staff/requests", async ({ headers }) => ({
      status: 200,
      body: { requests: await staffRequestService.listMine(staff(headers).id) },
    }));

    router.post("/api/staff/requests", async ({ headers, body }) => ({
      status: 201,
      body: { request: await staffRequestService.request(staff(headers).id, body) },
    }));

    router.post("/api/staff/requests/:id/withdraw", async ({ params, headers }) => {
      await staffRequestService.withdraw(staff(headers).id, params.id);
      return { status: 200, body: { withdrawn: true } };
    });

    router.get("/api/events/:id/staff-requests", async ({ params, headers }) => ({
      status: 200,
      body: { requests: await staffRequestService.listForEvent(organizer(headers).id, params.id) },
    }));

    router.post("/api/events/:id/staff-requests/:requestId/approve", async ({ params, headers }) => ({
      status: 200,
      body: { request: await staffRequestService.decide(organizer(headers).id, params.id, params.requestId, "APPROVED") },
    }));

    router.post("/api/events/:id/staff-requests/:requestId/decline", async ({ params, headers }) => ({
      status: 200,
      body: { request: await staffRequestService.decide(organizer(headers).id, params.id, params.requestId, "DECLINED") },
    }));
  }

  // ---- the door: staff only ----
  if (checkinService) {
    router.get("/api/staff/events", async ({ headers }) => ({
      status: 200,
      body: { events: await eventService.listStaffEvents(staff(headers).id) },
    }));

    router.post("/api/checkin", async ({ headers, body, ip }) => {
      const user = staff(headers); // wrong role -> FORBIDDEN before anything else
      limiter?.checkin.hit(`checkin:${ip}`);
      return { status: 200, body: await checkinService.scan(user, body) };
    });
  }
}

module.exports = { registerRoutes, parseSearchQuery };
