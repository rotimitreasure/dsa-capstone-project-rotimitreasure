// WHO is asking (authentication) and WHAT may they do (authorization).
//
//   authenticate(headers)   -> { id, role }, or UNAUTHENTICATED (401)
//   requireRole(user, ...)  -> the user, or FORBIDDEN (403)
//
// The token is signed, so its role cannot be edited. The role is checked HERE,
// on the server, for every request: hiding a button in the page protects nothing.

const { DomainError } = require("../errors");
const { verifyToken } = require("../lib/token");

const KNOWN_ROLES = ["attendee", "organizer", "staff"];

function createGuards({ secret, now }) {
  function bearerToken(headers) {
    const header = headers.authorization;
    if (typeof header !== "string") return null;
    const match = /^Bearer\s+(\S+)$/i.exec(header.trim());
    return match ? match[1] : null;
  }

  function authenticate(headers) {
    const token = bearerToken(headers);
    if (!token) throw new DomainError("UNAUTHENTICATED"); // missing
    const claims = verifyToken(token, secret, { now }); // edited, expired, wrong secret: UNAUTHENTICATED
    if (!KNOWN_ROLES.includes(claims.role)) throw new DomainError("UNAUTHENTICATED");
    return { id: claims.sub, role: claims.role };
  }

  // For pages anyone may read. A bad or old token just means "not logged in" there.
  function optionalUser(headers) {
    try {
      return authenticate(headers);
    } catch {
      return null;
    }
  }

  function requireRole(user, ...roles) {
    if (!roles.includes(user.role)) throw new DomainError("FORBIDDEN");
    return user;
  }

  return { authenticate, optionalUser, requireRole };
}

module.exports = { createGuards };
