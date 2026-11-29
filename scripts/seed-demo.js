// Fills a RUNNING server with demo accounts and events, so the site looks alive.
//
//   npm start                      (in one terminal)
//   node scripts/seed-demo.js           (in another; or:  node scripts/seed-demo.js http://localhost:3000)
//
// It talks to the server through its public API, like a browser would, so nothing is faked.
// Safe to run twice: accounts that exist are logged in instead of created again.
// Every account uses the same demo password. This is for demos only, never for a real site.

const PASSWORD = "Demo12345!";
const DAY = 24 * 60 * 60 * 1000;

async function call(base, method, path, { token, body } = {}) {
  const response = await fetch(base + path, {
    method,
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const json = await response.json().catch(() => null);
  return { status: response.status, json };
}

async function account(base, email, role) {
  const made = await call(base, "POST", "/api/auth/signup", { body: { email, password: PASSWORD, role } });
  if (made.status === 201) return made.json;
  const login = await call(base, "POST", "/api/auth/login", { body: { email, password: PASSWORD } });
  if (login.status !== 200) throw new Error(`could not sign in ${email}: ${JSON.stringify(login.json)}`);
  return login.json;
}

const EVENTS = [
  { title: "Lagos Jazz Night", city: "Lagos", venue: "Terra Kulture, Victoria Island", days: 21, hour: 19, tiers: [["Regular", 800000, 150], ["VIP table", 2500000, 30]] },
  { title: "Abuja Tech Summit 2026", city: "Abuja", venue: "Transcorp Hilton", days: 35, hour: 9, tiers: [["Student", 500000, 200], ["Professional", 1500000, 300]] },
  { title: "Afrobeats Rooftop Party", city: "Lagos", venue: "Sky Lounge, Lekki", days: 9, hour: 21, tiers: [["General", 1200000, 8]] },
  { title: "Port Harcourt Food Festival", city: "Port Harcourt", venue: "Isaac Boro Park", days: 45, hour: 12, tiers: [["Day pass", 300000, 500], ["Family pack (4)", 1000000, 100]] },
  { title: "Stand-up Comedy: Laugh Out Loud", city: "Ibadan", venue: "Cultural Centre, Mokola", days: 14, hour: 18, tiers: [["Standard", 600000, 120]] },
  { title: "Sold Out: Burna Boy Listening Party", city: "Lagos", venue: "Eko Hotel", days: 12, hour: 20, tiers: [["Front row", 5000000, 2]] },
  { title: "Kano Startup Pitch Night", city: "Kano", venue: "Bayero University Hall", days: 28, hour: 17, tiers: [["Free entry", 0, 250]] },
];

async function seedDemo(base, log = console.log) {
  const organizer = await account(base, "organizer@demo.com", "organizer");
  const staff = await account(base, "staff@demo.com", "staff");
  const attendee = await account(base, "attendee@demo.com", "attendee");
  await account(base, "friend@demo.com", "attendee");
  const helper = await account(base, "staff2@demo.com", "staff"); // NOT assigned: asks to work an event instead

  const existing = (await call(base, "GET", "/api/organizer/events", { token: organizer.token })).json.events.map((e) => e.title);
  const ids = {};
  for (const spec of EVENTS) {
    if (existing.includes(spec.title)) continue;
    const when = new Date(Date.now() + spec.days * DAY);
    when.setUTCHours(spec.hour - 1, 0, 0, 0); // Nigerian time is UTC+1
    const created = await call(base, "POST", "/api/events", { token: organizer.token, body: { title: spec.title, city: spec.city, venue: spec.venue, startsAt: when.toISOString() } });
    const id = created.json.event.id;
    ids[spec.title] = { id, tiers: [] };
    for (const [name, priceKobo, capacity] of spec.tiers) {
      const tier = await call(base, "POST", `/api/events/${id}/tiers`, { token: organizer.token, body: { name, priceKobo, capacity } });
      ids[spec.title].tiers.push(tier.json.tier.id);
    }
    await call(base, "POST", `/api/events/${id}/publish`, { token: organizer.token });
  }

  // Make the "sold out" event really sold out, and put the staff member on the door of the first event.
  const sold = ids["Sold Out: Burna Boy Listening Party"];
  if (sold) {
    const booked = await call(base, "POST", "/api/bookings", { token: attendee.token, body: { eventId: sold.id, tierId: sold.tiers[0], quantity: 2 } });
    if (booked.status === 201) await call(base, "POST", `/api/bookings/${booked.json.booking.reference}/pay`, { token: attendee.token, body: { paymentToken: "tok_success" } });
  }
  const first = ids["Lagos Jazz Night"];
  if (first) {
    const booked = await call(base, "POST", "/api/bookings", { token: attendee.token, body: { eventId: first.id, tierId: first.tiers[0], quantity: 2 } });
    if (booked.status === 201) await call(base, "POST", `/api/bookings/${booked.json.booking.reference}/pay`, { token: attendee.token, body: { paymentToken: "tok_success" } });
  }

  // staff@demo.com works the door of EVERY demo event. This runs even when the events already existed,
  // so running the seed again repairs a missing assignment. (Assigning twice changes nothing.)
  const mine = (await call(base, "GET", "/api/organizer/events", { token: organizer.token })).json.events;
  for (const event of mine) {
    await call(base, "POST", `/api/events/${event.id}/staff`, { token: organizer.token, body: { email: "staff@demo.com" } });
  }

  // staff2 asks to work "Abuja Tech Summit 2026", so the organizer has a request to approve in a demo.
  // (If it was already asked or answered, the server says so and nothing changes.)
  const abuja = mine.find((event) => event.title === "Abuja Tech Summit 2026");
  if (abuja) await call(base, "POST", "/api/staff/requests", { token: helper.token, body: { eventId: abuja.id } });

  log("Demo data is ready. Log in with password " + PASSWORD);
  log("  organizer@demo.com   (creates events, sees bookings)");
  log("  attendee@demo.com    (books tickets, has a paid ticket)");
  log("  friend@demo.com      (a second attendee: try the waitlist)");
  log("  staff@demo.com       (door check-in for all the demo events)");
  log("  staff2@demo.com      (asked to work Abuja Tech Summit: approve it as the organizer)");
}

module.exports = { seedDemo };

if (require.main === module) {
  seedDemo(process.argv[2] ?? "http://localhost:3000").catch((error) => { console.error(error.message); process.exit(1); });
}
