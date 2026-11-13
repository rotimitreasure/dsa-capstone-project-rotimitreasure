const test = require("node:test");
const assert = require("node:assert/strict");
const { createMemoryRepository } = require("../repositories/memory");
const { createSqliteRepository } = require("../repositories/sqlite");
const { openDatabase } = require("../db/connection");
const { createAuthService } = require("./authService");
const { verifyToken } = require("../lib/token");

const SECRET = "auth-service-test-secret-0123456789abcdefghij";
const REPOSITORIES = [
  ["memory", () => createMemoryRepository()],
  ["sqlite", () => createSqliteRepository(openDatabase(":memory:"))],
];
const GOOD = { email: "ada@example.com", password: "a-good-password" };
const code = (promise) => promise.then(() => null, (error) => error.code);

for (const [name, make] of REPOSITORIES) {
  const setup = (options = {}) => {
    const repository = make();
    return { repository, auth: createAuthService({ repository, secret: SECRET, ...options }) };
  };

  test(`[${name}] signup makes an ATTENDEE, returns a signed token, and never returns the hash`, async () => {
    const { auth } = setup();
    const result = await auth.signup(GOOD);
    assert.deepEqual(Object.keys(result).sort(), ["token", "user"]);
    assert.deepEqual(Object.keys(result.user).sort(), ["email", "id", "role"]);
    assert.equal(result.user.role, "attendee");
    const claims = verifyToken(result.token, SECRET);
    assert.equal(claims.sub, result.user.id);
    assert.equal(claims.role, "attendee");
  });

  test(`[${name}] the password is stored only as a salted hash`, async () => {
    const { auth, repository } = setup();
    await auth.signup(GOOD);
    const stored = await repository.findUserByEmail("ada@example.com");
    assert.match(stored.passwordHash, /^scrypt\$/);
    assert.ok(!stored.passwordHash.includes(GOOD.password));
    await auth.signup({ email: "bayo@example.com", password: GOOD.password });
    const other = await repository.findUserByEmail("bayo@example.com");
    assert.notEqual(other.passwordHash, stored.passwordHash, "same password, different salt");
  });

  test(`[${name}] emails are tidied: spaces and capital letters do not matter`, async () => {
    const { auth } = setup();
    const { user } = await auth.signup({ email: "  Ada@Example.COM ", password: GOOD.password });
    assert.equal(user.email, "ada@example.com");
    assert.equal((await auth.login({ email: "ADA@example.com", password: GOOD.password })).user.id, user.id);
    assert.equal(await code(auth.signup({ email: "ada@EXAMPLE.com", password: GOOD.password })), "EMAIL_TAKEN");
  });

  test(`[${name}] a bad email, password or role is VALIDATION and nothing is saved`, async () => {
    const { auth, repository } = setup();
    const bad = [
      { ...GOOD, email: "" }, { ...GOOD, email: "ada" }, { ...GOOD, email: "ada@" }, { ...GOOD, email: "@x.com" },
      { ...GOOD, email: "a b@x.com" }, { ...GOOD, email: "a@b" }, { ...GOOD, email: `${"a".repeat(250)}@x.com` },
      { ...GOOD, email: 5 }, { ...GOOD, email: undefined }, { ...GOOD, password: "1234567" }, { ...GOOD, password: "" },
      { ...GOOD, password: "x".repeat(129) }, { ...GOOD, password: 12345678 }, { ...GOOD, password: undefined },
      { ...GOOD, role: "admin" }, { ...GOOD, role: "ORGANIZER" }, { ...GOOD, role: 5 }, { ...GOOD, role: null },
      "text", [], null,
    ];
    for (const input of bad) assert.equal(await code(auth.signup(input)), "VALIDATION", JSON.stringify(input)?.slice(0, 60));
    assert.deepEqual(await repository.listEvents(), []);
    assert.equal(await repository.findUserByEmail("ada@example.com"), null);
  });

  test(`[${name}] a password of exactly 8 and exactly 128 characters is fine`, async () => {
    const { auth } = setup();
    assert.ok(await auth.signup({ email: "a@example.com", password: "12345678" }));
    assert.ok(await auth.signup({ email: "b@example.com", password: "x".repeat(128) }));
  });

  test(`[${name}] attendee, organizer and staff accounts can be made`, async () => {
    const { auth } = setup();
    for (const role of ["attendee", "organizer", "staff"]) {
      const { user } = await auth.signup({ email: `${role}@example.com`, password: GOOD.password, role });
      assert.equal(user.role, role);
    }
  });

  test(`[${name}] extra fields cannot choose the id or the hash (mass assignment)`, async () => {
    const { auth, repository } = setup();
    const { user } = await auth.signup({ ...GOOD, id: "hacker", passwordHash: "plain", createdAt: "x", isAdmin: true });
    assert.notEqual(user.id, "hacker");
    assert.match((await repository.findUserByEmail(GOOD.email)).passwordHash, /^scrypt\$/);
  });

  test(`[${name}] a repeated email is EMAIL_TAKEN, even when two sign-ups arrive at the same moment`, async () => {
    const { auth } = setup();
    const results = await Promise.allSettled([auth.signup(GOOD), auth.signup(GOOD), auth.signup(GOOD)]);
    assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
    assert.ok(results.filter((r) => r.status === "rejected").every((r) => r.reason.code === "EMAIL_TAKEN"));
  });

  test(`[${name}] login with the right password gives a token`, async () => {
    const { auth } = setup();
    const signedUp = await auth.signup({ ...GOOD, role: "organizer" });
    const result = await auth.login(GOOD);
    assert.equal(result.user.id, signedUp.user.id);
    assert.equal(verifyToken(result.token, SECRET).role, "organizer");
  });

  test(`[${name}] a wrong password and an unknown email give the SAME error`, async () => {
    const { auth } = setup();
    await auth.signup(GOOD);
    const wrongPassword = await auth.login({ ...GOOD, password: "not-the-password" }).catch((e) => e);
    const unknownEmail = await auth.login({ email: "nobody@example.com", password: GOOD.password }).catch((e) => e);
    assert.equal(wrongPassword.code, "INVALID_CREDENTIALS");
    assert.equal(unknownEmail.code, "INVALID_CREDENTIALS");
    assert.equal(wrongPassword.message, unknownEmail.message);
    assert.deepEqual(wrongPassword.details, unknownEmail.details);
  });

  test(`[${name}] an unknown email costs about the same time as a wrong password`, async () => {
    const { auth } = setup();
    await auth.signup(GOOD);
    await code(auth.login({ email: "warmup@example.com", password: "x" })); // the first call makes the stand-in hash
    const started = Date.now();
    await code(auth.login({ email: "nobody@example.com", password: GOOD.password }));
    assert.ok(Date.now() - started >= 10, "an unknown email must still do the slow hashing work");
  });

  test(`[${name}] login needs text for both fields`, async () => {
    const { auth } = setup();
    for (const input of [{}, { email: GOOD.email }, { password: "x" }, { email: 5, password: "x" }, "x", null]) {
      assert.equal(await code(auth.login(input)), "VALIDATION");
    }
  });

  test(`[${name}] getUser finds the account, and an unknown id is UNAUTHENTICATED`, async () => {
    const { auth } = setup();
    const { user } = await auth.signup(GOOD);
    assert.deepEqual((await auth.getUser(user.id)).user, user);
    assert.equal(await code(auth.getUser("no-such-user")), "UNAUTHENTICATED");
    assert.equal(await code(auth.getUser(undefined)), "UNAUTHENTICATED");
  });

  test(`[${name}] a token lasts as long as the time we set`, async () => {
    const clock = { seconds: 1_800_000_000 };
    const { auth } = setup({ now: () => clock.seconds, ttlSeconds: 900 });
    const { token } = await auth.signup(GOOD);
    assert.ok(verifyToken(token, SECRET, { now: () => clock.seconds + 899 }));
    assert.throws(() => verifyToken(token, SECRET, { now: () => clock.seconds + 900 }), { code: "UNAUTHENTICATED" });
  });
}
