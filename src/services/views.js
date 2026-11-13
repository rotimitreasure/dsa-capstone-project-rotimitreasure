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

function eventView(event) {
  return {
    id: event.id,
    title: event.name,
    city: event.city,
    venue: event.venue,
    startsAt: event.startsAt,
    status: event.status,
    organizerId: event.organizerId,
    tiers: [...event.ticketTiers.values()].map(tierView),
  };
}

function bookingView(event, booking) {
  return {
    reference: booking.reference,
    eventId: event.id,
    tierId: booking.tierId,
    quantity: booking.quantity,
    totalKobo: booking.totalKobo,
    status: booking.status,
  };
}

// A booking together with what the person needs to recognise it ("My tickets").
function myBookingView(event, booking) {
  const tier = event.ticketTiers.get(booking.tierId);
  return {
    ...bookingView(event, booking),
    eventTitle: event.name,
    city: event.city,
    venue: event.venue,
    startsAt: event.startsAt,
    tierName: tier ? tier.name : null,
  };
}

module.exports = { tierView, eventView, bookingView, myBookingView };
