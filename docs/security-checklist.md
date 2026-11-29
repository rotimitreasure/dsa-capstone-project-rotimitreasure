# Security checklist

What we protect, and how. Each line names the file or test that proves it.

| What we protect | How | Where |
|---|---|---|
| **Passwords** | Never stored as text: hashed with a salt (scrypt). Login errors never say which of email or password was wrong. | `src/lib/password.js`, `src/services/authService.js` |
| **Login tokens** | Signed with `TOKEN_SECRET`, they expire, and a changed token is refused. | `src/lib/token.js` |
| **Tickets (QR codes)** | The code is `v1.<reference>.<time>.<signature>`, signed with HMAC-SHA256 using `TICKET_SECRET`. Nobody can edit or invent one. The signature is checked in constant time. | `src/lib/ticketToken.js`, `src/lib/ticketToken_test.js` |
| **Personal data in the QR code** | None. Only the booking reference and an issued-at time. | `ticketToken_test.js` ("holds no personal data") |
| **Secrets** | Only in environment variables, never in Git (`.env` is in `.gitignore`; `.env.example` has no real values). In production the server **refuses to start** without both secrets, and they must differ. | `src/config.js`, `.env.example` |
| **Who may do what** | Every route checks the role on the server. Hiding a button is only for looks. Organizers see only their own events and bookings; attendees only their own bookings; staff scan only for events they are assigned to. | `src/http/guards.js`, `build9_test.js` |
| **Who becomes door staff** | Only an event's organizer can approve a staff request or add staff. A request can be answered once, only by that event's organizer, and a staff member cannot approve themselves. Staff can ask only for published events that have not started, one request per person per event. | `src/services/staffRequestService.js`, `src/staffRequest_test.js` |
| **Double entry** | Check-in is ONE atomic `UPDATE ... WHERE status = 'PAID'`. Two scans at once: exactly one is admitted. | `src/repositories/sqlite.js` `checkInBooking`, `build9_test.js` |
| **Overselling and double refunds** | Every seat change is an atomic database step (compare-and-set on the booking status). Seats are released once. | `sqlite.js`, `build8_test.js` |
| **Scripts injected into pages (XSS)** | The pages only ever use `textContent`, never `innerHTML`. A test fails if `innerHTML` appears. The Content-Security-Policy allows only our own scripts: no inline scripts, nothing from other sites. | `src/http/securityHeaders.js`, `src/frontend_files_test.js` |
| **Clickjacking** | `X-Frame-Options: DENY` and `frame-ancestors 'none'`. | `securityHeaders.js` |
| **Content sniffing, referrer leaks** | `X-Content-Type-Options: nosniff` and `Referrer-Policy: no-referrer` on every response, API included. | `securityHeaders.js`, `build9_test.js` |
| **HTTPS** | HSTS is sent when the server runs behind Render (`TRUST_PROXY=true`). | `securityHeaders.js` |
| **Password guessing and code guessing** | Rate limits per address: login and sign-up 10 a minute, check-in 120 a minute. Over the limit: `429` with `Retry-After`. | `src/lib/rateLimit.js`, `build9_test.js` |
| **Leaking internals in errors** | Errors send a fixed code and message. Only whitelisted facts (`checkedInAt`, `retryAfterSeconds`) are ever added. Unexpected errors show a generic message and are only logged. | `src/http/app.js` |
| **Payments** | Simulated. The browser turns the card into a token; the server never sees a card number. | `public/js/pages/checkout.js` |

## Known limits (honest list)

- The rate limiter lives in one server's memory. With several servers it would need a shared store.
- A refund is recorded in our database first, then paid out. A real payment provider needs a retry queue for the rare case that the payout fails.
- Anyone can sign up as staff (it is a course project), but a staff account can do nothing at a door until an organizer approves it for an event. A real site would also verify who staff are.
