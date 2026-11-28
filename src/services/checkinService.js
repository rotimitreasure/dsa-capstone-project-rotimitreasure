// USE CASES for the door (S14, S15). No HTTP in this file.
//
// Staff scan a ticket's QR code. In order:
//   1. the code is checked with the ticket secret: edited or made up -> INVALID_TICKET
//   2. the staff member must be assigned to THIS event -> FORBIDDEN
//   3. the ticket must be for THIS event -> WRONG_EVENT
//   4. a cancelled or refunded booking -> TICKET_CANCELLED
//   5. ONE atomic UPDATE admits the person. A second scan (or a second staff
//      member scanning at the same moment) -> DUPLICATE_SCAN, with the time
//      of the first scan.

const { DomainError } = require("../errors");
const { verifyTicket } = require("../lib/ticketToken");
const { requireObject } = require("./eventService");
const { createClock } = require("../lib/clock");

function createCheckinService({ repository, ticketSecret, clock = createClock() }) {
  if (!ticketSecret) throw new Error("the check-in service needs the ticket secret");

  async function describe(reference, eventId) {
    const found = await repository.findBookingByReference(reference);
    const tier = found.event.ticketTiers.get(found.booking.tierId);
    return {
      reference,
      eventId,
      eventTitle: found.event.name,
      tierName: tier ? tier.name : null,
      quantity: found.booking.quantity,
      checkedInAt: found.booking.checkedInAt,
    };
  }

  return {
    async scan(staffUser, input) {
      const { code, eventId } = requireObject(input);
      if (typeof code !== "string" || typeof eventId !== "string" || eventId === "") throw new DomainError("VALIDATION");

      const { reference } = verifyTicket(code, ticketSecret);

      if (!(await repository.isStaffAssigned(eventId, staffUser.id))) throw new DomainError("FORBIDDEN");

      const found = await repository.findBookingByReference(reference);
      if (!found) throw new DomainError("INVALID_TICKET");
      if (found.event.id !== eventId) throw new DomainError("WRONG_EVENT");

      const { status } = found.booking;
      if (status === "CANCELLED" || status === "REFUNDED") throw new DomainError("TICKET_CANCELLED");
      if (status === "PENDING") throw new DomainError("INVALID_TICKET"); // a code is only made once paid

      const admitted = await repository.checkInBooking(reference, clock.now());
      if (!admitted) {
        // Somebody else got there first (or the booking was cancelled a moment ago).
        const latest = await repository.findBookingByReference(reference);
        if (latest.booking.status === "CHECKED_IN") {
          throw new DomainError("DUPLICATE_SCAN", { checkedInAt: latest.booking.checkedInAt });
        }
        throw new DomainError("TICKET_CANCELLED");
      }
      return { checkin: await describe(reference, eventId) };
    },
  };
}

module.exports = { createCheckinService };
