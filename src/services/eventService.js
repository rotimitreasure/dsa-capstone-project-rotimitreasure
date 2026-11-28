// USE CASES for events. All the business decisions are made here and in the
// rules files; nothing in this file knows about HTTP. The repository is
// handed in (not imported), so tests and Build 5 can swap it.

const { DomainError } = require("../errors");
const { buildEvent, buildTier, markPublished, markDraft, summarizeEvent } = require("../eventRules");
const { searchEvents } = require("../eventSearch");
const { eventView, tierView } = require("./views");

// A request body must be an object. No body at all counts as {}.
function requireObject(input) {
  if (input === undefined) return {};
  if (typeof input !== "object" || input === null || Array.isArray(input)) {
    throw new DomainError("VALIDATION");
  }
  return input;
}

function createEventService({ repository }) {
  // Find the event, and check the caller is the organizer who created it.
  async function loadOwnedEvent(userId, eventId) {
    const event = await repository.getEvent(eventId);
    if (!event) throw new DomainError("NOT_FOUND");
    if (event.organizerId !== userId) throw new DomainError("FORBIDDEN");
    return event;
  }

  return {
    async createEvent(userId, input) {
      const event = buildEvent({ ...requireObject(input), organizerId: userId });
      await repository.saveEvent(event);
      return eventView(event);
    },

    async addTier(userId, eventId, input) {
      const event = await loadOwnedEvent(userId, eventId);
      const tier = buildTier(requireObject(input));
      event.addTicketTier(tier);
      await repository.saveEvent(event);
      return tierView(tier);
    },

    async publishEvent(userId, eventId) {
      const event = await loadOwnedEvent(userId, eventId);
      markPublished(event);
      await repository.saveEvent(event);
      return eventView(event);
    },

    async unpublishEvent(userId, eventId) {
      const event = await loadOwnedEvent(userId, eventId);
      markDraft(event);
      await repository.saveEvent(event);
      return eventView(event);
    },

    // S: an organizer sees the bookings for THEIR OWN events only (FORBIDDEN otherwise).
    async listEventBookings(userId, eventId) {
      const event = await loadOwnedEvent(userId, eventId);
      const bookings = await repository.listBookingsForEvent(eventId);
      const live = bookings.filter((b) => b.status === "PAID" || b.status === "CHECKED_IN");
      return {
        event: eventView(event),
        bookings,
        summary: {
          ticketsSold: live.reduce((total, b) => total + b.quantity, 0),
          revenueKobo: live.reduce((total, b) => total + b.totalKobo, 0),
          refundedKobo: bookings.reduce((total, b) => total + b.refundKobo, 0),
          checkedIn: bookings.filter((b) => b.status === "CHECKED_IN").reduce((total, b) => total + b.quantity, 0),
          waitlist: await repository.countWaitlist(eventId),
        },
      };
    },

    // The organizer chooses which staff members may scan tickets for this event.
    async assignStaff(userId, eventId, input) {
      const event = await loadOwnedEvent(userId, eventId);
      const { email } = requireObject(input);
      if (typeof email !== "string" || email.trim() === "") throw new DomainError("VALIDATION");
      const staff = await repository.findUserByEmail(email.trim().toLowerCase());
      if (!staff || staff.role !== "staff") throw new DomainError("STAFF_NOT_FOUND");
      await repository.assignStaff(event.id, staff.id);
      return { staff: await repository.listStaffForEvent(event.id) };
    },

    async listStaff(userId, eventId) {
      const event = await loadOwnedEvent(userId, eventId);
      return { staff: await repository.listStaffForEvent(event.id) };
    },

    // The events a staff member is assigned to (the door app shows only these).
    async listStaffEvents(userId) {
      const events = await repository.listEventsForStaff(userId);
      return events.map(eventView);
    },

    // The organizer's own events, drafts included, newest first.
    async listOwnEvents(userId) {
      const events = await repository.listEvents();
      return events.filter((event) => event.organizerId === userId).map(eventView).reverse();
    },

    // One event with its tiers. Drafts are only visible to their organizer;
    // for everyone else a draft simply does not exist.
    async getEvent(eventId, userId = null) {
      const event = await repository.getEvent(eventId);
      if (!event) throw new DomainError("NOT_FOUND");
      if (event.status !== "PUBLISHED" && event.organizerId !== userId) {
        throw new DomainError("NOT_FOUND");
      }
      return eventView(event);
    },

    // S05: only PUBLISHED events are ever searched.
    async searchEvents(criteria = {}, sortBy = "date") {
      const events = await repository.listEvents();
      const summaries = events.filter((event) => event.status === "PUBLISHED").map(summarizeEvent);
      return searchEvents(summaries, criteria, sortBy);
    },
  };
}

module.exports = { createEventService, requireObject };
