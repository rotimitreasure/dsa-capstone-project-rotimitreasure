// What the API shows about an event, a tier and a booking.
// We pick fields on purpose, so an internal field never leaks by accident.

function tierView(tier) {
  return {
    id: tier.id,
    name: tier.name,
    priceKobo: tier.priceKobo,
    capacity: tier.capacity,
    sold: tier.sold,
    available: tier.available,
  };
}

// The address of the organizer's picture, or null. The version in the address changes
// whenever the picture does, so a browser never keeps showing an old one.
function imageUrl(event) {
  return event.imageVersion ? `/api/events/${encodeURIComponent(event.id)}/image?v=${encodeURIComponent(event.imageVersion)}` : null;
}

function eventView(event) {
  return {
    id: event.id,
    title: event.name,
    city: event.city,
    venue: event.venue,
    startsAt: event.startsAt,
    status: event.status,
    organizerId: event.organizerId,
    imageUrl: imageUrl(event),
    tiers: [...event.ticketTiers.values()].map(tierView),
  };
}

// `now` (a Date) lets the view say how many seconds of an unpaid hold are left.
function bookingView(event, booking, now = new Date()) {
  const expiresAt = booking.expiresAt ?? null;
  return {
    reference: booking.reference,
    eventId: event.id,
    tierId: booking.tierId,
    quantity: booking.quantity,
    totalKobo: booking.totalKobo,
    status: booking.status,
    expiresAt,
    secondsLeft: booking.status === "PENDING" && expiresAt
      ? Math.max(0, Math.ceil((new Date(expiresAt).getTime() - now.getTime()) / 1000))
      : null,
    refundKobo: booking.refundKobo ?? 0,
    expired: booking.cancelReason === "EXPIRED",
    checkedInAt: booking.checkedInAt ?? null,
  };
}

// A booking together with what the person needs to recognise it ("My tickets").
function myBookingView(event, booking, now) {
  const tier = event.ticketTiers.get(booking.tierId);
  return {
    ...bookingView(event, booking, now),
    eventTitle: event.name,
    city: event.city,
    venue: event.venue,
    startsAt: event.startsAt,
    tierName: tier ? tier.name : null,
  };
}

module.exports = {
  imageUrl, tierView, eventView, bookingView, myBookingView };
