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

