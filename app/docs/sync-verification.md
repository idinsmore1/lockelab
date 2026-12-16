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
2. In **New Run** or **Sign in**, enter the same four-digit PIN from the terminal on both devices. Five incorrect attempts pause new sign-ins for one minute across both devices. Anyone with the PIN and access to that address shares the test account. Use copies of saves and keep the original files elsewhere.
3. On the Mac, create a run and enable sync for it. Import a save and confirm the review. Open **Account → Manage backups** for the run and select **Enable backups**. Wait for the current backup status.
4. On the phone, choose **Account → Sync now**. Open **Account → Manage backups** and tap **Download**. Import the downloaded file in a compatible emulator. Syncing the tracker never writes to the emulator automatically.
5. To test the return trip, export an in-game save from the phone emulator, import it into the same run, review any differences and check that updates are enabled on the phone. Opening the current backup in Sync Save or Editor enables updates unless previously paused. A manual download alone leaves the setting unchanged. Sync again on the Mac and download the updated file.

Export anything you want to keep before pressing Ctrl+C. This stops the private route and discards both test databases. Each launch creates a new account and pairing PIN. Browser storage and downloads can survive shutdown. Use private browsing or dedicated test profiles for isolation.

Run `bun scripts/dev_cloud_smoke.mjs` for two synthetic sessions, or append `--tailscale` to run the second through the private HTTPS URL. Only the Tailscale variant needs the interactive Tailscale route stopped. The default smoke server uses port 5176, configurable with `LOCKELAB_SMOKE_PORT`. Both modes passed locally with a byte-for-byte synthetic 524,410-byte transfer. This checks the API and transport. A physical phone and emulator are still needed to verify the mobile file picker and export flow.

## Automated release gate

From the worktree root, with Bun, uv, PokeAPI data and Chrome installed, run

```sh
uv run lockelab build --all --fixtures-dir dist/test-games
cd app
bun install --frozen-lockfile
bun run test:release
```

Set `CHROME_BIN` if Chrome is outside the usual macOS path or Linux PATH. CI runs unit/type/Worker checks and build/E2E integration stages in parallel after preparing cached game bundles. A failure blocks both deploy jobs. Temporary builds, browser profiles and databases are disposable. The interactive Tailscale server can stay open.

- The [fixture suite](synthetic-saves.md) verifies import, editor writes and backup recovery. Run `bun scripts/check_save.ts platinum "/path/to/copy.dsv"` for an optional private check of a real file. This checks supported backup sizes and edits only in memory. It reports sizes and results without names.
- The cloud production build exercises Chrome desktop and narrow viewports, guest network isolation, same-name save replacement, editor refresh and service worker API cache exclusion, while the static build runs a focused `--static-smoke` check confirming zero `/api/` requests, no login UI, and service worker API cache exclusion. Local test login must remain hidden. OAuth unit tests use simulated providers.
- `bun scripts/sync_devices.ts` exercises two isolated Chrome profiles and a second tab against a simulated revision API, covering real IndexedDB reload persistence, cross-account/cross-profile storage isolation, and multi-tab Web Locks contention.
- `node scripts/worker_smoke.mjs dist` checks the built HTML CSP through the generated test configuration and exercises the Worker with disposable D1 databases (run/backup round trips, batch rollback, seven-day `scheduled()` cleanup, account deletion, and `CLOUD_ENABLED=false`). `bun scripts/backup_capacity.ts` is an on-demand local SQLite page-allocation probe.
- `bun scripts/cloud_editor_check.ts dist` tests the built cloud UI directly against a disposable Miniflare Worker with pre-seeded sessions, exercising browser-managed test files, editor write-back, live in-game save reload, automatic backups, rollback review, unenrollment, sign-out and local retention without a separate Vite build. `bun scripts/dev_cloud_smoke.mjs --editor` remains available for local PIN-pairing checks.

## Tracker storage and rollback

Apply migration `0005_tracker_storage.sql` before enabling the compressed writer. It replaces the usage triggers without rewriting existing rows. The Worker reads both legacy JSON text and gzip BLOBs. On the next edit, it compresses validated JSON of at least 1 KiB only when the result (including a 10-byte header) is smaller. Clients still exchange JSON. Quotas, revision checks and retry hashes use the original content. Equal-byte-length edits skip the usage counter write.

Once compressed rows exist, keep migration 0005 in place. To stop writing compressed records, roll back to the compatible reader at `8efb98a` or disable compression in a newer Worker. Earlier JSON-only Workers cannot read compressed rows. No bulk conversion is required.

For a local measurement, run `bun scripts/worker_smoke.mjs` from the app directory. It prints logical and stored bytes for a synthetic 60-encounter run and verifies byte accounting, retries and rollback of conflicting writes. Measure Worker CPU and D1 usage on preview before broad rollout. The normal write path uses a single D1 batch after authentication. Conflicts and retries can require additional lookups.

## Conditional tracker lists

Deploy migration `0006_run_list_versions.sql` before the matching Worker. It seeds one random version per account with at least two stored runs. Count changes, revisions, accepted hashes and changes to deletion or purge status invalidate the version in the same transaction. The tag also expires at the earliest visible recovery deadline. Accounts with zero or one run use a hash of the returned metadata and account ID instead. Older Workers can still write through these triggers.

Each tab keeps one account's last list of summaries in memory. It sends the ETag with the next authenticated list request and reuses the list only on a matching 304. Local edits and conflicts still go through the normal sync loop. Reloads, account switches and successful local tracker writes fetch a full list next time. HTTP caching stays disabled.

In local D1, a 100-run list took 1 row read on a hit and 101 on a miss, excluding session checks. Both used a single query. A multi-run edit incurred one additional version write. Check the ratio of unchanged requests to edits and the D1 write budget on preview before production. To roll back, the previous Worker and client can ignore the new table. The triggers still maintain versions while installed.

## Limits and tradeoffs

Apply tracker migration `0007_tracker_headroom.sql` and backup migration `0003_backup_files.sql` to the matching databases before rollout. The tracker reserves 4,096 bytes per run in addition to its stored bytes under a 300 MB shared ceiling. The initial backfill reads each run once. Inserts, purges and storage-size changes update one global row. This estimate leaves room for indexes, sessions and request history.

Each account can store 2 MiB of emulator backups after compression across up to 32 files. Existing larger collections keep working but cannot add files until below the limit. New files check up to 33 entries in the existing owner index. One current file per enrolled and separately opted-in run is retained. Deleted runs count during the seven-day recovery period. The backup database reserves 4,096 bytes per current file and 512 per revision key against a shared 400,000,000-byte budget. Those reservations estimate overhead. Monitor actual page usage and pause uploads early if space runs low.

Tracker JSON has a separate 4 MiB aggregate and 200-run limit per account. Each run request is capped at 512 KiB. The accepted-file cache targets four entries and 8 MiB, retaining the active file even for larger legacy saves. Pending uploads are read one at a time. Session expiry and remote revocation preserve offline work. Signing out in this browser clears this account’s cached runs and queued backups after a warning about any pending work. Local-only runs survive. A shared browser profile is not a secure vault.

The Worker checks 300 API requests per connecting IP (IPv6 addresses count per /64 network) and 30 run or backup mutations per account each minute. If the limiter itself fails, the request is allowed. [Cloudflare rate limits](https://developers.cloudflare.com/workers/runtime-apis/bindings/rate-limit/) are approximate per location. A rejected request still consumes a Worker invocation. Check that namespace IDs 705101–705102 (production), 705111–705112 (dev) and 705121–705122 (test) are unused by other Workers on the account. Local runs without the bindings skip these checks.

With cloud enabled, hourly cleanup removes up to 168 expired sessions, 168 expired OAuth states and 384 expired request records even during a write pause. With writes enabled it also advances account deletions and run purges, and checks 16 backup records per hour for missing runs. The sweep reads metadata, checks the tracker by primary key and advances one shared cursor. [Worker Previews do not receive cron events](https://developers.cloudflare.com/workers/previews/resources/#cron-triggers). Use the local smoke test for scheduled behavior.

OAuth starts are limited to 12 per minute per source in each Worker isolate with a maximum of 1,024 counters. Cold starts and multiple isolates make this a best-effort control. Verify edge abuse controls and monitor account-wide consumption before public access.

## Release checks still required

1. Use the [provider setup guide](auth-setup.md). Configure separate preview credentials, database IDs, trusted origin, session secret and callback URLs. Verify preview bindings cannot reach production. The dev workflow enables cloud and backups for the named preview. Production defaults to static hosting. GitHub environment variables `LOCKELAB_CLOUD_ENABLED` and `LOCKELAB_BACKUPS_ENABLED` select the verified production bundle. Enable both together or leave both disabled. Worker switches `CLOUD_ENABLED`, `WRITES_ENABLED` and `BACKUPS_ENABLED` are independent.
2. Start with tracker sync on an isolated preview. Exercise all three real sign-ins, linking, session expiry, two-device conflicts and recovery in one complete player journey. Check browser permission loss, native linked-file writes, multi-tab contention and unsupported browser fallbacks. Verify emulator instructions with players on each OS.
3. Test backups last with consented early and late Gen 1–7 saves and ROM hacks outside version control. Measure compression, peak memory and exact restored bytes including footers. Synthetic fixtures cannot establish typical saves per account.
4. Compare measured CPU, request rates, reads, writes including indexes and allocated pages with [Workers limits](https://developers.cloudflare.com/workers/platform/limits/), [D1 limits](https://developers.cloudflare.com/d1/platform/limits/) and [D1 pricing](https://developers.cloudflare.com/d1/platform/pricing/). Both databases share account quotas. Keep backups off if they cannot fit. Pause writes independently if needed and retain local exports and pending edits.
