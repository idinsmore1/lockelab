# Sync verification and rollout

The local tracker and save editor can ship independently. Cloud sync and backups remain disabled by default. No production credentials, real player saves or live Cloudflare databases were used in these checks.

## Try a save on your phone

From the repository root, run the following after installing Bun and the app dependencies.

```sh
cd app
bun run dev:cloud --tailscale
```

Omit `--tailscale` for Mac-only testing with two separate browser profiles. No provider credentials or remote databases are needed. The command builds a temporary copy of the app and starts the Worker locally. It builds missing game data with uv. Restart after editing code.

1. Keep the terminal open. On the Mac, open [the local app](http://127.0.0.1:5174). On your phone, connect to the same tailnet and open the printed HTTPS URL. The first certificate request may take a minute. The command uses foreground Tailscale Serve on port 8443 and refuses to replace an existing route there.
2. In New Run or Settings, enter the same four-digit PIN from the terminal on both devices. Five incorrect attempts pause new sign-ins for one minute across both devices. Anyone with the PIN and access to that address shares the test account. Use copies of saves and keep the original files elsewhere.
3. On the Mac, create a run and enable sync for it. Import a save and confirm the review. In Settings, expand **Emulator backup** for the run and select **Enable backups**. Wait for the current backup status.
4. On the phone, choose **Sync now** in Settings. Open the run’s **Emulator backup** and tap **Download**. Import the downloaded file in a compatible emulator. Syncing the tracker never writes to the emulator automatically.
5. To test the return trip, export an in-game save from the phone emulator, import it into the same run, review any differences and check that updates are enabled on the phone. Opening the current backup in Sync Save or Editor enables updates unless previously paused. A manual download alone leaves the setting unchanged. Sync again on the Mac and download the updated file.

Export anything you want to keep before pressing Ctrl+C. This stops the private route and discards both test databases. Each launch creates a new account and pairing PIN. Browser storage and downloads can survive shutdown. Use private browsing or dedicated test profiles for isolation.

Run `bun scripts/dev_cloud_smoke.mjs` for two synthetic sessions, or append `--tailscale` to run the second through the private HTTPS URL. Stop the interactive server first. Both modes passed locally with a byte-for-byte synthetic 524,410-byte transfer. This checks the API and transport. A physical phone and emulator are still needed to verify the mobile file picker and export flow.

## Local evidence

Run these commands from the app directory after installing dependencies and building game data with `bun run build:data`.

- Both `bun run typecheck` and `bun run typecheck:worker` passed. `bun run test` passed 410 tests in 40 files. OAuth tests use simulated provider endpoints and signed test tokens.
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
