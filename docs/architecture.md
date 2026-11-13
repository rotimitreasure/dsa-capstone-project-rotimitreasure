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
| Routes | `src/http/routes.js`, `src/http/authRoutes.js`, `src/http/guards.js`, `src/http/app.js`, `src/http/router.js`, `src/server.js` | The API. `guards.js` works out WHO is asking (the token) and checks the ROLE; each route then calls one service. |
| Services | `src/services/eventService.js`, `bookingService.js`, `authService.js` | One use case per method. They receive the repository and the payment gateway as arguments. |
| Rules | `src/event.js`, `src/booking.js`, `src/bookingStateMachine.js`, `src/eventRules.js`, `src/eventSearch.js`, `src/sorting.js`, `src/dates.js`, `src/errors.js` | Plain JavaScript, no HTTP, no storage. |
| Data | `src/repositories/sqlite.js`, `src/db/schema.sql`, `src/db/connection.js` | SQLite, in the file `data/ticketing.db`. `src/repositories/memory.js` offers the same methods and is the reference the tests compare against. |
| Outside world | `src/lib/mockPaymentGateway.js`, `src/lib/password.js`, `src/lib/token.js` | A pretend payment company (it only sees a token, never a card number), and the two security tools: password hashing (scrypt) and signed login tokens (HS256). |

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
- A `USER` has an email, a password HASH (never the password) and a role: attendee, organizer or staff. Old rows from before Build 7 have no email and cannot log in.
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

## 4. How seats are protected

Seats are counted by the DATABASE, never by the JavaScript copy of an event. A copy is only a picture taken earlier, and by the time we use it, other requests may already have taken the seats.

```sql
UPDATE ticket_tiers SET sold = sold + ? WHERE id = ? AND sold + ? <= capacity
```

This one statement checks that there is room AND takes the seats, so nothing can happen in between. If it changed 0 rows, someone else got the seats first and the answer is `SOLD_OUT`.

- **Why not a lock variable?** It only exists inside one running copy of the program, so it fails with two servers, it can stay locked after an error, and it is easy to forget.
- **Why not check twice?** The seat can still be taken in the gap between the second check and the write. Only a single statement that checks and writes together has no gap.
- **The last line of defence:** the table has `CHECK (sold >= 0 AND sold <= capacity)`, so the database itself refuses to hold more sold seats than capacity.

Three more rules keep the data safe:
- `saveEvent` saves the event and its tier definitions only. It never writes `sold` or bookings, because a saved copy could be out of date.
- A booking changes status only if it still has the status we saw when we loaded it (compare-and-set), so a stale copy cannot undo what someone else did.
- Every query uses `?` placeholders. SQL is never built by joining text.

## 5. The website

The website lives in `public/` and is plain HTML, CSS and JavaScript (ES modules, no framework, no build step). The server only hands the files out.

| File | Job |
|---|---|
| `public/*.html` | `index` (browse), `event` (one event + checkout), `login`, `tickets` (My tickets), `organizer` |
| `public/js/pages/*.js` | One script per page. They draw the page and react to clicks |
| `public/js/api.js` | **The only file that talks to the server.** It calls the real API with `fetch` and sends the login token |
| `public/js/session.js`, `nav.js` | Who is logged in (kept in the browser, only for showing the right buttons), and the menu |
| `public/js/format.js`, `rules.js` | Pure functions: money, dates, the countdown, quantity and card checks |
| `public/js/ui.js` | `el()` builds page elements. Data is shown as text, never as HTML |

Rules the website follows:
- Pages never call `fetch` and never touch storage: only `api.js` and `session.js` do.
- Data is put on the page as text (`textContent`), never with `innerHTML`, so a title like `<img onerror=...>` shows as letters and does nothing.
- Money is formatted in one function, `formatPrice`: 250000 kobo shows as ₦2,500.
- The card number never leaves `checkout.js`. Only a payment token goes to `api.pay`.
- The screen checks (quantity, card fields) only help people sooner. The server checks everything again.
- The 10 minute seat hold is a countdown on the screen. The server does not expire held seats yet.
- Hiding a button only helps the person. The server checks the token and the role on every request.

## 6. Logging in and who may do what

```mermaid
flowchart TD
    Login["POST /api/auth/login"] --> Token["Signed token<br/>who, role, expiry"]
    Token --> Request["Every other request<br/>Authorization: Bearer token"]
    Request --> Guard["guards.js checks<br/>the signature and the expiry"]
    Guard --> Role["requireRole checks the role"]
    Role --> Service["Service checks ownership"]
```

- **Authentication (who are you?)** The server signs a token with a secret that only it knows (`TOKEN_SECRET`). If one letter is changed, the signature fails. A token expires after 2 hours.
- **Authorization (what may you do?)** The role is inside the signed token, so it cannot be edited. Organizers create and publish events; everyone logged in can book. A service then checks ownership: an organizer can only change their own events, and an attendee can only read, pay or cancel their own bookings.
- **Passwords** are never stored. We keep a salted scrypt hash. A wrong password and an unknown email give the same error, and cost the same time.
- **Browser safety:** the token lives in the browser, so every page is sent with a Content-Security-Policy (only our own scripts run), and data is only ever shown as text.

| Who | May do |
|---|---|
| Anyone | Browse and search events, read a published event |
| Attendee | Book, pay, cancel an unpaid booking, list their own bookings |
| Organizer | All of the above, plus create events, add tiers, publish, see their own dashboard |
| Staff | Account type exists (used for check-in in a later build) |

