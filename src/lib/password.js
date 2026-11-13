// Safe password storage with scrypt (built into Node, nothing to install).
//
// We NEVER store a password. We store a "hash": the result of a slow,
// one-way calculation. Two rules make it safe:
//   1. A random SALT for every password, so two people with the same password
//      get different hashes, and attackers cannot reuse one table of guesses.
//   2. The comparison takes the same time whether the guess is nearly right or
//      completely wrong (timingSafeEqual), so timing reveals nothing.
//
// A stored hash looks like:  scrypt$16384$8$1$<salt>$<hash>
// It carries its own settings, so we can make it stronger later and old
// hashes still work.

const { scrypt, randomBytes, timingSafeEqual } = require("node:crypto");
const { promisify } = require("node:util");

const scryptAsync = promisify(scrypt); // async: hashing must not freeze the server
const N = 16384; // how much work (and memory) one guess costs
const R = 8;
const P = 1;
const KEY_LENGTH = 64;
const SALT_LENGTH = 16;
const MAX_MEMORY = 64 * 1024 * 1024;

const derive = (password, salt, n, r, p, keyLength) =>
  scryptAsync(String(password).normalize("NFKC"), salt, keyLength, { N: n, r, p, maxmem: MAX_MEMORY });

async function hashPassword(password) {
  if (typeof password !== "string") throw new TypeError("a password must be text");
  const salt = randomBytes(SALT_LENGTH);
  const key = await derive(password, salt, N, R, P, KEY_LENGTH);
  return ["scrypt", N, R, P, salt.toString("base64"), key.toString("base64")].join("$");
}

// true or false. A badly formed stored value is just "false", never an error.
async function verifyPassword(password, stored) {
  if (typeof password !== "string" || typeof stored !== "string") return false;
  const parts = stored.split("$");
  if (parts.length !== 6 || parts[0] !== "scrypt") return false;
  const [n, r, p] = parts.slice(1, 4).map(Number);
  const okNumbers = [n, r, p].every(Number.isInteger) && n >= 2 && n <= 1 << 20 && (n & (n - 1)) === 0 && r >= 1 && r <= 32 && p >= 1 && p <= 16;
  if (!okNumbers) return false;
  const salt = Buffer.from(parts[4], "base64");
  const expected = Buffer.from(parts[5], "base64");
  if (salt.length === 0 || expected.length === 0) return false;
  let actual;
  try {
    actual = await derive(password, salt, n, r, p, expected.length);
  } catch {
    return false;
  }
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

module.exports = { hashPassword, verifyPassword };
