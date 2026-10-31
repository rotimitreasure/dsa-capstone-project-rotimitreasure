// Fake events for Build 6. Same shape as the real API (see docs/api-examples.md).
// Prices are whole kobo: 500000 = ₦5,000. A tier is sold out when sold === capacity.
// Build 7 deletes this file's job: the real server will supply the data.

export function createMockData() {
  return {
    events: [
      {
        id: "evt-lagos-tech", title: "Lagos Tech Meetup", city: "Lagos", venue: "Yaba Hub",
        startsAt: "2026-12-05T17:00:00.000Z", status: "PUBLISHED", organizerId: "organizer-1",
        tiers: [
          { id: "tier-lagos-early", name: "Early bird", priceKobo: 200000, capacity: 50, sold: 50 },
          { id: "tier-lagos-general", name: "General", priceKobo: 500000, capacity: 100, sold: 62 },
          { id: "tier-lagos-vip", name: "VIP", priceKobo: 1500000, capacity: 20, sold: 17 },
        ],
      },
      {
        id: "evt-abuja-jazz", title: "Abuja Jazz Night", city: "Abuja", venue: "Jabi Lake Deck",
        startsAt: "2026-12-12T19:00:00.000Z", status: "PUBLISHED", organizerId: "organizer-1",
        tiers: [
          { id: "tier-abuja-general", name: "General", priceKobo: 800000, capacity: 150, sold: 40 },
          { id: "tier-abuja-front", name: "Front row", priceKobo: 1200000, capacity: 10, sold: 10 },
        ],
      },
      {
        id: "evt-ph-food", title: "Port Harcourt Food Fair", city: "Port Harcourt", venue: "Pleasure Park",
        startsAt: "2026-12-19T10:00:00.000Z", status: "PUBLISHED", organizerId: "organizer-2",
        tiers: [{ id: "tier-ph-entry", name: "Entry", priceKobo: 200000, capacity: 300, sold: 120 }],
      },
      {
        id: "evt-lagos-comedy", title: "Lagos Comedy Night", city: "Lagos", venue: "Terra Kulture",
        startsAt: "2026-12-08T18:00:00.000Z", status: "PUBLISHED", organizerId: "organizer-2",
        tiers: [{ id: "tier-comedy-standard", name: "Standard", priceKobo: 350000, capacity: 80, sold: 80 }],
      },
      {
        id: "evt-kano-craft", title: "Kano Craft Market", city: "Kano", venue: "Kofar Mata",
        startsAt: "2027-01-09T08:00:00.000Z", status: "PUBLISHED", organizerId: "organizer-3",
        tiers: [
          { id: "tier-kano-day", name: "Day pass", priceKobo: 50000, capacity: 500, sold: 10 },
          { id: "tier-kano-workshop", name: "Workshop", priceKobo: 750000, capacity: 25, sold: 24 },
        ],
      },
      {
        id: "evt-ibadan-books", title: "Ibadan Book Fair", city: "Ibadan", venue: "Cultural Centre",
        startsAt: "2027-01-16T09:00:00.000Z", status: "PUBLISHED", organizerId: "organizer-3",
        tiers: [{ id: "tier-ibadan-entry", name: "Entry", priceKobo: 100000, capacity: 80, sold: 5 }],
      },
    ],
  };
}
