// Safety headers for every response.
//
// Pages: the Content-Security-Policy lets the browser run ONLY our own scripts
// and styles (no inline scripts, nothing from other sites), and never show our
// pages inside another site. The login token lives in the browser, so this is
// what protects it. Fonts and images come from our own server too.

const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' data:",
  "font-src 'self'",
  "media-src 'none'",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join("; ");

// On EVERY response (pages, files and the API).
const BASE_HEADERS = Object.freeze({
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  "Cross-Origin-Opener-Policy": "same-origin",
  "Permissions-Policy": "camera=(self), microphone=(), geolocation=(), payment=()",
});

// Only on HTML pages.
const PAGE_HEADERS = Object.freeze({
  ...BASE_HEADERS,
  "Content-Security-Policy": CONTENT_SECURITY_POLICY,
  "X-Frame-Options": "DENY",
});

// HSTS only makes sense over HTTPS (Render gives you HTTPS).
const HSTS = Object.freeze({ "Strict-Transport-Security": "max-age=15552000; includeSubDomains" });

module.exports = { CONTENT_SECURITY_POLICY, BASE_HEADERS, PAGE_HEADERS, HSTS };
