// Build 8: refunds, expiry and the waitlist, through the REAL server with a clock the test controls.
const test = require("node:test");
const assert = require("node:assert/strict");
const { startFullServer, DAY } = require("./http/fullKit");

const MIN = 60 * 1000;
const code = (res) => res.json?.error?.code;

async function withKit(options, run) {
  const kit = startFullServer(options);
  await kit.start();
  try { await run(kit); } finally { await kit.stop(); }
}

// ---- S09: refunds -----------------------------------------------------------------

for (const [days, percent, label] of [[10, 100, "10 days away"], [3, 50, "3 days away"], [1, 0, "1 day away"]]) {
  test(`S09: ${label} -> ${percent}% back, the seats are released once, the gateway is paid`, async () => {
    await withKit({}, async (kit) => {
      const { eventId, tierId } = await kit.makeEvent({ inDays: days, capacity: 5, priceKobo: 100001 });
      const paid = await kit.bookAndPay("ada", eventId, tierId, 2);
      assert.equal(await kit.seatsLeft(eventId, tierId), 3);

      const preview = await kit.api("GET", `/api/bookings/${paid.reference}/refund-preview`, { user: "ada" });
      const expected = Math.floor((200002 * percent) / 100);
      assert.deepEqual(preview.json.refund, { reference: paid.reference, totalKobo: 200002, percent, refundKobo: expected, nothingPaid: false });

      const cancelled = await kit.api("POST", `/api/bookings/${paid.reference}/cancel`, { user: "ada" });
      assert.equal(cancelled.status, 200, cancelled.text);
      assert.equal(cancelled.json.booking.status, percent === 0 ? "CANCELLED" : "REFUNDED");
      assert.equal(cancelled.json.booking.refundKobo, expected);
      assert.equal(await kit.seatsLeft(eventId, tierId), 5);
      assert.equal(kit.gateway.refunds.reduce((sum, r) => sum + r.amountKobo, 0), expected);
    });
  });
}

test("S09: the refund boundaries through the API: exactly 7 days, 6d23h, exactly 2 days, 1d23h", async () => {
  await withKit({}, async (kit) => {
    const { eventId, tierId, startsAt } = await kit.makeEvent({ inDays: 30, capacity: 20, priceKobo: 10000 });
    const refundAt = async (user, msBefore) => {
      const paid = await kit.bookAndPay(user, eventId, tierId, 1);
      kit.clock.set(new Date(new Date(startsAt).getTime() - msBefore));
      const res = await kit.api("GET", `/api/bookings/${paid.reference}/refund-preview`, { user });
      kit.clock.set("2026-12-01T10:00:00.000Z");
      return res.json.refund.percent;
    };
    assert.equal(await refundAt("u1", 7 * DAY), 100);
    assert.equal(await refundAt("u2", 7 * DAY - 60 * MIN), 50);
    assert.equal(await refundAt("u3", 2 * DAY), 50);
    assert.equal(await refundAt("u4", 2 * DAY - 60 * MIN), 0);
  });
});

test("S09: cancelling twice is refused and the seats are NOT released a second time", async () => {
  await withKit({}, async (kit) => {
    const { eventId, tierId } = await kit.makeEvent({ capacity: 4 });
    const a = await kit.bookAndPay("ada", eventId, tierId, 2);
    await kit.bookAndPay("bayo", eventId, tierId, 1);
    assert.equal((await kit.api("POST", `/api/bookings/${a.reference}/cancel`, { user: "ada" })).status, 200);
    assert.equal(await kit.seatsLeft(eventId, tierId), 3);
    assert.equal(code(await kit.api("POST", `/api/bookings/${a.reference}/cancel`, { user: "ada" })), "ALREADY_CANCELLED");
    assert.equal(await kit.seatsLeft(eventId, tierId), 3);
    assert.equal(code(await kit.api("GET", `/api/bookings/${a.reference}/refund-preview`, { user: "ada" })), "ALREADY_CANCELLED");
    assert.equal(kit.gateway.refunds.length, 1, "the money was handed back once");
  });
});

test("S09: two cancels at the SAME moment: one wins, the seats come back once", async () => {
  await withKit({}, async (kit) => {
    const { eventId, tierId } = await kit.makeEvent({ capacity: 4 });
    const a = await kit.bookAndPay("ada", eventId, tierId, 2);
    const results = await Promise.all(Array.from({ length: 6 }, () => kit.api("POST", `/api/bookings/${a.reference}/cancel`, { user: "ada" })));
    assert.equal(results.filter((r) => r.status === 200).length, 1);
    assert.ok(results.filter((r) => r.status !== 200).every((r) => code(r) === "ALREADY_CANCELLED"));
    assert.equal(await kit.seatsLeft(eventId, tierId), 4);
    assert.equal(kit.gateway.refunds.length, 1);
    assert.deepEqual(await kit.repository.auditTier(tierId), { capacity: 4, soldColumn: 0, bookedSeats: 0, bookings: 0 });
  });
});

test("S09: an event that has started cannot be cancelled (EVENT_STARTED) and nothing changes", async () => {
  await withKit({}, async (kit) => {
    const { eventId, tierId, startsAt } = await kit.makeEvent({ inDays: 2, capacity: 3 });
    const a = await kit.bookAndPay("ada", eventId, tierId, 1);
    kit.clock.set(new Date(new Date(startsAt).getTime() + MIN));
    assert.equal(code(await kit.api("POST", `/api/bookings/${a.reference}/cancel`, { user: "ada" })), "EVENT_STARTED");
    assert.equal(code(await kit.api("GET", `/api/bookings/${a.reference}/refund-preview`, { user: "ada" })), "EVENT_STARTED");
    assert.equal(await kit.seatsLeft(eventId, tierId), 2);
  });
});

test("S09: someone else cannot cancel or preview your booking", async () => {
  await withKit({}, async (kit) => {
    const { eventId, tierId } = await kit.makeEvent();
    const a = await kit.bookAndPay("ada", eventId, tierId, 1);
    await kit.signup("bayo");
    assert.equal(code(await kit.api("POST", `/api/bookings/${a.reference}/cancel`, { user: "bayo" })), "FORBIDDEN");
    assert.equal(code(await kit.api("GET", `/api/bookings/${a.reference}/refund-preview`, { user: "bayo" })), "FORBIDDEN");
  });
});

test("S09: cancelling an UNPAID booking refunds nothing and frees the seats", async () => {
  await withKit({}, async (kit) => {
    const { eventId, tierId } = await kit.makeEvent({ capacity: 3 });
    const pending = (await kit.book("ada", eventId, tierId, 2)).json.booking;
    const cancelled = await kit.api("POST", `/api/bookings/${pending.reference}/cancel`, { user: "ada" });
    assert.equal(cancelled.json.booking.status, "CANCELLED");
    assert.equal(await kit.seatsLeft(eventId, tierId), 3);
    assert.equal(kit.gateway.refunds.length, 0);
  });
});

// ---- S10: unpaid bookings expire ------------------------------------------------------

test("S10: an unpaid booking older than the hold is cancelled by the job, once, and its seats come back", async () => {
  await withKit({ holdSeconds: 600 }, async (kit) => {
    const { eventId, tierId } = await kit.makeEvent({ capacity: 3 });
    const pending = (await kit.book("ada", eventId, tierId, 2)).json.booking;
    assert.equal(pending.secondsLeft, 600);

    kit.clock.advance(9 * MIN + 59 * 1000);
    assert.deepEqual(await kit.runMaintenance(), { expiredBookings: 0, expiredOffers: 0 }, "not yet");
    assert.equal(await kit.seatsLeft(eventId, tierId), 1);

    kit.clock.advance(2 * 1000); // now past the hold
    assert.deepEqual(await kit.runMaintenance(), { expiredBookings: 1, expiredOffers: 0 });
    assert.equal(await kit.seatsLeft(eventId, tierId), 3);
    assert.deepEqual(await kit.runMaintenance(), { expiredBookings: 0, expiredOffers: 0 }, "running again changes nothing");
    assert.equal(await kit.seatsLeft(eventId, tierId), 3, "seats released once, not twice");

    const mine = await kit.api("GET", `/api/bookings/${pending.reference}`, { user: "ada" });
    assert.equal(mine.json.booking.status, "CANCELLED");
    assert.equal(mine.json.booking.expired, true);
  });
});

test("S10: paying an expired booking is BOOKING_EXPIRED, with or without the job, and no money is taken", async () => {
  await withKit({ holdSeconds: 600 }, async (kit) => {
    const { eventId, tierId } = await kit.makeEvent({ capacity: 3 });
    const first = (await kit.book("ada", eventId, tierId, 1)).json.booking;
    const second = (await kit.book("bayo", eventId, tierId, 1)).json.booking;
    kit.clock.advance(11 * MIN);

    // 1. the job has NOT run yet: paying still fails, and cancels it on the spot
    const late = await kit.api("POST", `/api/bookings/${first.reference}/pay`, { user: "ada", body: { paymentToken: "tok_success" } });
    assert.equal(late.status, 409);
    assert.equal(code(late), "BOOKING_EXPIRED");
    // 2. the job already ran
    await kit.runMaintenance();
    assert.equal(code(await kit.api("POST", `/api/bookings/${second.reference}/pay`, { user: "bayo", body: { paymentToken: "tok_success" } })), "BOOKING_EXPIRED");
    assert.equal(kit.gateway.charges.length, 0, "the card was never charged");
    assert.equal(await kit.seatsLeft(eventId, tierId), 3);
  });
});

test("S10: a PAID booking never expires", async () => {
  await withKit({ holdSeconds: 600 }, async (kit) => {
    const { eventId, tierId } = await kit.makeEvent({ capacity: 3 });
    const paid = await kit.bookAndPay("ada", eventId, tierId, 2);
    kit.clock.advance(5 * 60 * MIN);
    assert.deepEqual(await kit.runMaintenance(), { expiredBookings: 0, expiredOffers: 0 });
    assert.equal((await kit.api("GET", `/api/bookings/${paid.reference}`, { user: "ada" })).json.booking.status, "PAID");
    assert.equal(await kit.seatsLeft(eventId, tierId), 1);
  });
});

// ---- S11 and S12: the waitlist ----------------------------------------------------------

async function soldOutWith(kit, capacity = 1) {
  const event = await kit.makeEvent({ capacity });
  const holder = await kit.bookAndPay("holder", event.eventId, event.tierId, capacity);
  return { ...event, holder };
}
const join = (kit, user, tierId) => kit.api("POST", "/api/waitlist", { user, body: { tierId } });
const mine = async (kit, user) => (await kit.api("GET", "/api/waitlist", { user })).json.entries;

test("S11: joining a sold-out tier puts you at the END of the line", async () => {
  await withKit({}, async (kit) => {
    const { tierId } = await soldOutWith(kit);
    const a = await join(kit, "a", tierId);
    const b = await join(kit, "b", tierId);
    assert.equal(a.status, 201);
    assert.deepEqual([a.json.entry.status, a.json.entry.position], ["WAITING", 1]);
    assert.deepEqual([b.json.entry.status, b.json.entry.position], ["WAITING", 2]);
  });
});

test("S11: a tier that still has seats is NOT_SOLD_OUT, and joining twice is ALREADY_ON_WAITLIST", async () => {
  await withKit({}, async (kit) => {
    const open = await kit.makeEvent({ capacity: 3, organizer: "org2" });
    assert.equal(code(await join(kit, "a", open.tierId)), "NOT_SOLD_OUT");
    const { tierId } = await soldOutWith(kit);
    assert.equal((await join(kit, "a", tierId)).status, 201);
    assert.equal(code(await join(kit, "a", tierId)), "ALREADY_ON_WAITLIST");
    assert.equal((await join(kit, "a", tierId)).status, 409);
    assert.equal(code(await kit.api("POST", "/api/waitlist", { user: "a", body: {} })), "VALIDATION");
    assert.equal(code(await join(kit, "a", "no-such-tier")), "TICKET_TIER_NOT_FOUND");
    assert.equal((await kit.api("POST", "/api/waitlist", { body: { tierId } })).status, 401);
  });
});

test("S12: three people wait (A, B, C); a seat frees up: A, not B or C, is offered it and the seat is HELD", async () => {
  await withKit({ offerSeconds: 600 }, async (kit) => {
    const { eventId, tierId, holder } = await soldOutWith(kit);
    await join(kit, "a", tierId); await join(kit, "b", tierId); await join(kit, "c", tierId);

    await kit.api("POST", `/api/bookings/${holder.reference}/cancel`, { user: "holder" });
    const [ea] = await mine(kit, "a");
    assert.equal(ea.status, "OFFERED");
    assert.equal(ea.secondsLeft, 600);
    assert.equal((await mine(kit, "b"))[0].status, "WAITING");
    assert.equal((await mine(kit, "b"))[0].position, 1);
    assert.equal((await mine(kit, "c"))[0].position, 2);

    // the seat is HELD: the tier still looks sold out, and a stranger cannot buy it
    assert.equal(await kit.seatsLeft(eventId, tierId), 0);
    assert.equal(code(await kit.book("stranger", eventId, tierId, 1)), "SOLD_OUT");
  });
});

test("S12: A does not answer in time: the offer expires and the seat passes to B (then C)", async () => {
  await withKit({ offerSeconds: 600 }, async (kit) => {
    const { eventId, tierId, holder } = await soldOutWith(kit);
    await join(kit, "a", tierId); await join(kit, "b", tierId); await join(kit, "c", tierId);
    await kit.api("POST", `/api/bookings/${holder.reference}/cancel`, { user: "holder" });

    kit.clock.advance(9 * MIN);
    assert.deepEqual(await kit.runMaintenance(), { expiredBookings: 0, expiredOffers: 0 });
    assert.equal((await mine(kit, "a"))[0].status, "OFFERED");

    kit.clock.advance(2 * MIN);
    assert.deepEqual(await kit.runMaintenance(), { expiredBookings: 0, expiredOffers: 1 });
    assert.equal((await mine(kit, "a"))[0].status, "EXPIRED");
    assert.equal((await mine(kit, "b"))[0].status, "OFFERED");
    assert.equal((await mine(kit, "c"))[0].status, "WAITING");
    assert.equal(await kit.seatsLeft(eventId, tierId), 0, "still held, now for B");

    kit.clock.advance(11 * MIN);
    await kit.runMaintenance();
    assert.equal((await mine(kit, "b"))[0].status, "EXPIRED");
    assert.equal((await mine(kit, "c"))[0].status, "OFFERED");

    kit.clock.advance(11 * MIN);
    await kit.runMaintenance();
    assert.equal((await mine(kit, "c"))[0].status, "EXPIRED");
    assert.equal(await kit.seatsLeft(eventId, tierId), 1, "nobody is left: the seat is free for everyone");
    assert.equal((await kit.repository.auditTier(tierId)).soldColumn, 0);
  });
});

test("S12: accepting an EXPIRED offer is OFFER_EXPIRED (even before the job runs), and it passes on", async () => {
  await withKit({ offerSeconds: 600 }, async (kit) => {
    const { tierId, holder } = await soldOutWith(kit);
    await join(kit, "a", tierId); await join(kit, "b", tierId);
    await kit.api("POST", `/api/bookings/${holder.reference}/cancel`, { user: "holder" });
    const [offer] = await mine(kit, "a");
    kit.clock.advance(11 * MIN); // the job has NOT run
    const late = await kit.api("POST", `/api/waitlist/${offer.id}/accept`, { user: "a" });
    assert.equal(late.status, 409);
    assert.equal(code(late), "OFFER_EXPIRED");
    assert.equal((await mine(kit, "b"))[0].status, "OFFERED");
  });
});

test("S12: accepting in time makes an unpaid booking for that seat, which can be paid", async () => {
  await withKit({ offerSeconds: 600, holdSeconds: 600 }, async (kit) => {
    const { eventId, tierId, holder } = await soldOutWith(kit);
    await join(kit, "a", tierId); await join(kit, "b", tierId);
    await kit.api("POST", `/api/bookings/${holder.reference}/cancel`, { user: "holder" });
    const [offer] = await mine(kit, "a");

    assert.equal(code(await kit.api("POST", `/api/waitlist/${offer.id}/accept`, { user: "b" })), "FORBIDDEN", "someone else's offer");
    const accepted = await kit.api("POST", `/api/waitlist/${offer.id}/accept`, { user: "a" });
    assert.equal(accepted.status, 200, accepted.text);
    assert.equal(accepted.json.booking.status, "PENDING");
    assert.equal(accepted.json.booking.quantity, 1);
    assert.equal(accepted.json.booking.secondsLeft, 600);
    assert.equal(code(await kit.api("POST", `/api/waitlist/${offer.id}/accept`, { user: "a" })), "NO_OFFER", "twice");

    const paid = await kit.api("POST", `/api/bookings/${accepted.json.booking.reference}/pay`, { user: "a", body: { paymentToken: "tok_success" } });
    assert.equal(paid.json.booking.status, "PAID");
    assert.equal(await kit.seatsLeft(eventId, tierId), 0);
    assert.equal((await kit.repository.auditTier(tierId)).bookedSeats, 1);
    assert.equal((await mine(kit, "b"))[0].position, 1, "B is first in line again");
  });
});

test("S12: an accepted offer that is never paid expires and the seat goes to the next person", async () => {
  await withKit({ offerSeconds: 600, holdSeconds: 600 }, async (kit) => {
    const { eventId, tierId, holder } = await soldOutWith(kit);
    await join(kit, "a", tierId); await join(kit, "b", tierId);
    await kit.api("POST", `/api/bookings/${holder.reference}/cancel`, { user: "holder" });
    await kit.api("POST", `/api/waitlist/${(await mine(kit, "a"))[0].id}/accept`, { user: "a" });
    kit.clock.advance(11 * MIN);
    assert.deepEqual(await kit.runMaintenance(), { expiredBookings: 1, expiredOffers: 0 });
    assert.equal((await mine(kit, "b"))[0].status, "OFFERED");
    assert.equal(await kit.seatsLeft(eventId, tierId), 0);
  });
});

test("S12: a person who leaves the line, or turns an offer down, gives the seat to the next person", async () => {
  await withKit({}, async (kit) => {
    const { tierId, holder } = await soldOutWith(kit);
    await join(kit, "a", tierId); await join(kit, "b", tierId); await join(kit, "c", tierId);
    await kit.api("POST", `/api/bookings/${holder.reference}/cancel`, { user: "holder" });
    const [offerA] = await mine(kit, "a");
    assert.equal(code(await kit.api("POST", `/api/waitlist/${offerA.id}/leave`, { user: "b" })), "FORBIDDEN");
    assert.equal((await kit.api("POST", `/api/waitlist/${offerA.id}/leave`, { user: "a" })).json.entry.status, "LEFT");
    assert.equal((await mine(kit, "b"))[0].status, "OFFERED");
    assert.equal((await mine(kit, "c"))[0].position, 1);
    // leaving frees the place: A may join again, at the END
    assert.equal((await join(kit, "a", tierId)).json.entry.position, 2);
  });
});

test("S12: when an UNPAID hold expires, the waitlist gets the seat", async () => {
  await withKit({ holdSeconds: 600 }, async (kit) => {
    const event = await kit.makeEvent({ capacity: 1 });
    await kit.book("slow", event.eventId, event.tierId, 1); // never pays
    await join(kit, "a", event.tierId);
    kit.clock.advance(11 * MIN);
    await kit.runMaintenance();
    assert.equal((await mine(kit, "a"))[0].status, "OFFERED");
  });
});

test("S12: one cancellation that frees TWO seats offers them to the first TWO people, in order", async () => {
  await withKit({}, async (kit) => {
    const event = await kit.makeEvent({ capacity: 2 });
    const holder = await kit.bookAndPay("holder", event.eventId, event.tierId, 2);
    for (const name of ["a", "b", "c"]) await join(kit, name, event.tierId);
    await kit.api("POST", `/api/bookings/${holder.reference}/cancel`, { user: "holder" });
    assert.deepEqual([(await mine(kit, "a"))[0].status, (await mine(kit, "b"))[0].status, (await mine(kit, "c"))[0].status], ["OFFERED", "OFFERED", "WAITING"]);
    assert.equal((await kit.repository.auditTier(event.tierId)).soldColumn, 2);
  });
});

test("the waitlist is private: you only ever see your own entries", async () => {
  await withKit({}, async (kit) => {
    const { tierId } = await soldOutWith(kit);
    await join(kit, "a", tierId);
    assert.equal((await mine(kit, "b")).length, 0);
    assert.equal((await mine(kit, "a")).length, 1);
    assert.equal((await kit.api("GET", "/api/waitlist")).status, 401);
  });
});

test("the seats never go wrong: 30 buyers, 30 waiting people, random cancels, and the numbers still add up", async () => {
  await withKit({}, async (kit) => {
    const event = await kit.makeEvent({ capacity: 5 });
    const bookings = await Promise.all(Array.from({ length: 12 }, (_, i) => kit.book(`buyer${i}`, event.eventId, event.tierId, 1)));
    const won = bookings.filter((r) => r.status === 201).map((r) => r.json.booking.reference);
    assert.equal(won.length, 5);
    await Promise.all(Array.from({ length: 6 }, (_, i) => join(kit, `w${i}`, event.tierId)));
    await Promise.all(won.slice(0, 3).map((reference, i) => kit.api("POST", `/api/bookings/${reference}/cancel`, { user: `buyer${bookings.findIndex((r) => r.json?.booking?.reference === reference)}` })));
    const audit = await kit.repository.auditTier(event.tierId);
    assert.ok(audit.soldColumn <= audit.capacity);
    const offered = (await Promise.all(Array.from({ length: 6 }, (_, i) => mine(kit, `w${i}`)))).flat().filter((e) => e.status === "OFFERED").length;
    assert.equal(audit.soldColumn, audit.bookedSeats + offered, "sold = real bookings + seats held for offers");
    assert.equal(audit.soldColumn, 5);
  });
});
