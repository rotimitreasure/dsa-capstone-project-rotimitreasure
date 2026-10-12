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