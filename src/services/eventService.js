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
