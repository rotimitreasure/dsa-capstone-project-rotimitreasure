// USE CASES for the waitlist (S11, S12). No HTTP in this file.
//
// The rules live in the repository, because they must be ATOMIC:
//   - joining is only allowed when the tier is sold out (NOT_SOLD_OUT otherwise);
//   - the line is first come, first served (ORDER BY id);
//   - when a seat frees up it is offered to the first person, and the offer HOLDS
//     the seat (it counts as sold) for `offerSeconds`;
//   - an offer nobody answers expires and the seat passes to the next person.

const { DomainError } = require("../errors");
const { requireObject } = require("./eventService");
const { createClock } = require("../lib/clock");

function entryView(entry, now) {
  return {
    id: entry.id,
    eventId: entry.eventId,
    eventTitle: entry.eventTitle,
    city: entry.city,
    venue: entry.venue,
    startsAt: entry.startsAt,
    tierId: entry.tierId,
    tierName: entry.tierName,
    priceKobo: entry.priceKobo,
    status: entry.status,
    position: entry.position,
    offerExpiresAt: entry.offerExpiresAt,
    secondsLeft: entry.status === "OFFERED" && entry.offerExpiresAt
      ? Math.max(0, Math.ceil((new Date(entry.offerExpiresAt).getTime() - now.getTime()) / 1000))
      : null,
    bookingReference: entry.bookingReference,
  };
}

function createWaitlistService({ repository, bookingService, clock = createClock(), holdSeconds = 600, generateReference }) {
  const reference = generateReference ?? (() => `BK-${require("node:crypto").randomBytes(5).toString("hex").toUpperCase()}`);

  function parseId(raw) {
    if (!/^\d{1,12}$/.test(String(raw))) throw new DomainError("WAITLIST_ENTRY_NOT_FOUND");
    return Number(raw);
  }

  return {
    async join(userId, input) {
      const { tierId } = requireObject(input);
      if (typeof tierId !== "string" || tierId === "") throw new DomainError("VALIDATION");
      await repository.expireStaleOffers(clock.now());
      const entry = await repository.joinWaitlist({ tierId, userId });
      return entryView(entry, clock.now());
    },

    async listMine(userId) {
      await repository.expireStaleOffers(clock.now());
      const entries = await repository.listWaitlistByUser(userId);
      return entries.map((entry) => entryView(entry, clock.now()));
    },

    async leave(userId, rawId) {
      const entry = await repository.leaveWaitlist(parseId(rawId), userId);
      return entryView(entry, clock.now());
    },

    // S12: say yes to an offer. It turns into an unpaid booking with a fresh hold.
    async accept(userId, rawId) {
      const { booking } = await repository.acceptWaitlistOffer({
        entryId: parseId(rawId), userId, reference: reference(), holdSeconds,
      });
      return bookingService.getBooking(userId, booking.reference);
    },
  };
}

module.exports = { createWaitlistService };
