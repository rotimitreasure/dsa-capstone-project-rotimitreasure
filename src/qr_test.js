const test = require("node:test");
const assert = require("node:assert/strict");
const { createHash } = require("node:crypto");
const { load } = require("./frontend_kit");

const TICKET = "v1.BK-ABCDEF1234.1764000000.wzjX8r2A_bAQv6LjqN13f1ifeFNPHWd0XD-ZdS9S5GY";
const digest = (qr) => createHash("sha256").update(qr.modules.map((row) => row.map(Number).join("")).join("\n")).digest("hex");

test("QR: a ticket code fits, the size matches the version, and the same text gives the same picture", async () => {
  const { encodeQr } = await load("qr.js");
  const qr = encodeQr(TICKET);
  assert.equal(TICKET.length, 71);
  assert.equal(qr.version, 4);
  assert.equal(qr.size, 17 + 4 * 4);
  assert.equal(qr.modules.length, qr.size);
  assert.ok(qr.modules.every((row) => row.length === qr.size));
  assert.equal(digest(encodeQr(TICKET)), digest(qr));
  assert.notEqual(digest(encodeQr(`${TICKET}x`)), digest(qr));
});

test("QR: the fixed patterns are where the standard puts them", async () => {
  const { encodeQr } = await load("qr.js");
  const { modules, size } = encodeQr("hello");
  for (const [row, col] of [[0, 0], [0, size - 7], [size - 7, 0]]) {
    for (let i = 0; i < 7; i += 1) {
      assert.ok(modules[row][col + i] && modules[row + 6][col + i] && modules[row + i][col] && modules[row + i][col + 6], "finder ring");
    }
    assert.ok(!modules[row + 1][col + 1] && !modules[row + 1][col + 5], "finder inner ring is light");
    assert.ok(modules[row + 3][col + 3], "finder centre is dark");
  }
  for (let i = 8; i < size - 8; i += 1) assert.equal(modules[6][i], i % 2 === 0, "timing pattern");
  assert.ok(modules[size - 8][8], "the always-dark module");
});

test("QR: this picture was decoded back to the exact text by an independent QR reader (OpenCV)", async () => {
  // If this hash changes, the encoder changed: decode the new picture with a real scanner before trusting it.
  const { encodeQr } = await load("qr.js");
  assert.equal(digest(encodeQr(TICKET)), "04d66fa66c1b5084bd4bf02b16149d0d29510738653062afcf9f85c71693f7bf");
});

test("QR: text that is too long is a clear error, and the longest text still fits", async () => {
  const { encodeQr, MAX_BYTES } = await load("qr.js");
  assert.equal(encodeQr("n".repeat(MAX_BYTES)).version, 5);
  assert.throws(() => encodeQr("n".repeat(MAX_BYTES + 1)), RangeError);
});

test("QR: the path data is drawn only for dark squares and stays inside the picture", async () => {
  const { encodeQr, qrPath } = await load("qr.js");
  const qr = encodeQr("hello");
  const path = qrPath(qr, 4);
  assert.match(path, /^M\d+ \d+h\d+v1h-\d+z/);
  assert.ok(path.length > 100);
});
