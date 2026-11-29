# Gatepass: Event Ticketing and Booking (capstone)

Organizers publish events. Attendees buy tickets. Staff check people in with QR codes.
A website (HTML, CSS, JavaScript), a JavaScript API, and a SQLite database. Payments are simulated: no real money moves. **No outside packages**: only what Node 22.13 or newer gives us.

## The three hard problems, and where they are solved

| Problem | The rule | Where | Proved by |
|---|---|---|---|
| **Overselling** | One ticket left, fifty people press Buy: exactly one gets it. Seats are taken in one atomic database step. | `src/repositories/sqlite.js` `createBooking` | `src/oversell_test.js` and `npm run oversell` |
| **Refunds** | 7+ days before: 100% back. 2+ days: 50%. Less: 0%. Started: refused. Seats are released **exactly once**. | `src/refundPolicy.js`, `bookingService.cancelBooking` | `src/refundPolicy_test.js`, `src/build8_test.js` |
| **Waitlists** | Sold out and a seat frees up: the person who waited longest gets an offer that **holds the seat** for 10 minutes, then it passes to the next person. | `sqlite.js` (`#offerFreeSeats`), `src/jobs/maintenance.js` | `src/build8_test.js` |

Also: staff can ask to work an event and its organizer approves or declines, organizers can upload their own event pictures, unpaid bookings expire after 10 minutes and release their seats (a timer job), every paid ticket gets a **signed QR code**, staff scan at the door (a forged, repeated or cancelled code is rejected, and two simultaneous scans admit exactly one), plus security headers and rate limiting.

## Run it

Needs **Node 22.13 or newer** (`node --version`).

```bash
npm install            # nothing to download, but it makes the lock file happy
npm test               # all tests must pass
npm start              # http://localhost:3000
```

For a nice demo with accounts and events, in a second terminal while the server runs:

```bash
npm run seed:demo      # password for all demo accounts: Demo12345!
```

| Email | Role |
|---|---|
| organizer@demo.com | organizer |
| attendee@demo.com | attendee (has a paid ticket with QR) |
| friend@demo.com | attendee (try the waitlist) |
| staff@demo.com | staff (works every demo event) |
| staff2@demo.com | staff (not assigned: asked to work "Abuja Tech Summit", approve it as the organizer) |

(`npm run seed` is the original sample-data script and fills the database directly. On Render, `AUTO_SEED=true` does the same as `seed:demo` by itself whenever the database is empty.)

Environment variables are listed in `.env.example`. In production (`NODE_ENV=production`) `TOKEN_SECRET` and `TICKET_SECRET` are required.

## Try the whole story in the browser

1. Log in as **organizer@demo.com** > Organizer: see events, bookings, add door staff.
2. Log in as **attendee@demo.com** > My tickets: the QR code, and "Cancel and get a refund" shows the refund before you confirm.
3. Log in as **friend@demo.com**, open "Sold Out: Burna Boy Listening Party", join the waitlist. Then, as attendee, cancel that booking: the friend gets an offer under My tickets.
4. Log in as **staff@demo.com** > Door check-in: paste the attendee's ticket code (or scan with the camera). A second scan says "Already used".
5. Log in as **staff2@demo.com**: under "Find events to work" ask for another event. Then, as the organizer, open that event under Organizer > Staff requests and approve or decline it.

## Project map

```
src/ (rules)           refundPolicy.js, booking.js, bookingStateMachine.js, event.js, waitlist.js
src/services/            one use case each: booking, waitlist, check-in, events, auth
src/repositories/        sqlite.js (the real database), memory.js (small reference)
src/http/                routes, security headers, the app
src/lib/                 clock, ticket tokens, rate limiter, passwords, mock payments
src/jobs/maintenance.js  expires unpaid bookings and unanswered waitlist offers
public/                  the website: HTML, css/styles.css, js/ (ES modules), fonts/
scripts/                 seed, seed-demo, demo, oversell-demo, benchmark
docs/                    build instructions, API examples, security checklist, deploy guide
```

Rules of the layers: routes call services, services call rules and the data layer, and nothing calls upwards (see `docs/architecture.md`).

## Put it online

See `docs/deploy-render.md`. (Vercel cannot run this project: it needs a server that keeps running.)

## Font and artwork

Organizers can upload a picture for each event (it is shrunk on their phone first). Events without one get artwork drawn by `public/js/art.js` from the event's id. The font is **DM Sans** (SIL Open Font License, in `public/fonts`). QR codes are drawn by our own encoder, `public/js/qr.js`, and checked against an independent QR reader.
