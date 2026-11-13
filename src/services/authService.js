// USE CASES for accounts: sign up, log in, who am I.
// No HTTP in this file. The repository is handed in, not imported.
//
// Rules:
//   - a password is never stored, logged or returned, only its scrypt hash;
//   - a wrong password and an unknown email give the SAME error, so nobody
//     can use the login form to find out which emails have accounts;
//   - an unknown email still costs the same time as a wrong password, so the
//     time it takes cannot give the answer away either.

const { randomUUID } = require("node:crypto");
const { DomainError } = require("../errors");
const { hashPassword, verifyPassword } = require("../lib/password");
const { signToken } = require("../lib/token");
const { requireObject } = require("./eventService");

const ROLES = ["attendee", "organizer", "staff"];
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MIN_PASSWORD = 8;
const MAX_PASSWORD = 128; // very long passwords would let one request keep the server busy

function userView(user) {
  return { id: user.id, email: user.email, role: user.role }; // never the hash
}

function createAuthService({ repository, secret, now, ttlSeconds = 7200 }) {
  let dummyHash = null; // used to spend the same time when the email is unknown

  const tokenFor = (user) => signToken({ sub: user.id, role: user.role }, secret, { now, ttlSeconds });
  const session = (user) => ({ user: userView(user), token: tokenFor(user) });

  return {
    // New accounts: the role is attendee unless the person asks for organizer or staff.
    async signup(input) {
      const { email, password, role = "attendee" } = requireObject(input);
      if (typeof email !== "string" || typeof password !== "string" || typeof role !== "string") {
        throw new DomainError("VALIDATION");
      }
      const cleanEmail = email.trim().toLowerCase();
      if (cleanEmail.length > 254 || !EMAIL.test(cleanEmail)) throw new DomainError("VALIDATION");
      if (password.length < MIN_PASSWORD || password.length > MAX_PASSWORD) throw new DomainError("VALIDATION");
      if (!ROLES.includes(role)) throw new DomainError("VALIDATION");

      if (await repository.findUserByEmail(cleanEmail)) throw new DomainError("EMAIL_TAKEN");
      const user = { id: randomUUID(), email: cleanEmail, passwordHash: await hashPassword(password), role };
      await repository.createUser(user); // still EMAIL_TAKEN if someone else won the race
      return session(user);
    },

    async login(input) {
      const { email, password } = requireObject(input);
      if (typeof email !== "string" || typeof password !== "string") throw new DomainError("VALIDATION");
      const user = await repository.findUserByEmail(email.trim().toLowerCase());

      let correct = false;
      if (user?.passwordHash) {
        correct = await verifyPassword(password, user.passwordHash);
      } else {
        dummyHash ??= hashPassword("a password nobody has");
        await verifyPassword(password, await dummyHash); // same work, answer thrown away
      }
      if (!correct) throw new DomainError("INVALID_CREDENTIALS"); // the same for both cases
      return session(user);
    },

    async getUser(userId) {
      const user = await repository.findUserById(userId);
      if (!user) throw new DomainError("UNAUTHENTICATED"); // the account is gone: the token is no use
      return { user: userView(user) };
    },
  };
}

module.exports = { createAuthService, ROLES };
