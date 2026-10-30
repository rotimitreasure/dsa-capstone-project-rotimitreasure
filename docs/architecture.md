# Architecture

How the Event Ticketing project is organised, what a booking goes through, and what data it keeps.
(These diagrams are written in Mermaid. GitHub draws them for you.)

## 1. The layers

Calls only go DOWN. Nothing calls upwards.

```mermaid
flowchart TD
    Client["Browser or client"] --> Routes["Routes"]
    Routes --> Services["Services"]
    Services --> Rules["Rules"]
    Services --> Data["Data"]
```

- **Routes** read the HTTP request, call one service, and turn the result or the error into an HTTP response; they may not contain any business rule and may not touch the data directly.
- **Services** carry out one use case (for example "book tickets") by calling rules and the data layer in the right order; they may not know about HTTP, status codes or JSON bodies.
- **Rules** decide what is allowed (capacity, quantity limits, booking states, search and sort); they may not do any input or output, read the clock or the network, or know where data is stored.
- **Data** stores and loads events, tiers and bookings; it may not make business decisions, it only saves and finds.

### Where each layer lives today

| Layer | Files now | Note |
|---|---|---|
| Routes | `src/http/routes.js`, `src/http/app.js`, `src/http/router.js`, `src/server.js` | The API. `routes.js` calls one service per request. |
| Services | `src/services/eventService.js`, `src/services/bookingService.js` | One use case per method. They receive the repository and the payment gateway as arguments. |
| Rules | `src/event.js`, `src/booking.js`, `src/bookingStateMachine.js`, `src/eventRules.js`, `src/eventSearch.js`, `src/sorting.js`, `src/dates.js`, `src/errors.js` | Plain JavaScript, no HTTP, no storage. |
| Data | `src/repositories/memory.js` | In memory for now. Build 5 replaces this one file with SQLite. |
| Outside world | `src/lib/mockPaymentGateway.js` | A pretend payment company. It only ever sees a token, never a card number. |

`src/catalog.js` is the simple list from Build 2. The services do not use it, but both share the same rules in `eventRules.js`.

## 2. The data model

```mermaid
erDiagram
    USER ||--o{ EVENT : organizes
    USER ||--o{ BOOKING : makes
    EVENT ||--|{ TICKET_TIER : has
    TICKET_TIER ||--o{ BOOKING : "is booked as"

    USER {
        string id
        string name
        string email
        string role
    }
    EVENT {
        string id
        string title
        string city
        string venue
        string startsAt
        string status
    }
    TICKET_TIER {
        string id
        string name
        int priceKobo
        int capacity
        int sold
    }
    BOOKING {
        string reference
        string attendeeName
        string tierId
        int quantity
        int totalKobo
        string status
    }
```

Notes:
- Money is always a whole number of kobo, never a decimal.
- `USER` arrives in Build 7. Until then the `x-user-id` header names the user, and a booking keeps that id as its owner.
- `EVENT.status` is `DRAFT` or `PUBLISHED`. `BOOKING.status` follows the life cycle below.
- Seats left = `capacity - sold`, worked out when needed, never stored twice.

## 3. The booking life cycle

```mermaid
stateDiagram-v2
    [*] --> PENDING: booking created
    PENDING --> PAID: payment succeeds
    PENDING --> CANCELLED: attendee cancels
    PAID --> CHECKED_IN: scanned at the door
    PAID --> REFUNDED: refund issued
    PAID --> CANCELLED: attendee cancels
    CANCELLED --> [*]
    REFUNDED --> [*]
    CHECKED_IN --> [*]
```

| From | Allowed moves |
|---|---|
| PENDING | PAID, CANCELLED |
| PAID | CHECKED_IN, REFUNDED, CANCELLED |
| CANCELLED | none (final) |
| REFUNDED | none (final) |
| CHECKED_IN | none (final) |

Every other move is refused with `INVALID_TRANSITION`, for example paying a cancelled booking. The table lives in `src/bookingStateMachine.js`, and `Booking.moveTo()` is the only way a status changes.
