// Build 11: staff ask to work an event, and the event's organizer approves or declines.
const test = require("node:test");
const assert = require("node:assert/strict");
const { startFullServer } = require("./http/fullKit");

const code = (res) => res.json?.error?.code;
const DAY = 24 * 60 * 60 * 1000;

async function withKit(run) {
  const kit = startFullServer();
  await kit.start();
  try { await run(kit); } finally { await kit.stop(); }
}
const ask = (kit, user, eventId) => kit.api("POST", "/api/staff/requests", { user, body: { eventId } });
async function staff(kit, name) { await kit.signup(name, "staff"); return name; }

test("a staff member asks to work a published event: PENDING, and the organizer sees it", async () => {
  await withKit(async (kit) => {
    const { eventId } = await kit.makeEvent();
    await staff(kit, "sam");
    const res = await ask(kit, "sam", eventId);
    assert.equal(res.status, 201, res.text);
    assert.equal(res.json.request.status, "PENDING");
    assert.equal(res.json.request.eventId, eventId);

    const mine = await kit.api("GET", "/api/staff/requests", { user: "sam" });
    assert.equal(mine.json.requests.length, 1);
    const seen = await kit.api("GET", `/api/events/${eventId}/staff-requests`, { user: "org" });
    assert.deepEqual(seen.json.requests.map((r) => [r.email, r.status]), [["sam@test.local", "PENDING"]]);
    assert.equal(seen.json.requests[0].userId, undefined, "the organizer sees an email, not an internal id");
  });
});

test("until the organizer approves, the staff member still cannot scan for that event", async () => {
  await withKit(async (kit) => {
    const { eventId } = await kit.makeEvent();
    const ticket = await kit.bookAndPay("ada", eventId, (await kit.api("GET", `/api/events/${eventId}`)).json.event.tiers[0].id, 1);
    await staff(kit, "sam");
    await ask(kit, "sam", eventId);
    assert.equal((await kit.api("GET", "/api/staff/events", { user: "sam" })).json.events.length, 0);
    const scan = await kit.api("POST", "/api/checkin", { user: "sam", body: { code: ticket.ticketCode, eventId } });
    assert.equal(code(scan), "FORBIDDEN");
  });
});

test("approving gives access: the event shows up for the staff member and a scan works", async () => {
  await withKit(async (kit) => {
    const { eventId, tierId } = await kit.makeEvent();
    const ticket = await kit.bookAndPay("ada", eventId, tierId, 1);
    await staff(kit, "sam");
    const requestId = (await ask(kit, "sam", eventId)).json.request.id;

    const approved = await kit.api("POST", `/api/events/${eventId}/staff-requests/${requestId}/approve`, { user: "org" });
    assert.equal(approved.status, 200, approved.text);
    assert.equal(approved.json.request.status, "APPROVED");
    assert.equal((await kit.api("GET", "/api/staff/events", { user: "sam" })).json.events[0].id, eventId);
    assert.equal((await kit.api("POST", "/api/checkin", { user: "sam", body: { code: ticket.ticketCode, eventId } })).status, 200);
    assert.equal((await kit.api("GET", `/api/events/${eventId}/staff-requests`, { user: "org" })).json.requests.length, 0, "no longer waiting");
    assert.equal((await kit.api("GET", "/api/staff/requests", { user: "sam" })).json.requests[0].status, "APPROVED");
  });
});

test("declining keeps them out, and they may ask again (the same request, no pile-up)", async () => {
  await withKit(async (kit) => {
    const { eventId, tierId } = await kit.makeEvent();
    const ticket = await kit.bookAndPay("ada", eventId, tierId, 1);
    await staff(kit, "sam");
    const first = (await ask(kit, "sam", eventId)).json.request;
    const declined = await kit.api("POST", `/api/events/${eventId}/staff-requests/${first.id}/decline`, { user: "org" });
    assert.equal(declined.json.request.status, "DECLINED");
    assert.equal((await kit.api("GET", "/api/staff/requests", { user: "sam" })).json.requests[0].status, "DECLINED");
    assert.equal(code(await kit.api("POST", "/api/checkin", { user: "sam", body: { code: ticket.ticketCode, eventId } })), "FORBIDDEN");

    const again = await ask(kit, "sam", eventId);
    assert.equal(again.status, 201, again.text);
    assert.equal(again.json.request.status, "PENDING");
    assert.equal(again.json.request.id, first.id, "the same row is reused");
    assert.equal(kit.repository.db.prepare("SELECT COUNT(*) AS n FROM staff_requests").get().n, 1);
    // asking again while waiting is refused
    assert.equal(code(await ask(kit, "sam", eventId)), "REQUEST_PENDING");
  });
});

test("a request can only be answered once", async () => {
  await withKit(async (kit) => {
    const { eventId } = await kit.makeEvent();
    await staff(kit, "sam");
    const id = (await ask(kit, "sam", eventId)).json.request.id;
    await kit.api("POST", `/api/events/${eventId}/staff-requests/${id}/decline`, { user: "org" });
    for (const verb of ["approve", "decline"]) {
      assert.equal(code(await kit.api("POST", `/api/events/${eventId}/staff-requests/${id}/${verb}`, { user: "org" })), "INVALID_STATE");
    }
    assert.equal((await kit.api("GET", "/api/staff/events", { user: "sam" })).json.events.length, 0, "a second 'approve' did not sneak in");
  });
});

test("only the event's own organizer may answer (or even list) the requests", async () => {
  await withKit(async (kit) => {
    const { eventId } = await kit.makeEvent();
    await staff(kit, "sam");
    const id = (await ask(kit, "sam", eventId)).json.request.id;
    await kit.signup("org-other", "organizer");
    await kit.signup("ada");
    for (const user of ["org-other", "ada", "sam"]) {
      assert.equal(code(await kit.api("POST", `/api/events/${eventId}/staff-requests/${id}/approve`, { user })), "FORBIDDEN", user);
      assert.equal(code(await kit.api("GET", `/api/events/${eventId}/staff-requests`, { user })), "FORBIDDEN", user);
    }
    assert.equal((await kit.api("POST", `/api/events/${eventId}/staff-requests/${id}/approve`, {})).status, 401);
    assert.equal((await kit.api("GET", "/api/staff/events", { user: "sam" })).json.events.length, 0, "nothing changed");
  });
});

test("a request id from ANOTHER event cannot be answered through this event", async () => {
  await withKit(async (kit) => {
    const one = await kit.makeEvent();
    const two = await kit.makeEvent({ organizer: "org2" });
    await staff(kit, "sam");
    const id = (await ask(kit, "sam", two.eventId)).json.request.id;
    // org owns event one, but the request belongs to event two
    assert.equal(code(await kit.api("POST", `/api/events/${one.eventId}/staff-requests/${id}/approve`, { user: "org" })), "REQUEST_NOT_FOUND");
    assert.equal(code(await kit.api("POST", `/api/events/${one.eventId}/staff-requests/999/approve`, { user: "org" })), "REQUEST_NOT_FOUND");
    assert.equal(code(await kit.api("POST", `/api/events/${one.eventId}/staff-requests/abc/approve`, { user: "org" })), "REQUEST_NOT_FOUND");
  });
});

test("only STAFF accounts can ask; attendees and organizers get FORBIDDEN, strangers 401", async () => {
  await withKit(async (kit) => {
    const { eventId } = await kit.makeEvent();
    await kit.signup("ada");
    for (const user of ["ada", "org"]) assert.equal(code(await ask(kit, user, eventId)), "FORBIDDEN", user);
    assert.equal((await kit.api("POST", "/api/staff/requests", { body: { eventId } })).status, 401);
    assert.equal((await kit.api("GET", "/api/staff/requests", { user: "ada" })).status, 403);
  });
});

test("you can only ask for a published event that has not started, with a real id", async () => {
  await withKit(async (kit) => {
    await staff(kit, "sam");
    await kit.signup("org", "organizer");
    const draft = await kit.api("POST", "/api/events", { user: "org", body: { title: "Draft", city: "Lagos", venue: "V", startsAt: new Date(kit.clock.now().getTime() + 9 * DAY).toISOString() } });
    assert.equal(code(await ask(kit, "sam", draft.json.event.id)), "NOT_FOUND", "a draft does not exist for others");
    assert.equal(code(await ask(kit, "sam", "no-such-event")), "NOT_FOUND");
    for (const body of [{}, { eventId: 5 }, { eventId: "" }]) {
      assert.equal(code(await kit.api("POST", "/api/staff/requests", { user: "sam", body })), "VALIDATION", JSON.stringify(body));
    }
    const soon = await kit.makeEvent({ organizer: "org3", inDays: 2 });
    kit.clock.advance(3 * DAY);
    assert.equal(code(await ask(kit, "sam", soon.eventId)), "EVENT_STARTED");
  });
});

test("someone already assigned cannot ask; adding by email answers a waiting request", async () => {
  await withKit(async (kit) => {
    const { eventId } = await kit.makeEvent();
    await staff(kit, "sam"); await staff(kit, "kim");
    await kit.api("POST", `/api/events/${eventId}/staff`, { user: "org", body: { email: "sam@test.local" } });
    assert.equal(code(await ask(kit, "sam", eventId)), "ALREADY_ASSIGNED");

    await ask(kit, "kim", eventId);
    await kit.api("POST", `/api/events/${eventId}/staff`, { user: "org", body: { email: "kim@test.local" } });
    assert.equal((await kit.api("GET", "/api/staff/requests", { user: "kim" })).json.requests[0].status, "APPROVED");
    assert.equal((await kit.api("GET", `/api/events/${eventId}/staff-requests`, { user: "org" })).json.requests.length, 0);
  });
});

test("a staff member can withdraw a waiting request, but not someone else's or an answered one", async () => {
  await withKit(async (kit) => {
    const { eventId } = await kit.makeEvent();
    await staff(kit, "sam"); await staff(kit, "kim");
    const id = (await ask(kit, "sam", eventId)).json.request.id;
    assert.equal(code(await kit.api("POST", `/api/staff/requests/${id}/withdraw`, { user: "kim" })), "REQUEST_NOT_FOUND");
    assert.equal((await kit.api("POST", `/api/staff/requests/${id}/withdraw`, { user: "sam" })).status, 200);
    assert.equal((await kit.api("GET", "/api/staff/requests", { user: "sam" })).json.requests.length, 0);
    // after withdrawing, asking again works as a fresh request
    const again = (await ask(kit, "sam", eventId)).json.request;
    await kit.api("POST", `/api/events/${eventId}/staff-requests/${again.id}/approve`, { user: "org" });
    assert.equal(code(await kit.api("POST", `/api/staff/requests/${again.id}/withdraw`, { user: "sam" })), "INVALID_STATE");
  });
});

test("two staff members ask for the same event and the organizer answers each on its own", async () => {
  await withKit(async (kit) => {
    const { eventId } = await kit.makeEvent();
    await staff(kit, "sam"); await staff(kit, "kim");
    const a = (await ask(kit, "sam", eventId)).json.request.id;
    const b = (await ask(kit, "kim", eventId)).json.request.id;
    assert.equal((await kit.api("GET", `/api/events/${eventId}/staff-requests`, { user: "org" })).json.requests.length, 2);
    await kit.api("POST", `/api/events/${eventId}/staff-requests/${a}/approve`, { user: "org" });
    await kit.api("POST", `/api/events/${eventId}/staff-requests/${b}/decline`, { user: "org" });
    assert.equal((await kit.api("GET", "/api/staff/events", { user: "sam" })).json.events.length, 1);
    assert.equal((await kit.api("GET", "/api/staff/events", { user: "kim" })).json.events.length, 0);
  });
});
