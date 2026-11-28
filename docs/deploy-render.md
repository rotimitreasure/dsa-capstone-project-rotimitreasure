# Putting the site online with Render

Why Render and not Vercel? This project is a **server that keeps running** (it has a database file and a timer that expires unpaid bookings). Vercel runs short-lived functions and wipes files, so it cannot run it. Render runs it as it is.

## One-time steps

1. Put the project on GitHub (see the README).
2. Go to https://render.com and sign up with GitHub.
3. **New > Blueprint**, choose your repository, and click **Apply**. Render reads `render.yaml`, makes both secrets for you, and starts the site.
4. When it says **Live**, open the address Render shows (it ends in `.onrender.com`).
5. Check `https://YOUR-ADDRESS.onrender.com/health`: it must answer `{"status":"ok"}`.

(No Blueprint? **New > Web Service**, pick the repo, runtime **Node**, build command `node --version`, start command `node src/server.js`, and add the environment variables from `.env.example`: set `NODE_ENV=production`, `TRUST_PROXY=true`, and two different random `TOKEN_SECRET` and `TICKET_SECRET`.)

## The database on the free plan

The free plan has **no permanent disk**: the SQLite file is wiped whenever the site restarts, redeploys, or wakes after sleeping. To make that painless, `render.yaml` sets `AUTO_SEED=true`: when the server starts and finds **no events**, it adds the demo accounts and events by itself (about 2 seconds). You do not have to run anything.

- If you made the service by hand (not with the Blueprint), add the environment variable `AUTO_SEED` = `true` in Render > your service > Environment.
- It never touches a database that already has events, so real data is safe.
- Anything people create themselves (new accounts, bookings) **is still lost** on a wipe. For a graded demo that is fine; for data that must survive, add a Render **Disk** (paid), mount it at `/var/data`, and set `DB_PATH=/var/data/ticketing.db`.
- You can still run it by hand any time: `node scripts/seed-demo.js https://YOUR-ADDRESS.onrender.com`

## Demo accounts (made by `seed-demo.js`, password `Demo12345!`)

| Email | Role | Try this |
|---|---|---|
| organizer@demo.com | organizer | see events, bookings, add door staff |
| attendee@demo.com | attendee | has a paid ticket with a QR code |
| friend@demo.com | attendee | join the waitlist of "Sold Out: Burna Boy Listening Party" |
| staff@demo.com | staff | check in at "Lagos Jazz Night" |

These passwords are public in the repository: use them for demos only.
