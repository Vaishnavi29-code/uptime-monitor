# Uptime Monitor

![CI](https://github.com/Vaishnavi29-code/uptime-monitor/actions/workflows/ci.yml/badge.svg)

Monitoring service for free-tier hosted apps: scheduled HTTP checks,
incident tracking, and a public status page (in progress).

## Features
- Register, log in, and manage monitors (URL, interval, expected status code)
- Scheduled checks run by a separate worker process (BullMQ and Redis)
- A monitor goes down after 3 consecutive failures, opens one incident, and closes it on the first success
- Incident and check history through the API

## Run locally
Requires Node.js 20+, a PostgreSQL database and a Redis server.

```bash
npm install
cp .env.example .env        # then fill in DATABASE_URL, JWT_SECRET, REDIS_URL
npm run migrate -- up
npm run dev                 # API
npm run worker              # worker (separate terminal)
```

## Tests
```bash
npm run test:ci
```

## Security
- Passwords hashed with bcrypt; JWT auth; generic login errors
- SSRF protection for user-supplied URLs (DNS resolution check, private range blocking, redirect re-validation)
- Rate limiting on auth endpoints, request size limits, security headers
- Ownership checks on every monitor query