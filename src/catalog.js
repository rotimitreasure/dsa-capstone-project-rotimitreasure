// A simple in-memory list of events (Build 2). The services in Build 4 use a
// repository instead, but both share the same rules from eventRules.js.

const { buildEvent, buildTier, markPublished, markDraft, summarizeEvent } = require("./eventRules");
const { DomainError } = require("./errors");

class EventCatalog {
  constructor() {
    this.events = new Map(); // eventId -> Event
  }

  getEvent(eventId) {
    const event = this.events.get(eventId);
    if (!event) throw new DomainError("NOT_FOUND");
    return event;
  }

  createEvent(fields) {
    const event = buildEvent(fields);
    this.events.set(event.id, event);
    return event;
  }

  // The event must exist (NOT_FOUND), then the tier is checked (VALIDATION).
  addTier(eventId, fields) {
    const event = this.getEvent(eventId);
    const tier = buildTier(fields);
    event.addTicketTier(tier);
    return tier;
  }

  publishEvent(eventId) {
    return markPublished(this.getEvent(eventId));
  }

  unpublishEvent(eventId) {
    return markDraft(this.getEvent(eventId));
  }

  summarize(event) {
    return summarizeEvent(event);
  }

  // Drafts are hidden unless the caller asks for them (publishedOnly: false).
  listEventSummaries({ publishedOnly = true } = {}) {
    const summaries = [];
    for (const event of this.events.values()) {
      if (publishedOnly && event.status !== "PUBLISHED") continue;
      summaries.push(summarizeEvent(event));
    }
    return summaries;
  }
}

module.exports = { EventCatalog };
