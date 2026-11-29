# API examples

Every call below works with `curl`. Run them **in order**, in one Termux session, because later calls use values (like `$EVENT_ID` and `$ORG_TOKEN`) saved by earlier ones.

## How logging in works

1. You **sign up** or **log in**. The server answers with a **token**.
2. For every other call you send that token in a header: `Authorization: Bearer <token>`.
3. The token proves who you are and what role you have (attendee, organizer or staff). The server checks it, and the role, on **every** call. A token that is edited, expired or made with another secret is refused with `401`.

Browsing and searching events needs no token.

## Before you start

Session 1: start the server and leave it running.

```
npm start
```

Session 2: open the project folder, then run the blocks below one at a time.

**Setup** (run once per session):

```bash
BASE=http://localhost:3000

# Small helper: pick one field out of a JSON answer, e.g.  pick token
pick() { node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{let v=JSON.parse(s);for(const k of process.argv[1].split("."))v=v[k];console.log(v)})' "$1"; }

# Unique emails, so you can run this page again and again
STAMP=$(date +%s)
ORG_EMAIL="organizer$STAMP@example.com"
ATT_EMAIL="attendee$STAMP@example.com"
```

`-w "\nHTTP %{http_code}\n"` below makes curl print the status code after the answer.

## 1. Check the server

```bash
curl -s -w "\nHTTP %{http_code}\n" $BASE/health
```

Answer: `{"status":"ok"}` and `HTTP 200`.

## 2. Sign up (S01)

An organizer, and an attendee. The password needs at least 8 characters. Without a `role` you get an attendee.

```bash
RESPONSE=$(curl -s -X POST $BASE/api/auth/signup \
  -H "Content-Type: application/json" \
  -d "{\"email\":\"$ORG_EMAIL\",\"password\":\"organizer-password-1\",\"role\":\"organizer\"}")
echo "$RESPONSE"
ORG_TOKEN=$(echo "$RESPONSE" | pick token)

RESPONSE=$(curl -s -X POST $BASE/api/auth/signup \
  -H "Content-Type: application/json" \
  -d "{\"email\":\"$ATT_EMAIL\",\"password\":\"attendee-password-1\"}")
echo "$RESPONSE"
ATT_TOKEN=$(echo "$RESPONSE" | pick token)
```

Answer: `HTTP 201` with `{ "user": { "id", "email", "role" }, "token": "..." }`. The password and its hash are never sent back.

## 3. Log in, and ask who you are

```bash
curl -s -w "\nHTTP %{http_code}\n" -X POST $BASE/api/auth/login \
  -H "Content-Type: application/json" \
  -d "{\"email\":\"$ATT_EMAIL\",\"password\":\"attendee-password-1\"}"

curl -s -w "\nHTTP %{http_code}\n" $BASE/api/auth/me -H "Authorization: Bearer $ATT_TOKEN"
```

A wrong password and an unknown email give exactly the same answer (`401 INVALID_CREDENTIALS`), so nobody can use the login to find out which emails have accounts.

## 4. Create an event (organizer) - S02

```bash
RESPONSE=$(curl -s -X POST $BASE/api/events \
  -H "Content-Type: application/json" -H "Authorization: Bearer $ORG_TOKEN" \
  -d '{"title":"Lagos Tech Meetup","city":"Lagos","venue":"Yaba Hub","startsAt":"2026-12-05T17:00:00Z"}')
echo "$RESPONSE"
EVENT_ID=$(echo "$RESPONSE" | pick event.id)
echo "EVENT_ID=$EVENT_ID"
```

The event is saved as a `DRAFT`. Only organizers can do this (an attendee gets `403`).

## 5. Add a ticket tier (organizer) - S03

Money is a whole number of kobo. `500000` kobo is 5,000 naira.

```bash
RESPONSE=$(curl -s -X POST $BASE/api/events/$EVENT_ID/tiers \
  -H "Content-Type: application/json" -H "Authorization: Bearer $ORG_TOKEN" \
  -d '{"name":"General","priceKobo":500000,"capacity":3}')
echo "$RESPONSE"
TIER_ID=$(echo "$RESPONSE" | pick tier.id)
echo "TIER_ID=$TIER_ID"
```

## 6. Publish (organizer) - S04

```bash
curl -s -w "\nHTTP %{http_code}\n" -X POST $BASE/api/events/$EVENT_ID/publish \
  -H "Authorization: Bearer $ORG_TOKEN"
```

Only the organizer who made the event can change it. Another organizer gets `403`.

## 7. Search and look (everyone) - S05

No token needed.

```bash
curl -s -w "\nHTTP %{http_code}\n" "$BASE/api/events?q=lagos&sortBy=price"
curl -s -w "\nHTTP %{http_code}\n" $BASE/api/events/$EVENT_ID
```

Query parts: `q` (title or venue), `city`, `from`, `to` (dates like `2026-12-05`), `maxPriceKobo`, `onlyAvailable` (`true`/`false`), `sortBy` (`date`, `price` or `availability`).

## 8. Book tickets (any logged-in person) - S06

```bash
RESPONSE=$(curl -s -X POST $BASE/api/bookings \
  -H "Content-Type: application/json" -H "Authorization: Bearer $ATT_TOKEN" \
  -d "{\"eventId\":\"$EVENT_ID\",\"tierId\":\"$TIER_ID\",\"quantity\":2}")
echo "$RESPONSE"
REF=$(echo "$RESPONSE" | pick booking.reference)
echo "REF=$REF"
```

## 9. Pay - S07

The mock payment company never sees a card number. You send a **token**: `tok_success` works, anything else (for example `tok_declined`) is declined.

```bash
curl -s -w "\nHTTP %{http_code}\n" -X POST $BASE/api/bookings/$REF/pay \
  -H "Content-Type: application/json" -H "Authorization: Bearer $ATT_TOKEN" \
  -d '{"paymentToken":"tok_declined"}'

curl -s -w "\nHTTP %{http_code}\n" -X POST $BASE/api/bookings/$REF/pay \
  -H "Content-Type: application/json" -H "Authorization: Bearer $ATT_TOKEN" \
  -d '{"paymentToken":"tok_success"}'

curl -s -w "\nHTTP %{http_code}\n" -X POST $BASE/api/bookings/$REF/pay \
  -H "Content-Type: application/json" -H "Authorization: Bearer $ATT_TOKEN" \
  -d '{"paymentToken":"tok_success"}'
```

Answers: `402 PAYMENT_DECLINED`, then `200` with status `PAID`, then `409 INVALID_TRANSITION` (a paid booking is never charged twice).

## 10. My bookings, and cancelling an unpaid one - S13

Only your own bookings are ever shown.

```bash
RESPONSE=$(curl -s -X POST $BASE/api/bookings \
  -H "Content-Type: application/json" -H "Authorization: Bearer $ATT_TOKEN" \
  -d "{\"eventId\":\"$EVENT_ID\",\"tierId\":\"$TIER_ID\",\"quantity\":1}")
REF2=$(echo "$RESPONSE" | pick booking.reference)

curl -s -w "\nHTTP %{http_code}\n" $BASE/api/bookings -H "Authorization: Bearer $ATT_TOKEN"
curl -s -w "\nHTTP %{http_code}\n" $BASE/api/bookings/$REF -H "Authorization: Bearer $ATT_TOKEN"
curl -s -w "\nHTTP %{http_code}\n" -X POST $BASE/api/bookings/$REF2/cancel -H "Authorization: Bearer $ATT_TOKEN"
```

A **paid** booking cannot be cancelled yet (`409 INVALID_STATE`). Refunds come in a later build.

## 11. The organizer's dashboard, and unpublishing

```bash
curl -s -w "\nHTTP %{http_code}\n" $BASE/api/organizer/events -H "Authorization: Bearer $ORG_TOKEN"
curl -s -w "\nHTTP %{http_code}\n" -X POST $BASE/api/events/$EVENT_ID/unpublish -H "Authorization: Bearer $ORG_TOKEN"
```

## 12. Things that must be refused

Errors always have the same shape: `{ "error": { "code": "...", "message": "..." } }`.

```bash
# No token -> 401 UNAUTHENTICATED
curl -s -w "\nHTTP %{http_code}\n" $BASE/api/bookings

# A token with one letter changed -> 401 UNAUTHENTICATED
curl -s -w "\nHTTP %{http_code}\n" $BASE/api/bookings -H "Authorization: Bearer ${ATT_TOKEN}x"

# An attendee creating an event -> 403 FORBIDDEN
curl -s -w "\nHTTP %{http_code}\n" -X POST $BASE/api/events \
  -H "Content-Type: application/json" -H "Authorization: Bearer $ATT_TOKEN" \
  -d '{"title":"Sneaky","city":"Lagos","startsAt":"2026-12-05T17:00:00Z"}'

# Someone else's booking (the organizer reading the attendee's) -> 403 FORBIDDEN
curl -s -w "\nHTTP %{http_code}\n" $BASE/api/bookings/$REF -H "Authorization: Bearer $ORG_TOKEN"

# A wrong password -> 401 INVALID_CREDENTIALS
curl -s -w "\nHTTP %{http_code}\n" -X POST $BASE/api/auth/login \
  -H "Content-Type: application/json" -d "{\"email\":\"$ATT_EMAIL\",\"password\":\"not-the-password\"}"

# An email that is already registered -> 409 EMAIL_TAKEN
curl -s -w "\nHTTP %{http_code}\n" -X POST $BASE/api/auth/signup \
  -H "Content-Type: application/json" -d "{\"email\":\"$ATT_EMAIL\",\"password\":\"attendee-password-1\"}"

# A password that is too short -> 400 VALIDATION
curl -s -w "\nHTTP %{http_code}\n" -X POST $BASE/api/auth/signup \
  -H "Content-Type: application/json" -d '{"email":"short@example.com","password":"1234567"}'

# Unknown path -> 404 NOT_FOUND, wrong method -> 405 METHOD_NOT_ALLOWED
curl -s -w "\nHTTP %{http_code}\n" $BASE/api/nothing
curl -s -w "\nHTTP %{http_code}\n" -X DELETE $BASE/api/events
```

## All the status codes

| Code | Name | When |
|---|---|---|
| 200 | OK | A read or an action worked |
| 201 | Created | A new account, event, tier or booking was made |
| 400 | `VALIDATION`, `BAD_JSON` | The request is not valid |
| 401 | `UNAUTHENTICATED` | No token, or the token is edited, expired or not ours |
| 401 | `INVALID_CREDENTIALS` | Wrong email or password |
| 402 | `PAYMENT_DECLINED` | The card was declined |
| 403 | `FORBIDDEN` | You are logged in, but your role or ownership does not allow it |
| 404 | `NOT_FOUND`, `BOOKING_NOT_FOUND`, `TICKET_TIER_NOT_FOUND` | It does not exist (or is a draft you may not see) |
| 405 | `METHOD_NOT_ALLOWED` | The path exists, the method does not |
| 409 | `EMAIL_TAKEN`, `SOLD_OUT`, `INVALID_STATE`, `INVALID_TRANSITION`, `ALREADY_CANCELLED` | The request is fine, but not allowed right now |
| 413 | `PAYLOAD_TOO_LARGE` | Body over 1 MB |
| 500 | `INTERNAL_ERROR` | A bug on the server; details are only in the server log |

---

# Builds 8 and 9: new endpoints

All need `Authorization: Bearer <token>` unless noted. Errors look like `{ "error": { "code": "...", "message": "..." } }`.

| Method and path | Who | What |
|---|---|---|
| `GET /api/bookings/:reference/refund-preview` | owner | What cancelling would give back: `{ refund: { totalKobo, percent, refundKobo, nothingPaid } }`. `EVENT_STARTED` if the event began. |
| `POST /api/bookings/:reference/cancel` | owner | Unpaid: cancelled, no money. Paid: refunded by the policy (7+ days 100%, 2+ days 50%, otherwise 0%) and the seats are released once. `ALREADY_CANCELLED` the second time. |
| `POST /api/bookings/:reference/pay` | owner | `BOOKING_EXPIRED` once the 10 minute hold is over. A paid booking now carries `ticketCode` (the signed QR text). |
| `GET /api/waitlist` | any user | My waitlist entries with my place in line, and the seconds left on an offer. |
| `POST /api/waitlist` `{ "tierId": "..." }` | any user | Join the end of the line. `NOT_SOLD_OUT` if seats remain, `ALREADY_ON_WAITLIST` if already in line. |
| `POST /api/waitlist/:id/accept` | the person offered | Turns the offer into an unpaid booking (with a fresh hold). `OFFER_EXPIRED` if too late. |
| `POST /api/waitlist/:id/leave` | the person | Leave the line (a held seat goes to the next person). |
| `GET /api/organizer/events/:id/bookings` | the event's organizer | Bookings with buyer email, and totals. `FORBIDDEN` for anyone else. |
| `GET` / `POST /api/events/:id/staff` | the event's organizer | List / add door staff (`{ "email": "..." }`, must be a staff account). |
| `GET /api/staff/events` | staff | The events I am assigned to. |
| `POST /api/checkin` `{ "eventId": "...", "code": "v1...." }` | staff assigned to that event | Admit one ticket. `INVALID_TICKET`, `WRONG_EVENT`, `TICKET_CANCELLED`, `FORBIDDEN`, or `DUPLICATE_SCAN` (with `details.checkedInAt`). `429 RATE_LIMITED` if too many tries. |
| `GET /api/events/:id/image` | anyone | The event's picture (JPEG, PNG or WebP). `404` if it has none. The `imageUrl` in an event tells you the address. |
| `PUT /api/events/:id/image` `{ "contentType": "image/jpeg", "data": "<base64>" }` | the event's organizer | Add or replace the picture. Max 600 KB after decoding. `IMAGE_INVALID` if the file is not really that kind of picture, `IMAGE_TOO_LARGE` (413) if too big. |
| `DELETE /api/events/:id/image` | the event's organizer | Remove it (the drawn artwork is shown again). |
| `POST /api/staff/requests` `{ "eventId": "..." }` | staff | Ask to work a published event that has not started. `REQUEST_PENDING` if already waiting, `ALREADY_ASSIGNED` if already working it. A declined person may ask again (the same request goes back to PENDING). |
| `GET /api/staff/requests` | staff | My requests with their status: `PENDING`, `APPROVED` or `DECLINED`. |
| `POST /api/staff/requests/:id/withdraw` | the staff member | Take back a request nobody has answered. |
| `GET /api/events/:id/staff-requests` | the event's organizer | The requests waiting for an answer (an email, not an id). `FORBIDDEN` for anyone else. |
| `POST /api/events/:id/staff-requests/:requestId/approve` or `/decline` | the event's organizer | Answer a request, once. Approving gives the same access as adding by email. `INVALID_STATE` if already answered. |
