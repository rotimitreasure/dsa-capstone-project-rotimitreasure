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

// The kinds of picture we accept, and the first bytes each one must start with.
const MAX_IMAGE_BYTES = 600 * 1024;
const IMAGE_TYPES = {
  "image/jpeg": { matches: (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  "image/png": { matches: (b) => b.length > 8 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) },
  "image/webp": { matches: (b) => b.length > 12 && b.subarray(0, 4).toString("latin1") === "RIFF" && b.subarray(8, 12).toString("latin1") === "WEBP" },
};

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

    // Build 10: the organizer chooses (or replaces) the picture of THEIR event.
    // The browser sends the picture already resized, as { contentType, data (base64) }.
    async setImage(userId, eventId, input) {
      const event = await loadOwnedEvent(userId, eventId);
      const { contentType, data } = requireObject(input);
      const kind = IMAGE_TYPES[contentType];
      if (!kind || typeof data !== "string" || !/^[A-Za-z0-9+/]+={0,2}$/.test(data)) throw new DomainError("IMAGE_INVALID");
      const bytes = Buffer.from(data, "base64");
      if (bytes.length === 0) throw new DomainError("IMAGE_INVALID");
      if (bytes.length > MAX_IMAGE_BYTES) throw new DomainError("IMAGE_TOO_LARGE");
      // A file that CLAIMS to be a PNG must start like a PNG. Never trust the label alone.
      if (!kind.matches(bytes)) throw new DomainError("IMAGE_INVALID");
      await repository.setEventImage({ eventId: event.id, contentType, data: bytes });
      return eventView(await repository.getEvent(event.id));
    },

    async removeImage(userId, eventId) {
      const event = await loadOwnedEvent(userId, eventId);
      await repository.removeEventImage(event.id);
      return eventView(await repository.getEvent(event.id));
    },

    // The picture itself. Anyone may see it (it is shown on the public event page).
    async getImage(eventId) {
      const image = await repository.getEventImage(eventId);
      if (!image) throw new DomainError("NOT_FOUND");
      return image;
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
