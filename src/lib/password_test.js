const test = require("node:test");
const assert = require("node:assert/strict");
const { hashPassword, verifyPassword } = require("./password");

test("a password is stored as a scrypt hash, never as the password", async () => {
  const hash = await hashPassword("correct horse battery");
  assert.match(hash, /^scrypt\$16384\$8\$1\$[A-Za-z0-9+/=]+\$[A-Za-z0-9+/=]+$/);
  assert.ok(!hash.includes("correct horse"));
});

test("the right password verifies, a wrong one does not", async () => {
  const hash = await hashPassword("correct horse battery");
  assert.equal(await verifyPassword("correct horse battery", hash), true);
  for (const wrong of ["correct horse batter", "Correct horse battery", "", " correct horse battery", "x".repeat(500)]) {
    assert.equal(await verifyPassword(wrong, hash), false, JSON.stringify(wrong.slice(0, 20)));
  }
});

test("the same password gets a different hash every time (random salt)", async () => {
  const [a, b] = await Promise.all([hashPassword("same password"), hashPassword("same password")]);
  assert.notEqual(a, b);
  assert.equal(await verifyPassword("same password", a), true);
  assert.equal(await verifyPassword("same password", b), true);
});

test("unicode passwords work, and look-alike forms of the same text match", async () => {
  const hash = await hashPassword("pässwörd-密码-🔑");
  assert.equal(await verifyPassword("pässwörd-密码-🔑", hash), true);
  assert.equal(await verifyPassword("passwörd-密码-🔑", hash), false);
  const composed = await hashPassword("caf\u00e9 au lait 123"); // é as one character
  assert.equal(await verifyPassword("cafe\u0301 au lait 123", composed), true); // e + accent
});

test("a broken stored value gives false, never an error", async () => {
  for (const bad of ["", "nonsense", "scrypt$16384$8$1$abc", "bcrypt$16384$8$1$YQ==$YQ==", "scrypt$3$8$1$YQ==$YQ==",
    "scrypt$16384$8$1$$", "scrypt$99999999999$8$1$YQ==$YQ==", null, undefined, 42]) {
    assert.equal(await verifyPassword("anything", bad), false, String(bad));
  }
  assert.equal(await verifyPassword(undefined, await hashPassword("x1234567")), false);
});

test("hashPassword refuses anything that is not text", async () => {
  for (const bad of [undefined, null, 12345678, {}]) await assert.rejects(() => hashPassword(bad), TypeError);
});
