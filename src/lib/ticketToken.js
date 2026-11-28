// The signed code inside a ticket's QR code.
//
//   v1.<booking reference>.<issued-at seconds>.<signature>
//
// The signature is HMAC-SHA256 over the first three parts, made with
// TICKET_SECRET. SIGNING is not ENCRYPTING: anybody can read the reference in
// the code, but nobody without the secret can make or change one. So the code
// holds NO personal data (no name, no email), only the reference and a time.
// This secret is different from the one that signs login tokens.

const { createHmac, timingSafeEqual } = require("node:crypto");
const { DomainError } = require("../errors");

const VERSION = "v1";
const REFERENCE = /^[A-Za-z0-9-]{3,40}$/;

function sign(text, secret) {
  return createHmac("sha256", secret).update(text).digest("base64url");
}

function requireSecret(secret) {
  if (typeof secret !== "string" || secret.length < 16) {
    throw new Error("the ticket secret must be a string of at least 16 characters");
  }
}

function signTicket({ reference, issuedAt }, secret) {
  requireSecret(secret);
  if (!REFERENCE.test(String(reference))) throw new Error("bad booking reference");
  if (!Number.isInteger(issuedAt) || issuedAt < 0) throw new Error("bad issued-at time");
  const body = `${VERSION}.${reference}.${issuedAt}`;
  return `${body}.${sign(body, secret)}`;
}

// -> { reference, issuedAt }, or INVALID_TICKET for anything edited or made up.
function verifyTicket(code, secret) {
  requireSecret(secret);
  const invalid = () => new DomainError("INVALID_TICKET");
  if (typeof code !== "string" || code.length > 200) throw invalid();
  const parts = code.trim().split(".");
  if (parts.length !== 4 || parts[0] !== VERSION) throw invalid();
  const [, reference, issued, signature] = parts;
  if (!REFERENCE.test(reference) || !/^\d{1,12}$/.test(issued)) throw invalid();

  const expected = Buffer.from(sign(`${VERSION}.${reference}.${issued}`, secret));
  const given = Buffer.from(signature);
  // Constant-time comparison; lengths are compared first because timingSafeEqual needs equal lengths.
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) throw invalid();
  return { reference, issuedAt: Number(issued) };
}

module.exports = { signTicket, verifyTicket };
