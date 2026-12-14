# LockeLab cross-device run sync

Players should be able to sign in and pick up a run on another device. When a player syncs an emulator save, the tracker should reflect the correct progress across devices.

See the [ten implementation phases](#implementation-plan) for dependencies, tests and rollout. See [verification and rollout](sync-verification.md) for implementation status and remaining release checks.

## In scope

- Offer Google, Discord and GitHub sign-in at launch. Keep sign-in optional so players can continue tracking runs locally.
- Sync runs across devices within Cloudflare’s free tier.
- Handle updates from game saves such as `.dsv` and `.sav`.
- Give players a short guide for finding their emulator save on their operating system.
- Watch linked saves by default on supported devices while LockeLab is open. Respect the player’s per-device Auto-sync switch. Keep manual re-sync available on every device.
- Pause automatic sync for a potentially older save. Show the differences and ask whether to keep current progress, accept the older save or create a separate run. Keep the tracker and cloud backup unchanged until the player decides.
- Offer optional emulator backups within Cloudflare’s free tier. Allow 2 MiB per account after compression, separate from tracker data.
- Launch with Gen 1–7 and supported ROM hacks. Hide Gen 8 and 9 from new run creation and keep their existing code and data. Preserve local access to existing runs and allow export. Revisit support after launch.

## Sign-in and account linking

**First sign-in.** Preselect eligible local runs and let the player deselect any or all of them before confirming. Upload only confirmed selections. Keep excluded runs local and let players change their choices in settings. Emulator file backups require a separate opt-in.

**New runs.** Start with tracker sync off even when signed in. After each new run, show signed-in players a popup offering “Keep local” and “Enable sync” with a “Don’t show again” checkbox. Dismissing it keeps the run local. Suppressing reminders leaves future runs local and players can enable sync later in run settings. Emulator backups stay off unless separately selected.

**Check.** Select one of two local runs and leave file backup off. On a second device, verify that only the selected tracker appears and no emulator file was uploaded. Signing in again must not duplicate the run.

**Proposal.** Give each LockeLab account one set of runs and one backup allowance. Let a signed-in player link another provider from settings by signing in with that provider. Use each provider’s stable user ID. Never merge accounts based on matching email addresses or transfer an identity already linked elsewhere.

**Check.** Link GitHub to a Google sign-in, then sign in through GitHub on a second device. Verify the same runs and storage usage appear without duplicates. Repeat with Discord.

## Finding a save file

A first-time player spent about five minutes locating a DeSmuME save on Windows. Use that setup as the first usability test. Aim for under a minute without coaching. Include Pokémon FullDex and PokeDaisy in the guide.

**One sentence per emulator and OS.** Beside “Choose Save File” in the tracker and editor, offer “Where’s my save file?” Suggest the current OS, allow switching and filter emulators by game. Show just the shortest verified menu path, keyboard shortcut or export action for the chosen setup. If no shortcut exists, give one direct folder instruction.

### Priority examples to verify in phase 1

| Setup | First instruction |
| --- | --- |
| [DeSmuME on Windows](https://www.ghacks.net/2020/05/12/how-to-import-saves-from-drastic-to-desmume-and-vice-versa/) | Open **Config → Path Settings → SaveRam** to find your Battery folder. |
| [Pokémon FullDex on Windows](https://github.com/mamesj/fulldex) | Press **O** in the game list, go up one folder and open **saves**. |
| [PokeDaisy on Windows](https://pokedaisy.com/docs/windows-install/) | Check **Settings → Folders → Saves Folder** for your save location. |
| [PokeDaisy on mobile](https://pokedaisy.com/docs/saves/) | Press and hold the game in your library, then tap **Export Save**. |
| [Delta on iOS](https://faq.deltaemulator.com/using-delta/nintendo-ds/incompatible-save-states) | Press and hold the game, then tap **Manage Save File → Export Save File**. |

**Still can’t find it?** Keep alternate paths, filename examples, custom folders and save state troubleshooting behind this link. Explain when an export is a separate copy. Offer a fallback for unlisted emulators. Verify shortcuts without changing the player’s settings and test actual imports separately.

## Proposed automatic sync safeguards

The [file link](../src/hooks/useSaveFileHandle.ts) currently lives in memory and disappears on reload. Keep file access local to each device. If access is missing, show that automatic sync is paused and offer to reconnect or import manually.

Wait for the emulator to finish writing. Skip identical files, retry incomplete reads and validate the game and trainer before applying changes. Read the linked file only. Never write a cloud update into it automatically.

Use available in-game counters, playtime and signs of lost progress to flag older saves. A changed file timestamp alone cannot establish that game progress is newer.

## Save editor integration

The [editor](../src/components/SaveEditorWorkspace.tsx) currently enables tracker updates by default for both linked writes and downloads. Before writing, it checks that the linked file still matches the original. The [editor merge](../src/data/save/editor.ts) keeps track of Pokémon whose identifiers change.

**Unsaved edits.** When a different save arrives while the editor has a draft, pause sync for that run before applying the incoming file. Offer to download the draft as a separate copy, discard the edits and load the incoming save, or cancel sync. Cancelling keeps the draft and current run intact. Downloading a draft must never replace the incoming file or active backup.

**Proposal.** Keep drafts local. After a verified linked write, honor the editor’s sync setting, use its identity mapping and mark the written bytes as handled so automatic sync cannot apply them twice or bypass an opt-out. Check for conflicting run revisions before publishing. A bag-only change can require a fresh backup even when tracker data stays identical.

**Export choice.** “Download a copy” leaves the active run, linked file and backup unchanged. “Download and use as active save” updates the tracker and enabled backup. Pause monitoring the old file until the player links the new copy or confirms which save to follow.

### Existing bug with a second import

[App](../src/App.tsx#L539) keeps the editor mounted when hidden. Its [automatic loader](../src/components/SaveEditorWorkspace.tsx#L291) skips a loaded snapshot and only tries once per run. The [import dialog](../src/components/SaveImportModal.tsx#L95) sends only the updated run and summary. It disables confirmation when only bag contents or money change. The [file picker](../src/hooks/useSaveFileHandle.ts#L125) can change the link before confirmation.

**Proposed fix before cloud sync.** Keep file selection separate from acceptance. On acceptance, share the exact validated bytes and a revision for this run with the editor. Refresh a clean editor and invalidate stale export previews. Preserve drafts for review and block stale writes. Allow accepting a changed file even when tracker fields are identical.

**Regression checks.** Load A, switch to the tracker, accept B and reopen the editor. Check the party, bag, money and export bytes against B. Repeat with the same filename, quick re-sync, a file without a persistent link and an inventory-only change. Cancelled or invalid imports must leave A and its link intact. Test pending edits and delayed reads separately.

## Backup limits

Keep one backup per enabled run. Opening a verified current backup on another device enables future updates there unless the player has paused backups on that device. Show usage in account settings and allow removal of a backup without deleting its run. Preserve the original bytes, including any emulator footer. Test that a download matches the upload byte for byte. Tie the file to the accepted import so a failed upload never appears current.

**Proposed storage.** Use a separate D1 database for backups.

[D1 Free](https://developers.cloudflare.com/d1/platform/limits/) allows 500 MB per database and 5 GB per account. A 400 MB file budget fits about 760 saves of 512 KiB before overhead. Reserve room for tracker data and monitor shared daily limits. [D1 rejects excess usage](https://developers.cloudflare.com/d1/platform/pricing/) on Free. [R2](https://developers.cloudflare.com/r2/pricing/) offers more space but can bill for overages.

### File size and coverage

The 2 MiB allowance (2,097,152 bytes) counts stored backup bytes after compression, including recoverable backups. Tracker data has a separate budget. Without compression, 16 standard Gen 3 saves or four raw DS saves fit. Four DeSmuME files exceed the limit by just 488 bytes.

Check the total after replacing the previous backup. If the account or global limit would be exceeded, keep the last successful backup, show its date and flag the missed update. Continue syncing tracker data and let the player free space without deleting a run.

The [LockeLab parser](../src/data/save/detect.ts) accepts Gen 1–7 formats up to 512 KiB plus emulator metadata. A Platinum .dsv with a 122-byte footer takes 524,410 bytes. Each typical file fits in one D1 row. Validate the format and count the full file size before upload.

### Proposed lossless compression

Use the browser’s [Compression Streams API](https://developer.mozilla.org/en-US/docs/Web/API/Compression_Streams_API) to gzip the complete original file before upload. Store raw bytes if smaller or if compression is unavailable. Record the encoding, original filename, byte count and SHA-256 digest. Bound decompression to the allowed size and verify the restored file before download.

No representative save files were found in the repository. Measure early and late saves across supported formats and ROM hacks before estimating capacity gains. Test exact recovery including clock data and emulator footers. Budget for uncompressed files until then.

## Manual tracker corrections

**Automatic protection in every game.** In base games and ROM hacks, manually changing a Pokémon attribute in the tracker automatically locks that field. Show the lock and let the player unlock the field to resume updates from the save. Sync each lock and value with its Pokémon across devices. Other fields continue to update.

Imports and save editor updates do not create tracker locks. Locks never change the emulator file or bypass save editor write restrictions. Preserve recorded deaths, notes, corrected encounter locations and custom rules independently of field locks.

**Check.** Correct an ability in the tracker, then import a newer save on another device. The ability should stay fixed while unlocked moves and levels update. Unlock it and confirm the next import updates it. Repeat in a base game and a ROM hack.

## Matching imported Pokémon

Automatically match a unique save identity or an unambiguous starter line or compatible encounter location. Ask the player when several entries fit or only the species or nickname matches. Let them select an existing entry or create a new one. Remember confirmed matches across devices and ask again if the identity becomes ambiguous.

**Check.** Import a save with two plausible matches. Confirm one, then reimport on another device after moving the Pokémon to a different box. Verify that the correct entry keeps its locks and notes and no duplicate appears.

### Missing Pokémon

When a complete import no longer contains a previously matched Pokémon, ask the player to mark it dead, mark it released or keep it in the tracker. Preserve its encounter history and notes in every case. Skip this prompt for recorded deaths and partial imports, including party-only reads.

**Check.** Import a party without the PC boxes and verify that boxed Pokémon trigger no prompts. Then import a complete save with one previously matched Pokémon missing. Mark it released and confirm that the encounter still counts on both devices.

## Offline changes

Compare both devices’ changes with the last shared version of the run. Merge independent tracker edits automatically and apply identical edits once. Ask the player to resolve incompatible changes. Keep both versions available until the choice is confirmed. When emulator files diverge, ask which file to use and never combine their bytes.

**Check.** Add a catch on desktop and a death note on an offline phone. Reconnect in either order and verify both changes appear once on both devices. If the devices assign different nicknames to the same Pokémon, preserve both choices for review.

## Deletion and recovery

Deleting a synced run hides it across devices as they reconnect. Keep the tracker and its associated cloud backup recoverable for seven days. Both count toward storage during that time. Restore them together, or let the player confirm permanent deletion sooner. At expiry, remove both from app storage. Never delete a local emulator file.

**Check.** Reconnect an offline device after deletion and again after expiry. It must never recreate the run automatically. Offer to save unsynced changes as a separate run. Verify restoration just before expiry and rejection once the seven days have elapsed.

## How imports work today

The [save importer](../src/data/save/reconcile.ts) preserves recorded deaths and death notes. It takes levels, moves, held items and party placement from the file. It can apply an older save over newer progress. A device can have the latest tracker data and still select an old file.

The [run store](../src/state/runStore.tsx) gives JSON imports fresh IDs. Cloud sync needs a way to recognize the same run on both devices.

## Implementation plan

Phases 1–4 can ship locally. Phase 4 and the server setup in phase 5 can proceed alongside the save work. Keep each phase independently testable, split changes into small commits and keep cloud features disabled in production until phase 10 passes.

### 1. Fix the editor after a second import

**Starts immediately.** Give each run one accepted save in browser memory. The tracker and editor should always agree on which bytes the player accepted.

- Add the [save guide](#finding-a-save-file) to both file pickers. Verify instructions for each launch combination. Ask a first-time player to find a file without coaching and compare the time with the five-minute baseline. Test a custom folder, incorrect OS suggestion and unlisted emulator.
- In [App](../src/App.tsx), separate the file being previewed from the active file. Stage the candidate bytes, name and optional file handle together. Leave the previous link untouched until acceptance.
- Have [SaveImportModal](../src/components/SaveImportModal.tsx) accept a changed file even when the tracker diff is empty. Publish the validated bytes and a new per-run revision. Ignore delayed results for superseded files or runs.
- Replace the editor’s once-per-run loader with a subscription to that revision. Invalidate obsolete previews, protect drafts and keep the existing check against the file on disk before writing. Apply editor identity changes once. Implement both export choices.

**Pass when** the [second import checks](#existing-bug-with-a-second-import) pass in the UI. Include failed writes and an emulator write during editing. Verify that downloading a separate copy leaves the active save unchanged.

### 2. Make save imports safe to repeat

**Needs phase 1.** Use one review process for manual imports, automatic reads and editor commits.

- Extend [run data](../src/types/run.ts) with stable encounter IDs, field locks, confirmed matches, release status and the last accepted save fingerprint. Migrate existing runs without regenerating run IDs. Validate old JSON exports, preserve the original on migration failure and test undo.
- In [reconciliation](../src/data/save/reconcile.ts), compare game, trainer, available save counters and playtime. Document which signals can be read for each generation. Treat conflicting evidence or apparent lost progress as a reason to review. Never infer progress from file time alone.
- Stage ambiguous matches, missing Pokémon and possible rollbacks in a single review. Apply decisions together. Keep a manual correction tied to the Pokémon through moves, evolutions and editor identity changes.

**Pass when** the [field lock](#manual-tracker-corrections), [matching](#matching-imported-pokémon) and [missing Pokémon](#missing-pokémon) checks pass. Include Gen 1–2 identity collisions, repeated files, wrong trainers, incomplete PC reads and a rollback that the player cancels.

### 3. Watch linked files when enabled

**Needs phases 1–2.** Add a per-run switch and visible status for local file monitoring. Keep it independent of sign-in and backup consent.

- Use [the file handle hook](../src/hooks/useSaveFileHandle.ts) to check the active link locally while the app is open. Recheck on focus. Stop on unlink, permission loss or run change. Offer reconnection and manual import where needed.
- Wait for stable reads, validate checksums where available and compare full-file hashes. Retry incomplete writes with a limit. Ignore bytes already handled by the editor. Coordinate tabs so a change produces one review and one accepted revision.
- While review is pending, preserve the draft and confirm that the candidate is still current before applying it. Never write a remote change directly to an emulator file.

**Pass when** a multi-step emulator write results in one import, a failed read leaves the current save intact, and a bag-only change refreshes the editor. Test disabled monitoring, two tabs, reload, permission loss and a browser without persistent file access.

### 4. Limit new runs to Gen 1–7

**Independent.** Add one eligibility rule to the [game catalog](../src/data/catalog.ts) and use it in the [new run dialog](../src/components/NewRunModal.tsx), search and creation handlers. Use the game’s base generation for ROM hacks. Retain Gen 8–9 data, code and existing run access.

**Pass when** an existing Gen 8 or 9 run opens and exports locally, neither generation can be selected for a new run, and supported hacks still appear. Verify cloud selection applies the same eligibility rule in phase 7.

### 5. Add the Worker API and D1 storage

**Can start alongside phase 1.** Extend [Wrangler configuration](../wrangler.jsonc) for a same-origin Worker under `/api/*`. Keep static assets on their current path. Exclude API and sign-in callbacks from the [offline navigation fallback](../vite.config.ts) and any response caching.

- Give local development, previews and production separate bindings, credentials and migrations. Update the [deployment workflow](../../.github/workflows/deploy.yml) so preview builds cannot write production data. Apply additive schema changes before deploying dependent code.
- In the main database store accounts, provider identities, sessions and runs. Index by owner and run ID. Store validated tracker JSON, revision, accepted file hash, deletion time and request IDs for safe retries. Keep binary files and quota counters in a separate database.
- Define authenticated routes for listing changes, reading a run, conditional updates, deletion, restoration and backup transfer. Derive the owner from the session. Reject stale revisions with HTTP 409 and return the current revision. Enforce payload limits and reject unauthorized access before serving data.

**Pass when** local migrations work on empty and populated databases, two updates based on the same revision cannot both win, and duplicate requests have one effect. Verify API failures never return the app HTML or private cached data. See [Worker routing](https://developers.cloudflare.com/workers/static-assets/routing/worker-script/).

### 6. Add Google, Discord and GitHub sign-in

**Needs phase 5.** Register separate callback URLs for trusted environments. Keep provider secrets in Worker secrets. Use maintained authorization libraries, minimal identity permissions and the [OAuth security recommendations](https://www.rfc-editor.org/rfc/rfc9700.html).

- Bind each sign-in attempt to the browser and provider. Verify the callback and provider identity server-side. Use short-lived, single-use state, PKCE where supported and nonce validation for OpenID Connect.
- Issue revocable sessions with Secure, HttpOnly, SameSite cookies. Protect state-changing requests against cross-site submissions. Require fresh authentication for linking or unlinking providers. Keep at least one sign-in method. Google, GitHub and Discord can all reuse an existing browser session without asking for credentials again, so verification confirms the linked identity, not a fresh password entry. See [provider requirements](auth-setup.md).
- On deliberate sign-out, warn before discarding unsynced edits or queued backups and clear only this account’s local data. Keep offline data on session expiry or remote revocation. Update the privacy notice to explain cloud storage, retention and local access.

**Pass when** each provider works on a trusted preview, linking opens the same runs and signing out revokes access. Test cancelled and replayed callbacks, duplicate provider links, matching emails across unrelated accounts and account switching with offline edits.

### 7. Sync tracker data and merge offline edits

**Needs phases 2, 4 and 6.** Add the first-sign-in selector, new-run reminder and per-run settings. Remember “Don’t show again” without changing the local default. Display local, pending, synced, review and failed states.

- Keep existing local runs available. Store each enrolled run’s last shared snapshot, current edits and pending requests in account-scoped IndexedDB so reloads and offline sessions survive. Reuse validation without the JSON importer’s fresh-ID behavior.
- Save locally first. Batch nearby edits and sync on sign-in, focus, reconnect or manual request. Retry transient failures with increasing delays. Avoid continuous server polling. Coordinate tabs and never replace a pending local edit with an incoming snapshot.
- Compare the last shared, local and remote versions. Keep a lock with its value and validate related changes together, especially party order, deaths and encounter identity. If the server revision advances during review, compare again. Offer recovery when a shared base is missing.

**Pass when** the [offline cases](#offline-changes) pass in two browser profiles. Include independent changes on the same Pokémon, conflicting identities, concurrent edits to party membership, interrupted uploads and a reload before reconnecting. Verify excluded runs never leave the browser.

### 8. Back up compressed emulator saves

**Needs phases 3 and 7.** Enable backups separately for each synced run. Keep automatic file monitoring optional. Include a storage meter, last successful backup time, download and remove actions.

- Compress the exact accepted file in the browser. Include the original filename, format, size, digest and associated save revision. Upload only changed bytes, including inventory-only edits. Keep an offline pending copy until acknowledged and flag local storage failures.
- Enforce the account and global limits on the server. Use a conditional write and [D1 transactional batch](https://developers.cloudflare.com/d1/worker-api/d1-database/) within the backup database to serialize quota accounting and replacement. Retain the prior backup on failure. Reject outdated retries using the last known backup revision.
- Treat the databases as separate. Compare the backup’s source hash with the accepted save hash before displaying it as current. If a transfer fails or files diverge, keep tracker sync available and show the last successful backup separately. Bound download expansion and verify the digest before offering the file.

**Pass when** representative Gen 1–7 saves, including emulator footers and supported hacks, round-trip byte for byte. Measure compression on early and late saves. Test exactly 2 MiB, one byte over, concurrent uploads, a stale retry, corrupted data, lost connectivity and global capacity exhaustion.

### 9. Add seven-day recovery and account controls

**Needs phases 7–8.** Add a recovery list with an expiry time, restore and confirmed permanent deletion. Provide controls for linked providers, sign-out, sync enrollment and backup storage.

- Use the server’s deletion time. Reject updates against deleted or missing runs and distinguish explicit creation from update. Offer unsynced work as a new run with a fresh ID. Stop local monitoring for deleted runs.
- Hide the backup with the run and continue counting its bytes. Enforce expiry on access even if cleanup is delayed. Run small scheduled cleanup batches and retry partial failures across databases. Prevent a cleanup retry from deleting a restored run.
- Keep “Remove backup” separate from “Delete run.” Explain the effect of each action on other devices. Preserve local emulator files.

**Pass when** the [recovery checks](#deletion-and-recovery) pass with a controlled clock. Include recovery just before expiry, deletion while offline, permanent removal, interrupted cleanup and quota reclamation exactly once.

### 10. Verify the free tier and release in stages

**Needs all earlier phases.** Run the existing app checks from the app directory with `bun run test`, `bun run typecheck` and `bun run build`. Add Worker integration tests with local D1 and browser tests covering two devices. Use synthetic fixtures or consented saves kept outside version control.

- Exercise one complete run from local creation through opt-in, file import, editor write, offline changes, backup download, deletion and restore. Compare the downloaded bytes and tracker history. Repeat with cloud services unavailable.
- Verify account isolation on every route, session expiry, request size limits, callback handling and protection against cross-site requests. Check that logs, caches and preview environments expose no private save data or credentials.
- Measure requests, CPU time, D1 rows read and written including indexes, and actual database size. Compare with [Workers Free limits](https://developers.cloudflare.com/workers/platform/limits/) and [D1 pricing](https://developers.cloudflare.com/d1/platform/pricing/). Budget across the account for 100,000 Worker requests, 5 million rows read and 100,000 rows written per day, plus 10 ms CPU per HTTP invocation. Separate databases still share daily quotas.
- Start with one backup database and a proposed 400 MB payload ceiling. This holds at most 190 full 2 MiB allowances before overhead. Monitor actual size and leave headroom for indexes and cleanup. A 4 GB pool would require multiple databases and separate capacity planning. Never assume compression savings or enable paid overages.
- Release the local fixes first, then test sign-in and tracker sync on an isolated preview. Enable backups last. Provide separate switches to pause backups or all cloud writes. Keep pending changes and local exports available during rollback. Keep migrations compatible with the previous release.

**Release gate.** Record measured capacity and test results. Block cloud rollout if cross-account access, lost edits, incorrect file restoration or quota failures remain unresolved. If backup storage alone cannot stay free, defer backups and ship validated tracker sync separately.

## Open questions

No open product questions remain. Verify the menu labels and save locations on each supported platform before publishing. Compression ratios and supported traffic remain measurements for release testing.
