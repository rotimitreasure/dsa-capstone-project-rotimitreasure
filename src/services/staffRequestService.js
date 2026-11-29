// USE CASES for "staff ask to work an event" (Build 11). No HTTP in this file.
//
//   - A staff member asks to work a published event that has not started.
//   - The event's ORGANIZER (and nobody else) approves or declines.
//   - Approving gives the same access as being added by email: the person may scan for that event.
//   - A declined person may ask again. The organizer stays in charge, so the security rule of
//     Build 9 is unchanged: staff can only ever scan for events an organizer let them work.

const { DomainError } = require("../errors");
const { requireObject } = require("./eventService");

// What the staff member sees about their own request.
function myView(request) {
  return {
    id: request.id, eventId: request.eventId, eventTitle: request.eventTitle, city: request.city,
    venue: request.venue, startsAt: request.startsAt, status: request.status,
    createdAt: request.createdAt, decidedAt: request.decidedAt,
  };
}

// What the organizer sees: who is asking (an email, no id).
function organizerView(request) {
  return { id: request.id, eventId: request.eventId, email: request.email, status: request.status, createdAt: request.createdAt };
}

function createStaffRequestService({ repository }) {
  const parseId = (raw) => {
    if (!/^\d{1,12}$/.test(String(raw))) throw new DomainError("REQUEST_NOT_FOUND");
    return Number(raw);
  };

  async function ownEvent(organizerId, eventId) {
    const event = await repository.getEvent(eventId);
    if (!event) throw new DomainError("NOT_FOUND");
    if (event.organizerId !== organizerId) throw new DomainError("FORBIDDEN");
    return event;
  }

  return {
    async request(staffUserId, input) {
      const { eventId } = requireObject(input);
      if (typeof eventId !== "string" || eventId === "") throw new DomainError("VALIDATION");
      return myView(await repository.createStaffRequest({ eventId, userId: staffUserId }));
    },

    async listMine(staffUserId) {
      return (await repository.listStaffRequestsByUser(staffUserId)).map(myView);
    },

    async withdraw(staffUserId, rawId) {
      await repository.withdrawStaffRequest({ requestId: parseId(rawId), userId: staffUserId });
    },

    // The requests waiting for THIS organizer's answer on THIS event.
    async listForEvent(organizerId, eventId) {
      await ownEvent(organizerId, eventId);
      return (await repository.listPendingStaffRequests(eventId)).map(organizerView);
    },

    async decide(organizerId, eventId, rawId, decision) {
      await ownEvent(organizerId, eventId);
      return organizerView(await repository.decideStaffRequest({ eventId, requestId: parseId(rawId), decision }));
    },
  };
}

module.exports = { createStaffRequestService };
