# Sync verification and rollout

The local tracker and save editor can ship independently. Cloud sync and backups remain disabled by default. No production credentials, real player saves or live Cloudflare databases were used in these checks.

## Local evidence

Run these commands from the app directory after installing dependencies and building game data with `bun run build:data`.

- Both `bun run typecheck` and `bun run typecheck:worker` passed. `bun run test` passed 407 tests in 40 files. OAuth tests use simulated provider endpoints and signed test tokens.
- `bun run build` and a Vite build with both cloud flags enabled passed. Vite reports a large damage calculator chunk.
- `bun scripts/e2e_verify.ts` passed in Chrome with no page or console errors. The second import uses the same filename and changes inventory and money without changing the Pokémon. The already-mounted editor showed the new amount.
- `bun scripts/sync_devices.ts` exercised the sync engine in two Chrome profiles against a simulated revision API. It covered opt-in, offline edits across reload, merge, deletion, recovery and account isolation.
- `bun scripts/worker_smoke.mjs` used a synthetic session and two temporary D1 databases in Miniflare. It verified session pinning, conditional writes, request replay, gzip backup, deletion, restoration and byte equality. Each sampled indexed lookup read one row and wrote zero. The sample databases occupied 106,496 and 307,200 bytes. This measures local database allocation, not production CPU or daily traffic.
- `bun scripts/backup_capacity.ts` checked SQLite allocation and quota rollback. In one run, 1,024 synthetic files of 2 KiB each took 4,575,232 bytes of additional pages for 2,097,152 bytes of payload. Allocation varies with insertion order.

## Limits and tradeoffs

Each account can store 2 MiB of emulator backups after compression. One current file per enrolled and separately opted-in run is retained. Deleted runs count during the seven-day recovery period. The backup database reserves 4,096 bytes per current file and 512 per revision key against a shared 400,000,000-byte budget. Those reservations estimate overhead. Monitor actual page usage and pause uploads early if space runs low.

Tracker JSON has a separate 4 MiB aggregate and 200-run limit per account. Each run request is capped at 512 KiB. The accepted-file cache targets four entries and 8 MiB, retaining the active file even for larger legacy saves. Pending uploads are read one at a time. Account-scoped IndexedDB data survives sign-out to preserve offline work. A shared browser profile is not a secure vault.

OAuth starts are limited to 12 per minute per source in each Worker isolate with a maximum of 1,024 counters. Cold starts and multiple isolates make this a best-effort control. Verify edge abuse controls and monitor account-wide consumption before public access.

## Release checks still required

1. Use the [provider setup guide](auth-setup.md). Configure separate preview credentials, database IDs, trusted origin, session secret and callback URLs. Verify preview bindings cannot reach production. The workflow defaults to static hosting. GitHub environment variables `LOCKELAB_CLOUD_ENABLED` and `LOCKELAB_BACKUPS_ENABLED` control the frontend build. Worker switches `CLOUD_ENABLED`, `WRITES_ENABLED` and `BACKUPS_ENABLED` are independent.
2. Start with tracker sync on an isolated preview. Exercise all three real sign-ins, linking, session expiry, two-device conflicts and recovery in one complete player journey. Check browser permission loss, native linked-file writes, multi-tab contention and unsupported browser fallbacks. Verify emulator instructions with players on each OS.
3. Test backups last with consented early and late Gen 1–7 saves and ROM hacks outside version control. Measure compression, peak memory and exact restored bytes including footers. Synthetic fixtures cannot establish typical saves per account.
4. Compare measured CPU, request rates, reads, writes including indexes and allocated pages with [Workers limits](https://developers.cloudflare.com/workers/platform/limits/), [D1 limits](https://developers.cloudflare.com/d1/platform/limits/) and [D1 pricing](https://developers.cloudflare.com/d1/platform/pricing/). Both databases share account quotas. Keep backups off if they cannot fit. Pause writes independently if needed and retain local exports and pending edits.
