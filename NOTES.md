# Project notes

## Day 3: SSRF fetcher baseline
- Check of https://example.com from my laptop: 265 ms (single run, includes DNS, TCP, TLS and time to first header)

## Day 4: Redis usage (Upstash free plan, development)
- Monthly quota: 500K commands
- After Day 4 testing: about 4.9K commands used
- Worker runtime so far: unknown (not recorded)

## Day 6: Test coverage
- Overall: 94.6% of statements, 95.7% of lines (before Day 8 additions)
- ssrf.ts, incidents.ts, auth.ts, queue.ts: 100%

## Day 10: Query measurements (synthetic data, Neon free tier, Singapore)
checks table: 300,000 rows, 35 MB (table + indexes); median of 7 runs, server-side time

| Query                         | With index | Without index |
|-------------------------------|------------|---------------|
| recent checks (API list)      | 0.09 ms    | 46.02 ms      |
| 7-day counts (status page)    | 2.65 ms    | 38.98 ms      |
| hourly averages (status page) | 1.09 ms    | 26.09 ms      |

Plans with the index: Index Scan, Bitmap Index Scan and Index Scan. Without: Seq Scan for all three.

Retention results (keep 14 days):
- Raw rows before: 300,000
- Raw rows deleted: 239,610 (48 batches of up to 5,000)
- Raw rows after: 60390           
- Hourly summary rows created: 3,996
- raw_after + rolled_up = 300,000 (nothing lost)
- Table + indexes: 35 MB -> 30 MB 
- Queries with the index: unchanged (0.09 / 2.67 / 1.19 ms)
- Queries without the index: about 5x faster (8.55 / 8.25 / 4.95 ms)