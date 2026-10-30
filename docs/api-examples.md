# API examples

Every call below works with `curl`. Run them **in order**, in one Termux session, because later calls use values (like `$EVENT_ID`) saved by earlier ones.

## Before you start

Terminal 1 (or session 1): start the server and leave it running.

```
npm start
```

Terminal 2 (or session 2): open the project folder, then run the blocks below one at a time.

Until real login arrives in Build 7, you say who you are with the `x-user-id` header. In these examples the organizer is `organizer-1` and the attendee is `attendee-1`.

**Setup** (run once per session):

```bash
BASE=http://localhost:3000

# Small helper: pick one field out of a JSON answer, e.g.  pick event.id
pick() { node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{let v=JSON.parse(s);for(const k of process.argv[1].split("."))v=v[k];console.log(v)})' "$1"; }
```

`-w "\nHTTP %{http_code}\n"` below makes curl print the status code after the answer.

## 1. Check the server

```bash
curl -s -w "\nHTTP %{http_code}\n" $BASE/health
```

Answer: `{"status":"ok"}` and `HTTP 200`.

## 2. Create an event (organizer) - S02

```bash
RESPONSE=$(curl -s -X POST $BASE/api/events \
  -H "Content-Type: application/json" -H "x-user-id: organizer-1" \
  -d '{"title":"Lagos Tech Meetup","city":"Lagos","venue":"Yaba Hub","startsAt":"2026-12-05T17:00:00Z"}')
echo "$RESPONSE"
EVENT_ID=$(echo "$RESPONSE" | pick event.id)
echo "EVENT_ID=$EVENT_ID"
```

The event is saved as a `DRAFT` (status `201`). Nobody can find it yet.

## 3. Add a ticket tier (organizer) - S03

Money is always a whole number of kobo. `500000` kobo is 5,000 naira.

```bash
RESPONSE=$(curl -s -X POST $BASE/api/events/$EVENT_ID/tiers \
  -H "Content-Type: application/json" -H "x-user-id: organizer-1" \
  -d '{"name":"General","priceKobo":500000,"capacity":3}')
echo "$RESPONSE"
TIER_ID=$(echo "$RESPONSE" | pick tier.id)
echo "TIER_ID=$TIER_ID"
```

## 4. Publish the event (organizer) - S04

```bash
curl -s -w "\nHTTP %{http_code}\n" -X POST $BASE/api/events/$EVENT_ID/publish \
  -H "x-user-id: organizer-1"
```

The status is now `PUBLISHED`. Publishing an event with no tier is refused with `INVALID_STATE`.

## 5. Search published events - S05

Anyone can search. No header needed. Every query part is optional.

```bash
curl -s -w "\nHTTP %{http_code}\n" "$BASE/api/events?q=lagos&sortBy=price"
```

More examples (same idea):

```bash
curl -s "$BASE/api/events?city=lagos&maxPriceKobo=600000&sortBy=price"
curl -s "$BASE/api/events?from=2026-12-01&to=2026-12-05"
curl -s "$BASE/api/events?onlyAvailable=true&sortBy=availability"
```

Query parts: `q` (title or venue), `city`, `from`, `to` (dates like `2026-12-05`), `maxPriceKobo`, `onlyAvailable` (`true`/`false`), `sortBy` (`date`, `price` or `availability`).

## 6. Look at one event, with its tiers

```bash
curl -s -w "\nHTTP %{http_code}\n" $BASE/api/events/$EVENT_ID
```

## 7. Book 2 tickets (attendee) - S06

```bash
RESPONSE=$(curl -s -X POST $BASE/api/bookings \
  -H "Content-Type: application/json" -H "x-user-id: attendee-1" \
  -d "{\"eventId\":\"$EVENT_ID\",\"tierId\":\"$TIER_ID\",\"quantity\":2}")
echo "$RESPONSE"
REF=$(echo "$RESPONSE" | pick booking.reference)
echo "REF=$REF"
```

The booking is `PENDING`. One seat is left now.

## 8. Pay - S07

The mock payment company never sees a card number. You send a **token**:

- `tok_success` - the payment works
- anything else (for example `tok_declined`) - the card is declined

A declined card first. The booking stays `PENDING`, so you can try again:

```bash
curl -s -w "\nHTTP %{http_code}\n" -X POST $BASE/api/bookings/$REF/pay \
  -H "Content-Type: application/json" -H "x-user-id: attendee-1" \
  -d '{"paymentToken":"tok_declined"}'
```

Answer: `PAYMENT_DECLINED` and `HTTP 402`.

Now a good card:

```bash
curl -s -w "\nHTTP %{http_code}\n" -X POST $BASE/api/bookings/$REF/pay \
  -H "Content-Type: application/json" -H "x-user-id: attendee-1" \
  -d '{"paymentToken":"tok_success"}'
```

Answer: the booking is `PAID` and shows its `reference`.

Paying a second time is refused, and the card is **not** charged again:

```bash
curl -s -w "\nHTTP %{http_code}\n" -X POST $BASE/api/bookings/$REF/pay \
  -H "Content-Type: application/json" -H "x-user-id: attendee-1" \
  -d '{"paymentToken":"tok_success"}'
```

Answer: `INVALID_TRANSITION` and `HTTP 409`.

## 9. Cancel an unpaid booking

Make a second booking, then cancel it. Its seat is released.

```bash
RESPONSE=$(curl -s -X POST $BASE/api/bookings \
  -H "Content-Type: application/json" -H "x-user-id: attendee-1" \
  -d "{\"eventId\":\"$EVENT_ID\",\"tierId\":\"$TIER_ID\",\"quantity\":1}")
REF2=$(echo "$RESPONSE" | pick booking.reference)

curl -s -w "\nHTTP %{http_code}\n" -X POST $BASE/api/bookings/$REF2/cancel \
  -H "x-user-id: attendee-1"
```

A **paid** booking cannot be cancelled yet (`INVALID_STATE`). Refunds come in a later build.

## 10. Unpublish (organizer)

```bash
curl -s -w "\nHTTP %{http_code}\n" -X POST $BASE/api/events/$EVENT_ID/unpublish \
  -H "x-user-id: organizer-1"
```

The event goes back to `DRAFT` and disappears from search.

## 11. Errors always have the same shape

```json
{ "error": { "code": "SOME_CODE", "message": "A safe sentence" } }
```

Try some:

```bash
# No x-user-id header -> 401 UNAUTHENTICATED
curl -s -w "\nHTTP %{http_code}\n" -X POST $BASE/api/events -H "Content-Type: application/json" -d '{}'

# Not valid JSON -> 400 BAD_JSON
curl -s -w "\nHTTP %{http_code}\n" -X POST $BASE/api/events -H "x-user-id: organizer-1" -d '{ nope'

# Missing title -> 400 VALIDATION
curl -s -w "\nHTTP %{http_code}\n" -X POST $BASE/api/events -H "Content-Type: application/json" -H "x-user-id: organizer-1" -d '{"city":"Lagos","startsAt":"2026-12-05T17:00:00Z"}'

# Someone else's event -> 403 FORBIDDEN
curl -s -w "\nHTTP %{http_code}\n" -X POST $BASE/api/events/$EVENT_ID/publish -H "x-user-id: intruder"

# Unknown path -> 404 NOT_FOUND
curl -s -w "\nHTTP %{http_code}\n" $BASE/api/nothing

# Wrong method -> 405 METHOD_NOT_ALLOWED
curl -s -w "\nHTTP %{http_code}\n" -X DELETE $BASE/api/events
```

## All the status codes

| Code | Name | When |
|---|---|---|
| 200 | OK | A read or an action worked |
| 201 | Created | A new event, tier or booking was made |
| 400 | `VALIDATION`, `BAD_JSON` | The request is not valid |
| 401 | `UNAUTHENTICATED` | No `x-user-id` header |
| 402 | `PAYMENT_DECLINED` | The card was declined |
| 403 | `FORBIDDEN` | It belongs to someone else |
| 404 | `NOT_FOUND`, `BOOKING_NOT_FOUND`, `TICKET_TIER_NOT_FOUND` | It does not exist (or is a draft you may not see) |
| 405 | `METHOD_NOT_ALLOWED` | The path exists, the method does not |
| 409 | `SOLD_OUT`, `INVALID_STATE`, `INVALID_TRANSITION`, `ALREADY_CANCELLED` | The request is fine, but not allowed right now |
| 413 | `PAYLOAD_TOO_LARGE` | Body over 1 MB |
| 500 | `INTERNAL_ERROR` | A bug on the server; details are only in the server log |
