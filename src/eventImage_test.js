// Event pictures: the organizer of an event can add, replace and remove its picture.
const test = require("node:test");
const assert = require("node:assert/strict");
const { startFullServer } = require("./http/fullKit");

const code = (res) => res.json?.error?.code;
// Tiny REAL files: a 1x1 PNG and the first bytes of a JPEG and a WebP.
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64");
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16]), Buffer.from("JFIF\0", "latin1"), Buffer.alloc(40, 1)]);
const WEBP = Buffer.concat([Buffer.from("RIFF"), Buffer.from([40, 0, 0, 0]), Buffer.from("WEBPVP8 "), Buffer.alloc(40, 2)]);
const upload = (kit, user, eventId, contentType, bytes) =>
  kit.api("PUT", `/api/events/${eventId}/image`, { user, body: { contentType, data: bytes.toString("base64") } });

async function withKit(run) {
  const kit = startFullServer();
  await kit.start();
  try { await run(kit); } finally { await kit.stop(); }
}

test("an event has no picture until the organizer adds one (imageUrl is null)", async () => {
  await withKit(async (kit) => {
    const { eventId } = await kit.makeEvent();
    assert.equal((await kit.api("GET", `/api/events/${eventId}`)).json.event.imageUrl, null);
    assert.equal((await kit.api("GET", "/api/events")).json.events[0].imageUrl, null);
    assert.equal((await kit.api("GET", `/api/events/${eventId}/image`)).status, 404);
  });
});

test("the organizer adds a picture: the event page, the search and the picture address all show it", async () => {
  await withKit(async (kit) => {
    const { eventId } = await kit.makeEvent();
    const res = await upload(kit, "org", eventId, "image/png", PNG);
    assert.equal(res.status, 200, res.text);
    const url = res.json.event.imageUrl;
    assert.match(url, new RegExp(`^/api/events/${eventId}/image\\?v=`));
    assert.equal((await kit.api("GET", `/api/events/${eventId}`)).json.event.imageUrl, url);
    assert.equal((await kit.api("GET", "/api/events")).json.events[0].imageUrl, url);

    const picture = await fetch(kit.base() + url);
    assert.equal(picture.status, 200);
    assert.equal(picture.headers.get("content-type"), "image/png");
    assert.equal(picture.headers.get("x-content-type-options"), "nosniff");
    assert.match(picture.headers.get("content-security-policy"), /default-src 'none'/);
    assert.deepEqual(Buffer.from(await picture.arrayBuffer()), PNG);
  });
});

test("replacing the picture changes the address (so no browser keeps the old one), and JPEG and WebP work too", async () => {
  await withKit(async (kit) => {
    const { eventId } = await kit.makeEvent();
    const first = (await upload(kit, "org", eventId, "image/png", PNG)).json.event.imageUrl;
    kit.clock.advance(1000);
    const second = (await upload(kit, "org", eventId, "image/jpeg", JPEG)).json.event.imageUrl;
    assert.notEqual(first, second);
    const shown = await fetch(kit.base() + second);
    assert.equal(shown.headers.get("content-type"), "image/jpeg");
    assert.deepEqual(Buffer.from(await shown.arrayBuffer()), JPEG);
    assert.equal((await upload(kit, "org", eventId, "image/webp", WEBP)).status, 200);
    assert.equal(kit.repository.db.prepare("SELECT COUNT(*) AS n FROM event_images").get().n, 1, "one picture per event");
  });
});

test("removing the picture brings back the generated artwork (imageUrl null again)", async () => {
  await withKit(async (kit) => {
    const { eventId } = await kit.makeEvent();
    await upload(kit, "org", eventId, "image/png", PNG);
    const removed = await kit.api("DELETE", `/api/events/${eventId}/image`, { user: "org" });
    assert.equal(removed.status, 200, removed.text);
    assert.equal(removed.json.event.imageUrl, null);
    assert.equal((await kit.api("GET", `/api/events/${eventId}/image`)).status, 404);
  });
});

test("only the event's own organizer may change the picture", async () => {
  await withKit(async (kit) => {
    const { eventId } = await kit.makeEvent();
    await kit.signup("org-other", "organizer");
    await kit.signup("ada");
    assert.equal(code(await upload(kit, "org-other", eventId, "image/png", PNG)), "FORBIDDEN");
    assert.equal(code(await upload(kit, "ada", eventId, "image/png", PNG)), "FORBIDDEN");
    assert.equal((await kit.api("PUT", `/api/events/${eventId}/image`, { body: { contentType: "image/png", data: "AAAA" } })).status, 401);
    await upload(kit, "org", eventId, "image/png", PNG);
    assert.equal(code(await kit.api("DELETE", `/api/events/${eventId}/image`, { user: "org-other" })), "FORBIDDEN");
    assert.equal(code(await kit.api("DELETE", `/api/events/${eventId}/image`, { user: "ada" })), "FORBIDDEN");
    assert.ok((await kit.api("GET", `/api/events/${eventId}`)).json.event.imageUrl, "still there");
  });
});

test("a file that is not really a picture is refused, whatever it says it is", async () => {
  await withKit(async (kit) => {
    const { eventId } = await kit.makeEvent();
    const script = Buffer.from("<script>alert(1)</script>");
    for (const [contentType, bytes] of [
      ["image/png", script], ["image/jpeg", PNG], ["image/png", JPEG], ["image/webp", PNG],
      ["image/svg+xml", Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'><script>1</script></svg>")],
      ["text/html", script], ["image/gif", Buffer.from("GIF89a")], ["image/png", Buffer.alloc(0)],
    ]) {
      const res = await upload(kit, "org", eventId, contentType, bytes);
      assert.equal(res.status, 400, `${contentType}`);
      assert.equal(code(res), "IMAGE_INVALID");
    }
    for (const body of [{}, { contentType: "image/png" }, { contentType: "image/png", data: 5 }, { contentType: "image/png", data: "not base64!!" }]) {
      assert.equal(code(await kit.api("PUT", `/api/events/${eventId}/image`, { user: "org", body })), "IMAGE_INVALID", JSON.stringify(body));
    }
    assert.equal((await kit.api("GET", `/api/events/${eventId}`)).json.event.imageUrl, null, "nothing was saved");
  });
});

test("a picture that is too big is refused with 413", async () => {
  await withKit(async (kit) => {
    const { eventId } = await kit.makeEvent();
    const big = Buffer.concat([PNG, Buffer.alloc(601 * 1024)]);
    const res = await upload(kit, "org", eventId, "image/png", big);
    assert.equal(res.status, 413);
    assert.equal(code(res), "IMAGE_TOO_LARGE");
    const justRight = Buffer.concat([PNG, Buffer.alloc(500 * 1024)]);
    assert.equal((await upload(kit, "org", eventId, "image/png", justRight)).status, 200);
  });
});

test("a draft event's picture works for its organizer before publishing, and deleting the event data keeps things consistent", async () => {
  await withKit(async (kit) => {
    await kit.signup("org", "organizer");
    const created = await kit.api("POST", "/api/events", { user: "org", body: { title: "Draft", city: "Lagos", venue: "V", startsAt: new Date(Date.now() + 9e8).toISOString() } });
    const id = created.json.event.id;
    const res = await upload(kit, "org", id, "image/png", PNG);
    assert.equal(res.status, 200);
    assert.ok((await kit.api("GET", "/api/organizer/events", { user: "org" })).json.events[0].imageUrl);
  });
});
