# AI Log

## Build 1 - Domain Core

### Initial AI Prompt

I asked AI to design a first draft of the Build 1 JavaScript domain core for the event ticketing system. The requested features were events, ticket tiers, bookings, capacity enforcement, FIFO waitlist behavior, booking reference lookup, and cancellation. The implementation was required to use plain JavaScript and Node.js built-ins, with money stored as whole kobo integers.

### What AI Initially Returned

The first draft included event, ticket tier, and booking models. It used a Map for booking lookup and an array for the waitlist.

### Problems Found During Review

The initial draft had several issues:

- The waitlist was implemented with an array instead of the required linked-list queue.
- Waitlist behavior was incomplete.
- Cancellation did not connect properly to the waitlist flow.
- Ticket quantity validation was missing.
- The design did not fully demonstrate the required Build 1 flow.

### Changes Made

I reviewed the draft and implemented:

- A linked-list FIFO waitlist queue.
- Ticket quantity validation from 1 to 10.
- Capacity enforcement using available ticket capacity.
- Booking reference lookup using Map.
- Booking cancellation and ticket release.
- Waitlist joining and next-person lookup.
- Automated tests using Node's built-in test runner.
- A Build 1 demonstration script.
- A benchmark comparing Map.get() with Array.find().

### Verification

All 8 automated tests passed.

The demo successfully showed an event selling out, a booking being rejected, people joining the waitlist, a booking being cancelled, and the next person in the waitlist being identified.

The benchmark showed that Map.get() was substantially faster than Array.find() for the tested booking lookup scenario.

## Build 2 - Search, Sorting and First Tests

### Prompt 1: Build 2 prompt (docs/build-2.md)

I gave Claude the Build 2 document, the user stories and my Build 1 code, and asked it to add: a merge sort I could explain (no `Array.sort`), search, filter and sort of events, publish and unpublish, and automated tests for S02, S03, S04, S05 and S06.

### What Claude Returned

The first answer was written for a different project layout (ES modules and an `inventory.js` file). My repository uses CommonJS and an `Event` class, so that answer did not fit. After I showed my real files, Claude rebuilt Build 2 in my style: `sorting.js` (merge sort), `eventSearch.js` (filter, sort, search), `catalog.js` (create events, add tiers, publish, public list), `errors.js`, `dates.js`, and three new test files.

### Problems Found During Review

- The first answer did not match my code (ES modules instead of CommonJS), so I could not use it.
- My Build 1 `createEvent` accepted `null`, `0` and `"2026-02-31"` as valid dates, which S02 says must be rejected.
- A test for "events with no price go last" still passed after the rule was deliberately broken, because the no-price event was always at the end of the test list. The test was too weak.
- New bookings were `CONFIRMED`, but S06 says a new booking is `PENDING`.
- Some rules in the prompt were unclear, so assumptions were made: date-only values are read as UTC; publishing an already published event is `INVALID_STATE`; money uses kobo (my existing name) instead of cents; booking an unpublished event is still allowed.

### Changes Made

- Added a hand-written, stable merge sort that returns a new array and leaves the original unchanged.
- Added filter by text, city, date range, price and availability, and sort by date, price and availability, with ties broken by title then id.
- Added strict date checking, so impossible dates are rejected with `VALIDATION`.
- Changed new bookings to `PENDING` and updated the one test that expected `CONFIRMED`.
- Strengthened the no-price-last test by shuffling the input order.
- Wrote my own S04 criteria and tests for publishing and unpublishing.

### Verification

All 56 automated tests passed (8 from Build 1 and 48 new). I broke the code on purpose in five places (stability, end-of-day filtering, no-price-last, publishing without tiers, showing drafts) and the tests failed each time, so they do catch mistakes. `npm run demo` and `npm run benchmark` still run.

## Build 3 - Architecture, State Machine and Server Skeleton

### Prompt 1: Build 3 prompt (docs/build-3.md)

I gave Claude the Build 3 document and my current code, and asked for: an architecture document with three diagrams (layers, data model, booking life cycle), a booking state machine, a small router and a web server built only on `node:http` with `/health`, a JSON 404 for unknown `/api` paths, a JSON 400 for bad JSON, safe static files, a `PORT` setting, and tests.

### What Claude Returned

`docs/architecture.md` with three Mermaid diagrams, `bookingStateMachine.js`, `http/router.js`, `http/app.js`, `config.js`, `server.js`, a `public/index.html`, and tests for the state machine (all 25 moves), the router, and real HTTP requests.

### Problems Found During Review

- The prompt assumed ES modules, a `src/domain/` folder and lowercase states. My project uses CommonJS, a flat `src/` folder and uppercase statuses (`PENDING`, `CANCELLED`), so the code was adapted to match mine.
- My Build 1 `cancelBooking` changed the status directly, so it skipped the state machine. A refunded or checked-in booking could have released its seats. It now goes through `booking.moveTo()`, and the check happens before the seats are released. A test proves the seats stay taken.
- The path-escape test found a real problem: the URL parser treats `//secret.txt` as a host name, so the server quietly served the wrong thing. I now read the path directly.
- Extra safety I chose to add: hidden files like `.env` are never served, symlinks that point outside `public/` are not followed, and the real error message of a crash is only logged on the server, never sent to the client.
- Rules that were unclear, so I decided: a wrong method on a real path gives 405; a body over 1 MB gives 413; any error that is not a known domain error becomes a plain 500; static-file errors also use the JSON error shape.

### Changes Made

- Added the state machine as data (5 states, 5 allowed moves, 3 final states) and made `Booking.moveTo()` the only way to change a status.
- Added the router, the server, the config and a starter page.
- Added the `start` script to `package.json`.
- Wrote `docs/architecture.md`.

### Verification

All 123 automated tests passed (56 from earlier builds and 67 new). The new tests cover every one of the 25 state moves, the router, and real HTTP requests to `/health`, unknown paths, bad JSON, crashes and path-escape attempts. I broke the code on purpose in six places (allowing a cancelled booking to be paid, disabling the path check, leaking an error message, releasing seats too early, serving hidden files, ignoring the HTTP method) and the tests failed each time.


## Build 4 - Working REST API (in memory)

### Prompt 1: Build 4 prompt (docs/build-4.md)

I gave Claude the Build 4 document and my current code, and asked for: a repository, event and booking services, a mock payment gateway, the API routes (create event, add tier, publish, search, book, pay, cancel), `docs/api-examples.md`, and API tests that start the real server.

### What Claude Returned

`src/repositories/memory.js`, `src/services/eventService.js` and `bookingService.js`, `src/lib/mockPaymentGateway.js`, `src/http/routes.js`, a shared `src/eventRules.js`, `docs/api-examples.md`, and tests for the API, the gateway and the repository.

### Problems Found During Review

- The prompt assumed ES modules, `src/domain/` and cents. My project uses CommonJS, a flat `src/` and kobo, so the code was adapted to match mine.
- My `Booking` had no owner, so "only the person who made the booking can pay it" was impossible. I added `ownerId` to `Booking` and `organizerId` to `Event`.
- My Build 2 `EventCatalog` kept its own storage and its own copy of the event rules. The services need the repository instead, and copying the rules would have broken the "do not copy them" instruction. The rules now live once in `eventRules.js`, and the catalog and services both use them.
- Payment order matters: the state machine must be asked BEFORE the card is charged. If it were asked after, a cancelled or already paid booking would be charged first and refused afterwards. A test counts the charges to prove it.
- In Build 2 I left booking a draft event allowed. The booking service now treats a draft as not found.
- Rules that were unclear, so I decided: only the organizer who created an event can add tiers or publish it (403); a missing `x-user-id` is 401; a declined card is 402; the payment token `tok_success` works and every other token is declined; a paid booking cannot be cancelled yet (409 `INVALID_STATE`).
- I added two routes the prompt did not list: `unpublish` (S04 needs it) and `GET /api/events/:id` (attendees need the tier ids to book).
- Known limitation, left on purpose because the prompt says no locks yet: two payment requests for the same booking at the same moment could both reach the gateway. Concurrency is for a later build.

### Changes Made

- Added the repository, two services, the mock gateway and the routes, and wired them together in `server.js`.
- Added the error codes `UNAUTHENTICATED` (401), `FORBIDDEN` (403) and `PAYMENT_DECLINED` (402). Every error still has the same shape.
- Wrote `docs/api-examples.md` and updated `docs/architecture.md`.

### Verification

All 169 automated tests passed (123 from earlier builds and 46 new). The new API tests start the real server and make real HTTP calls for S02 to S07 and for cancelling. I broke the code on purpose in ten places (charging before the state check, skipping the owner check, ignoring a declined card, cancelling paid bookings, booking drafts, publishing someone else's event, searching drafts, reading drafts, skipping the user check, wrong status for a declined card) and the tests failed each time. I also ran every `curl` command in `docs/api-examples.md` against a live server and each one gave the answer the document promises.


## Build 5 - SQLite persistence and the overselling bug

### Prompt 1 and 2: Build 5 prompts (docs/build-5.md)

I gave Claude the Build 5 document and my current code, and asked for: SQL tables with constraints, a SQLite repository with the same methods as the memory one, a script to fill the database, and a reproduction of the overselling bug (50 people booking the last seat at the same moment), then a fix in the database, with tests.

### What Claude Returned

`src/db/schema.sql` and `connection.js`, `src/repositories/sqlite.js`, a `scripts/seed.js`, a demo that shows the bug before and after the fix (`npm run oversell`), and new tests for the constraints, both repositories, the stampede and a restart.

### Problems Found During Review

- The bug is real. My services loaded a whole event, changed the seat count in JavaScript and saved it back. With a database, 50 requests all load the event while a seat is still free, so all 50 pass the check. The demo shows 50 bookings for 1 seat, and the `sold` column still says 1, because every single write looks valid. The CHECK constraint cannot notice it.
- The fix is one atomic statement: `UPDATE ticket_tiers SET sold = sold + ? WHERE id = ? AND sold + ? <= capacity`. If it changes 0 rows, the booking is refused with `SOLD_OUT`. The check and the write are the same statement, so nothing can happen between them.
- Why not a lock variable? It only lives inside one running copy of the program, so it fails with two servers, it can stay locked after an error, and it is easy to forget. Why not check twice? The seat can still be taken between the second check and the write; only one statement that checks and writes together has no gap.
- Saving a whole event from an old copy would have wiped out other people's seats and bookings. `saveEvent` now saves only the event and its tier definitions, and seats change only through `createBooking` and `cancelBooking`.
- Paying and cancelling could undo each other from an old copy. Status changes are now compare-and-set (`WHERE status = the status I saw`), and cancelling releases the seats exactly once.
- A shared test run against both repositories found a mismatch I had not noticed: cancelling an already cancelled booking gave `ALREADY_CANCELLED` in memory but `INVALID_TRANSITION` in SQLite. I fixed SQLite to match.
- Rules that were unclear, so I decided: Node's built-in `node:sqlite` is used, so nothing is installed; a `users` row is created the first time an `x-user-id` is seen; the waitlist is not stored in the database yet; the database file is `data/ticketing.db`, and `DB_PATH` can change it.
- Known limitation, left on purpose: the card is charged before the booking is marked paid. If two payments or a cancel happen at the same moment, the booking can no longer be marked paid twice, but a card could still be charged without the booking being paid. Handling that is for a later build.

### Changes Made

- Added the schema, the connection, the SQLite repository and the `oversell`, `seed` scripts.
- Split `Event.book` into `prepareBooking` (check and price, no seats) and `commitBooking` (take the seats in memory). The booking service now calls `repository.createBooking`, `cancelBooking` and `changeBookingStatus`.
- The server now uses SQLite, so the data survives a restart.

### Verification

All 212 automated tests passed (169 from earlier builds and 43 new), and the whole suite also passes with the memory repository. The new tests cover every constraint, the same checks on both repositories, 50 people asking for the last seat at once (in code and through real HTTP requests), SQL injection text, and a server restart. A test also runs the naive "read, check, write" version and shows it really does oversell, which proves the test can catch the bug. I broke the code on purpose in eight places, including removing the fix: with the guard removed, 9 tests fail.


## Build 6 - Frontend on mock data

### Prompt 1: Build 6 prompt (docs/build-6.md)

I gave Claude the Build 6 document and my current code, and asked for: a home page (search, city, maximum price, sort), an event page (tiers, quantity, checkout with a countdown, mock card payment), `ui.js` with an `el()` helper, `mockData.js` and `api.js`, the page scripts, and the styles.

### What Claude Returned

`public/index.html` and `event.html`, `public/css/styles.css`, `public/js/` with `ui.js`, `format.js`, `rules.js`, `mockData.js`, `api.js` and `pages/home.js`, `event.js`, `checkout.js`, plus tests.

### Problems Found During Review

- I tested the real pages in a real browser (Chromium at phone size) and found a bug that reading the code would not show. My Reset button had `id="reset"` inside the form, and that replaced the form's own `reset()` method, so the button did nothing. I renamed it to `reset-filters`.
- Two small screen problems showed in screenshots: a leftover "Checkout" heading above "Booking confirmed", and an old quantity error that stayed visible while checkout was open. Both fixed.
- The prompt says prices in cents, but my project uses kobo, so everything is kobo and `formatPrice` shows 250000 as ₦2,500.
- The prompt lists four api functions. I added `cancelBooking`, because the checkout needs to give the seats back when the person cancels or the hold runs out.
- `api.js` must behave like the real server, so a test compares it with the real API: the same fields, the same error codes and messages, and the same search results as my server's own search code.
- The card number never reaches `api.pay`. Only a token does (`tok_success` or `tok_declined`). A test checks this in the code.
- Rules that were unclear, so I decided: times show in Nigerian time (Africa/Lagos); the hold lasts 10 minutes; the filters are kept in the address bar so Back from an event brings them back; only two test cards are declined; the website tests copy `public/js` to a temporary folder to load it, because my project says `"type": "commonjs"`.
- Known limitation, left on purpose: the 10 minute hold is only a countdown on the screen. If someone closes the tab, the server still keeps their seats, because the server does not expire held seats yet. That needs a later build.

### Changes Made

- Built the two pages, the checkout with its countdown and declined-card retry, and the sold-out marking (a text badge and a disabled button).
- Kept all data access in `api.js`, so Build 7 only changes that one file.

### Verification

All 246 automated tests passed (212 from earlier builds and 34 new). The new tests cover formatting and rules, the fake API against the real server, and the website files (every import exists, no `innerHTML`, no `fetch` in pages, every control has a label). I also ran 91 checks in a real browser at 390 px and 320 px wide: searching, filtering, sorting, booking, the sold-out tier, the quantity limits, a declined card then a good card, cancelling, the hold running out, an attack title shown as plain text, labels, tap sizes and no sideways scrolling. I broke the website on purpose in 13 places (for example using `innerHTML`, a typo in an import, sending the card number) and the tests failed each time.


## Build 7 - Accounts, tokens and the real API in the browser

### Prompt 1: Build 7 prompt (docs/build-7.md)

I gave Claude the Build 7 document and my current code, and asked for: password hashing with scrypt, signed tokens, sign-up and login, roles checked on the server, private bookings, and a website that uses the real API with login, "My tickets" and an organizer page.

### What Claude Returned

`src/lib/password.js` and `token.js`, an auth service and routes, `guards.js`, changes to the repositories and the database, the new pages (`login`, `tickets`, `organizer`), `session.js` and `nav.js`, a `fetch`-based `api.js` that replaced the fake one, and tests.

### Problems Found During Review

- The Build 7 document contradicts itself. The prompt says someone else's booking should be NOT_FOUND, but the story S13 says FORBIDDEN. I followed the story (FORBIDDEN, which my Build 4 already did). One line in `bookingService.js` changes it.
- My existing database has a `users` table with only an id. The schema uses `CREATE TABLE IF NOT EXISTS`, so it would never get the new columns. I added a small upgrade step in `connection.js` and a test that opens an old-format database.
- Testing in a real browser found two real bugs that reading the code did not. (1) `lagosLocalToIso` turned a missing "seconds" part into `NaN`, so the Create event button did nothing. (2) The "tap the whole card" trick covered the buttons on My tickets and on the organizer cards, so Cancel could not be tapped. The trick is now only on the home page cards. Both have tests.
- The login code needed three non-obvious safety rules: an unknown email must cost the same time as a wrong password, the token's algorithm must be exactly HS256 (never "none"), and after logging in the page may only go to one of our own pages (no open redirect). Each has tests, and I broke each one on purpose to check the tests fail.
- A signed token cannot be edited, but the copy kept in the browser can. So the page only uses it to show the right buttons, and the server checks the token and the role on every request. A test edits the stored role to "organizer" and the server still says no.
- Rules that were unclear, so I decided: sign-up may ask for attendee, organizer or staff (as the prompt says; in a real site staff accounts would be made by an admin); tokens last 2 hours; the login is kept in localStorage (readable by any script on the page, so every page has a Content-Security-Policy and uses `textContent`, never `innerHTML`); an organizer may also book tickets; old header-era users cannot log in.
- Known limitations, left on purpose: there is no limit on login attempts (someone could keep guessing passwords), the 10 minute seat hold is still only a countdown on the screen, and the card is still charged before the booking is marked paid.

### Changes Made

- Added accounts (email, password hash, role), tokens, guards, and the routes `/api/auth/signup`, `/login`, `/me`, `/api/bookings` (list and read), and `/api/organizer/events`.
- Retired the `x-user-id` header: it no longer logs anyone in.
- Replaced the fake data with the real API in `api.js`, and added the login, My tickets and organizer pages.
- Updated the seed script to create a real demo organizer, and rewrote `docs/api-examples.md` around tokens.

### Verification

All 342 automated tests passed (246 from earlier builds and 96 new). The tests cover the password and token code (including `alg: none`, edited roles and expired tokens), every protected route with no token and with bad tokens, wrong roles, one attendee trying to read another's booking, the database upgrade, the website's api client against the real server, and the website files. I ran 61 checks in a real browser (organizer, two attendees, tampered and expired tokens, open redirects, the Content-Security-Policy, a dropped connection, labels and tap sizes at 320 px). I broke the code on purpose in 20 places and the tests failed each time. I also ran every `curl` command in `docs/api-examples.md` against a live server.

## Build 8 - Refunds, expiring bookings and the waitlist

### Prompt 1: Build 8 prompt (docs/build-8.md)

I gave Claude my Build 7 project, the project PDF and the Build 8 document, and asked it to finish the second and third hard problems: a refund policy based on how close the event is, unpaid bookings that expire and release their seats, and a waitlist that offers a freed seat to the person who has waited longest for a limited time. I asked for tests for every rule and for the existing tests to keep passing.

### What Claude Returned

`src/refundPolicy.js` (a pure function), `src/lib/clock.js` (a clock the tests can control), new columns and tables in the schema (`expires_at`, `refund_kobo`, `waitlist_entries`), new methods in the SQLite repository, `src/services/waitlistService.js`, `src/jobs/maintenance.js`, new routes (refund preview, waitlist) and `src/build8_test.js`.

### Problems Found During Review

- Two old tests from Build 7 said that a paid booking can never be cancelled. Build 8 changes that rule on purpose, so I updated those two tests instead of bending the new code to fit them.
- My test events used the fixed date 5 December 2026. The refund rules depend on how far away the event is, so those tests would have started failing on their own after that date. The test event date is now "30 days from now".
- A bug the new tests found: the seat audit counted REFUNDED bookings as if they still held seats, so the numbers did not add up after a refund. I fixed the audit in both repositories.
- An existing test required both repositories to have exactly the same methods. The refund, waitlist and expiry rules need atomic SQL, so they exist only in the SQLite repository (the one the real server uses). I changed the test on purpose to say "SQLite must have every method that memory has", and wrote that reason in the test.
- If the booking could not be marked paid after the card was charged (for example the hold ran out in that moment), the money would have been taken for nothing. The service now refunds the charge straight away in that case.
- A waitlist offer must HOLD the seat, or a stranger could buy it before the person answers. A held seat is counted as sold, and it is released in the same transaction that offers it to the next person, so there is no gap.
- Rules that were unclear, so I decided: exactly 7 days before is 100% and exactly 2 days is 50% (the better tier wins a tie); refunds are rounded down; a person joins the waitlist for one ticket at a time; the line is strictly first come, first served; a cancelled paid ticket with nothing refunded becomes CANCELLED, one with money back becomes REFUNDED.
- Known limitation, left on purpose: the refund is saved in our database first and the gateway is called after. A real payment provider needs a retry queue for the rare case where the payout fails.

### Changes Made

- Added the refund policy, the clock, the expiry job (`runMaintenance`, run every 15 seconds by the server), the waitlist and the new endpoints.
- Cancelling a paid booking now refunds by the policy and releases the seats once, even if two cancels arrive together.

### Verification

34 new tests: the refund boundaries (exactly 7 days, 6 days 23 hours, exactly 2 days, 1 day 23 hours, event started), cancelling twice, two cancels at the same moment, an expired booking cannot be paid (with and without the job), a paid booking never expires, three people in line and a seat freed (the first one is offered it and a stranger cannot take it), an unanswered offer passing to the next person, accepting too late, and the seat numbers adding up after many cancels. The whole suite passed.


## Build 9 - QR check-in, security and a new look

### Prompt 1: Build 9 prompt (docs/build-9.md)

I gave Claude the Build 9 document and asked for: a signed QR code on every paid booking, a check-in page for staff that rejects forged, repeated and cancelled codes, security headers, rate limiting, automatic tests on GitHub, a security checklist and an `.env.example`. I also asked for a better-looking, more responsive website with an easier login page, without removing any required feature.

### What Claude Returned

`src/lib/ticketToken.js`, `src/services/checkinService.js`, `POST /api/checkin`, `src/http/securityHeaders.js`, `src/lib/rateLimit.js`, `public/js/qr.js`, `public/checkin.html`, `.github/workflows/ci.yml`, `docs/security-checklist.md`, `.env.example`, a new stylesheet and redesigned pages, plus `src/build9_test.js`, `src/qr_test.js` and the other test files.

### Problems Found During Review

- The Build 9 prompt says the QR encoder `public/js/qr.js` is provided, but it was not in the repository. Claude wrote its own small encoder. I did not trust it, so it was checked by decoding the pictures it makes with an independent QR reader (OpenCV): 11 different texts, including a real 71 character ticket code, all decoded exactly. A test now keeps the picture of that ticket code so a change to the encoder is noticed.
- Claude replaced my `scripts/seed.js` with its own demo script by mistake. I noticed it by comparing against my original, restored my file exactly, and the new script has its own name (`npm run seed:demo`).
- A code comment written at the end of a line in `checkout.js` hid the rest of that line, which broke the checkout object. I found it by reading the diff. It was fixed and the comment moved to its own line.
- The countdown on My tickets could reload the page again and again when it reached zero, because a booking that has just run out is still listed for a moment. I added a short delay before the page looks again.
- The security policy only allows files from our own server, so a font from Google would be blocked. The font (DM Sans) is stored inside the project instead.
- I ran the whole story in a real browser at phone size: book, pay and get a QR code, cancel and see the refund, join the waitlist and take an offer, check in at the door, scan again and be refused, scan a made-up code and be refused. No page errors appeared.
- Rules that were unclear, so I decided: an organizer chooses which staff members may scan for each event (a staff member not assigned gets FORBIDDEN); in production the server refuses to start unless both secrets are set and they are different; the strict transport header is sent only when the site runs behind a proxy such as Render; the QR code holds only the booking reference and the time it was made.
- Known limitations, left on purpose: the rate limiter lives in the memory of one server; anyone can sign up as staff (a real site would let only an admin do that); on Render's free plan the database is wiped when the site restarts, so the site adds the demo data again by itself when it finds the database empty (`AUTO_SEED`).

### Changes Made

- Every paid booking now shows a signed QR code. Staff scan it at `checkin.html`, by camera where the browser supports it or by typing the code.
- Added headers, rate limits for login, sign-up and check-in, the GitHub workflow, the checklist and the hosting guide for Render.
- Redesigned the site and the login page (one card with two tabs), with a smooth but small amount of animation that turns off for people who prefer less motion.

### Verification

37 new tests: a forged code, an edited code, a code signed with another secret, a duplicate scan that shows the first time, a cancelled booking's code, a wrong role, a staff member not assigned to the event, two staff scanning at the same moment (exactly one admitted), the rate limit answering 429 with a wait time, the headers on every answer, and the QR encoder. All 413 tests pass.


## Build 9 follow-up - problems found on the live site

### Prompt 1: after hosting on Render

I put the site on Render and tested it with my phone. I told Claude two things: a staff account saw "No events yet" at the door, and organizers should be able to add and change the picture of an event instead of always getting generated artwork.

### What Claude Returned

An `event_images` table, three endpoints (see, replace and remove a picture), `public/js/image.js` (shrinks the photo on the phone), picture controls in the organizer page, a clearer empty door page that shows the staff member's email and the steps, and a seed script that repairs a missing staff assignment. Tests: `src/eventImage_test.js` and an extra seed test.

### Problems Found During Review

- The "No events yet" page is the correct answer for a staff account that no organizer has assigned. Staff can only scan for events they are assigned to (a security rule from Build 9). The real problem was that the page did not tell the person what to do. It now shows their email and the three steps. The demo seed also assigned `staff@demo.com` only when it created the first event, so running it again never repaired a missing assignment. It now assigns on every run.
- A picture must never be trusted because of the name it claims. A file called "image/png" that is really a script is refused: the server checks the first bytes of the file. SVG pictures are not accepted at all, because they can carry scripts. The picture is also sent with a policy that stops anything in it from running.
- The page helper `el()` refuses `data:` addresses on purpose, so my first preview did not show. I did not weaken the helper. The preview image is built by hand in one small function, with a comment explaining why.
- A 4000 by 3000 photo of 821 KB became 114 KB after shrinking. Photos from a phone camera can be several MB, and the server limit is 1 MB per request, so the shrinking is needed, not just nice.
- Known limitations, left on purpose: on Render's free plan pictures are lost when the database is wiped, like all other data; a picture can be seen by anyone who knows its address (it is shown on the public page anyway).

### Verification

All 421 automated tests pass, including a test that a fake picture is refused, one that only the event's own organizer can change it, and one that the seed repairs a lost staff assignment. I also tried it in a real browser at phone size: upload a large photo, see it on the event cards and the event page, and see the new staff empty page. No page errors appeared.


## Build 11 - Staff ask to work an event (my own extension)

### Prompt 1: a feature to stand out

Staff could only work events that an organizer added them to. I asked Claude whether staff could offer to work an event, and it explained why the rule exists (the scanner decides who gets in, so the organizer must decide who can use it). I then asked for a request feature where the organizer still decides. We agreed that a declined person may ask again.

### What Claude Returned

A `staff_requests` table (one row per person per event), repository methods to ask, list, answer and withdraw, `src/services/staffRequestService.js`, six endpoints, a "Find events to work" section on the door page, a "Staff requests" block with Approve and Decline on the organizer page, a second demo staff account with a waiting request, and `src/staffRequest_test.js` (12 tests).

### Problems Found During Review

- The risk of this feature is a staff member giving themselves access. The service only lets the event's own organizer answer, a request can be answered once, and approval is the only way (besides the organizer adding an email) that a row is added to `staff_assignments`. The tests try the attacker's side: an attendee, another organizer and the staff member themselves all get FORBIDDEN, and a request id from another event is refused.
- "Ask again after a decline" could let someone spam the organizer. One row per person per event solves it: asking again turns the same row back into PENDING, and asking while waiting is refused.
- If an organizer adds a person by email while that person has a waiting request, the request would have stayed PENDING forever. Adding by email now marks it approved.
- A call to a function that did not exist (`searchEvents` instead of `listEvents`) was found when I ran the staff screen in a real browser, not by the unit tests, because the tests do not load the page scripts. It was fixed in one line.
- Known limitation, left on purpose: an organizer cannot take access back from a staff member after approving (they would need a "remove staff" button). This is a good next step.

### Verification

12 new tests plus a seed test: ask, wait, approve, decline and ask again, one answer only, only the event's organizer, another event's request id, wrong roles, draft and started events, already assigned, withdraw, and two staff asking for one event. In a real browser I asked as staff, saw the request as organizer, approved one and declined one, and the staff page showed "You work this event" and "Declined, Ask again". All 433 tests pass.
