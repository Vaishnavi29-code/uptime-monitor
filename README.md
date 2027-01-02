# Uptime Monitor

![CI](https://github.com/Vaishnavi29-code/uptime-monitor/actions/workflows/ci.yml/badge.svg)

Monitoring service for free-tier hosted apps: scheduled HTTP checks,
incident tracking, a web dashboard and public status pages.

## Features
- Register, log in, and manage monitors (URL, interval, expected status code)
- Scheduled checks run by a separate worker process (BullMQ and Redis)
- A monitor goes down after 3 consecutive failures, opens one incident, and closes it on the first success
- Incident and check history through the API
- Optional public status page per monitor (uptime, response times, incident history), private by default
- Web dashboard (React) to add, pause and delete monitors, with a response-time chart and incident history
- Retention: raw checks older than 14 days are rolled into hourly summaries and deleted in batches (RETENTION_RAW_DAYS, RETENTION_ROLLUP_DAYS)

## Run locally
Requires Node.js 22+, a PostgreSQL database and a Redis server.
npm run retention -- 14     # run the retention job once, by hand

```bash
npm install
cp .env.example .env        # then fill in DATABASE_URL, JWT_SECRET, REDIS_URL
npm run migrate -- up
npm run dev                 # API
npm run worker              # worker (separate terminal)
```

Dashboard in development:

```bash
npm --prefix web ci
npm --prefix web run dev    # http://localhost:5173/app/
```

In production the API serves the built dashboard at `/app/`:

```bash
npm run build:web
```

## Tests
```bash
npm run test:ci             # API tests with coverage
npm --prefix web test       # dashboard tests
```
## Performance
Measured with `npx tsx src/loadtest.ts` (check pipeline only; laptop in Delhi, database in Singapore,
local target server): one worker at concurrency 5 handles about 8 checks/s. With a database pool of 10,
throughput flattened near concurrency 20; a pool of 20 raised it from 23.5 to 37 checks/s at that level.
Every run verified that stored checks equal executed checks and that monitor state agrees with open
incidents. Round trips to the database dominate, so a worker deployed next to it should do better.

## Security
- Passwords hashed with bcrypt; JWT auth; generic login errors
- SSRF protection for user-supplied URLs (DNS resolution check, private range blocking, redirect re-validation)
- Rate limiting on auth and public status endpoints, request size limits, security headers
- Ownership checks on every monitor query
- Public status pages expose no internal data, and private and unknown pages return identical 404s