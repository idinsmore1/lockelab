# LockeLab Authentication Setup (Google, Discord & GitHub)

This document explains how to configure OAuth 2.0 / OpenID Connect sign-in for LockeLab's Cloudflare Worker API (`app/worker/auth.ts`) across local development, isolated previews, and production.

## Security Defaults & Environment Isolation

- **Disabled by default without credentials.** A provider is only active when both its `*_CLIENT_ID` and `*_CLIENT_SECRET` Worker secrets are non-empty. If no provider credentials are configured, all sign-in, linking, unlinking, and callback endpoints fail closed (`503 auth_disabled`), `authenticate()` returns `null`, and `GET /api/auth/session` returns `{ "accountId": null, "providers": [] }`.
- **Master feature flags.** The main Worker also gates `/api/*` behind `CLOUD_ENABLED = "true"` in `app/wrangler.jsonc` (production turns it on only when the GitHub variables select the cloud deploy; see below). You can additionally set `AUTH_ENABLED = "false"` as an auth-only kill switch even while secrets remain stored.
- **Separate apps and secrets per environment.** Never reuse production OAuth client secrets or callback URLs in local development or branch previews. Register separate OAuth applications (or separate preview credentials) for local dev, preview, and production, and bind each environment to its own D1 database (`lockelab-db-preview` vs `lockelab-db`).
- **Minimal identity permissions & no email merging.** LockeLab never requests email or repository scopes and never stores email addresses, usernames, or provider access tokens. Accounts are keyed solely by each provider's stable user ID (`sub` for Google, numeric `id` for GitHub, snowflake `id` for Discord). Matching emails across unrelated accounts are never merged automatically.

---

## Callback URLs to Register

Each provider requires an exact registered callback URL per trusted environment:

| Environment | Origin example | Callback URL pattern |
| --- | --- | --- |
| Local dev (`wrangler dev` / Vite proxy) | `http://localhost:8787` or `http://localhost:5173` | `http://localhost:8787/api/auth/{google\|github\|discord}/callback` (or `:5173` via Vite's `/api` proxy) |
| Branch preview | `https://dev.lockelab.app` | `https://dev.lockelab.app/api/auth/{google\|github\|discord}/callback` |
| Test preview | `https://test.lockelab.app` | `https://test.lockelab.app/api/auth/{google\|github\|discord}/callback` |
| Production | `https://lockelab.app` | `https://lockelab.app/api/auth/{google\|github\|discord}/callback` |

Specifically, register these three paths on the matching host:

- `/api/auth/google/callback`
- `/api/auth/discord/callback`
- `/api/auth/github/callback`

---

## Provider Registration

### 1. Google (OpenID Connect + PKCE S256 + Nonce + JWKS)

1. Open [Google Cloud Console](https://console.cloud.google.com/) → **APIs & Services → Credentials** (and configure the OAuth consent screen if not yet configured).
2. Create an **OAuth client ID** of type **Web application** (use separate clients for local/preview vs production).
3. Under **Authorized redirect URIs**, add the exact `/api/auth/google/callback` URL for that environment.
4. No extra API scopes are required—LockeLab requests only `scope=openid` and verifies the signed ID token (`iss`, `aud`, `exp`, `iat`, `nonce`, `sub`, and JWS signature via Google's JWKS at `https://www.googleapis.com/oauth2/v3/certs`).
5. Save the Client ID and Client Secret as `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`.

### 2. Discord (OAuth 2.0 + PKCE S256)

1. Open the [Discord Developer Portal](https://discord.com/developers/applications) and create an application per environment (e.g. `LockeLab (Preview)` and `LockeLab`).
2. Go to **OAuth2 → General** and add the exact `/api/auth/discord/callback` URL under **Redirects**.
3. LockeLab requests only `scope=identify` and calls `GET https://discord.com/api/v10/users/@me` to read the stable numeric snowflake `id`.
4. Copy the Client ID and Client Secret into `DISCORD_CLIENT_ID` and `DISCORD_CLIENT_SECRET`.

### 3. GitHub (OAuth 2.0 + PKCE S256)

1. Open **GitHub Settings → Developer settings → OAuth Apps → New OAuth App**.
   - Create a separate [OAuth App](https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/creating-an-oauth-app) for each environment. For dev, use homepage `https://dev.lockelab.app` and callback `https://dev.lockelab.app/api/auth/github/callback`. Leave Device Flow off.
2. Set **Authorization callback URL** to the exact `/api/auth/github/callback` URL for that environment.
3. LockeLab intentionally omits `scope` (empty scope), which grants read-only access to the public profile at `GET https://api.github.com/user` to read the stable numeric `id` without email or repository access.
4. Generate a Client Secret and save both values as `GITHUB_CLIENT_ID` and `GITHUB_CLIENT_SECRET`.

---

## Worker Environment Variables & Secrets

Store all client secrets and the session pepper as Cloudflare Worker secrets—never commit them to `wrangler.jsonc` or git.

| Binding | Type | Required | Description |
| --- | --- | --- | --- |
| `DB` | D1 binding | Yes | Main D1 database. Apply all migrations through `0007_tracker_headroom.sql` before updating the Worker. |
| `CLOUD_ENABLED` | Var | Yes | Must be `"true"` in `wrangler.jsonc` / environment vars to enable `/api/*`. |
| `AUTH_ENABLED` | Var | Optional | Set `"false"` to disable auth routes independently while keeping secrets stored. |
| `APP_ORIGIN` | Var | Required on HTTPS unless allowlisted | Canonical trusted origin for this environment (e.g. `https://dev.lockelab.app`). |
| `AUTH_ALLOWED_ORIGINS` | Var | Optional | Comma-separated list of trusted origins (merged with `APP_ORIGIN` when set). |
| `SESSION_SECRET` | Secret | Required | Random 32+ byte secret used as an HMAC-SHA-256 pepper for stored session hashes. Rotating it immediately invalidates all active sessions. |
| `GOOGLE_CLIENT_ID` | Secret/Var | Per-provider | Google OAuth client ID. |
| `GOOGLE_CLIENT_SECRET` | Secret | Per-provider | Google OAuth client secret. |
| `DISCORD_CLIENT_ID` | Secret/Var | Per-provider | Discord OAuth client ID. |
| `DISCORD_CLIENT_SECRET` | Secret | Per-provider | Discord OAuth client secret. |
| `GITHUB_CLIENT_ID` | Secret/Var | Per-provider | GitHub OAuth App client ID. |
| `GITHUB_CLIENT_SECRET` | Secret | Per-provider | GitHub OAuth App client secret. |

### Setting Secrets in Cloudflare

For the named Worker Preview serving `dev.lockelab.app`, use `wrangler preview` with `--name dev`. The Wrangler environment `--env preview` targets a separate deployment. Check existing secret names before changing anything. Set `SESSION_SECRET` only on initial setup or intentional rotation.

```bash
cd app
bunx wrangler preview secret list --name dev
bunx wrangler preview secret put GITHUB_CLIENT_ID --name dev
bunx wrangler preview secret put GITHUB_CLIENT_SECRET --name dev
```

The `test` preview deploys with guest storage by default. Its Worker binds `lockelab-db-test` and `lockelab-backups-test` and applies migrations even in guest mode. To activate account features, first deploy the preview, then provision an independent `SESSION_SECRET` and all three pairs of OAuth credentials using the commands above with `--name test`. Use the test callbacks in the table. Set the GitHub Actions variable `LOCKELAB_TEST_CLOUD_ENABLED` to `true` and redeploy the `test` branch. The workflow checks the seven secret names before deploying the cloud build. Set the variable to `false` and redeploy to return to guest mode.

For a GitHub-only rollout, build the client with `VITE_CLOUD_ENABLED=true VITE_AUTH_PROVIDERS=github` and run the built app checks with `bun scripts/e2e_verify.ts --cloud --github-only`. The comma-separated list controls visible buttons. Omitting it shows all three providers. Credentials belong exclusively in Worker secrets. Set the preview Worker origin to `APP_ORIGIN=https://dev.lockelab.app` and use the same hostname for the entire sign-in flow.

### Production

Production is the `lockelab` Worker on `https://lockelab.app`, bound to `lockelab-db` and `lockelab-backups`. Its flags live in the top-level `vars` of `app/wrangler.jsonc`, and it serves only `https://lockelab.app` (`RESTRICT_TO_APP_ORIGIN`). Use production-only OAuth apps with the production callbacks above and a new `SESSION_SECRET`. Production secrets have no `--name`:

```bash
cd app
bunx wrangler secret list
bunx wrangler secret put SESSION_SECRET
bunx wrangler secret put GOOGLE_CLIENT_ID
# ...and the other five
```

`main` deploys the guest build until the `production` GitHub environment sets both `LOCKELAB_CLOUD_ENABLED` and `LOCKELAB_BACKUPS_ENABLED` to `true`. Then the workflow checks the seven secret names, applies both databases' migrations and deploys the Worker. The production `CLOUDFLARE_API_TOKEN` needs D1 Edit as well as Workers Scripts Edit. Set both variables back to `false` and redeploy `main` to return to guest mode. Both databases stay bound and retain their data. Users must opt in to emulator save backups separately.

### Local Development (`.dev.vars`)

Create an untracked `app/.dev.vars` file (gitignored by default in Wrangler projects; verify it is never committed):

```dotenv
CLOUD_ENABLED=true
WRITES_ENABLED=true
APP_ORIGIN=http://localhost:8787
SESSION_SECRET=replace-with-local-random-32-byte-secret
GOOGLE_CLIENT_ID=...
GOOGLE_CLIENT_SECRET=...
DISCORD_CLIENT_ID=...
DISCORD_CLIENT_SECRET=...
GITHUB_CLIENT_ID=...
GITHUB_CLIENT_SECRET=...
```

Apply local D1 migrations before starting `wrangler dev`:

```bash
cd app
bun run db:migrate:local
```

For remote preview/production environments, apply additive migrations **before** deploying code that depends on them:

```bash
cd app
bunx wrangler d1 migrations apply DB --remote --env preview
```

---

## Endpoint & Cookie Summary

- `GET /api/auth/session` → `200 { accountId: string | null, providers: string[], freshUntil?: number }` (`Cache-Control: no-store`).
- `POST /api/auth/logout-others` requires a matching `X-LockeLab-Account` header and authentication within ten minutes. It revokes all other sessions on this account. Tabs sharing the current cookie stay signed in. Other devices keep their offline data and must sign in again to sync.
- `POST /api/auth/logout` → revokes active session in D1, clears cookies (`Max-Age=0`), returns `200 { ok: true }` (or `303` on browser form navigation).
- `POST /api/auth/{google|github|discord}/login` → same-origin form `POST`, sets single-use browser-binding cookie (`__Host-lockelab_oauth` on HTTPS, `lockelab_oauth` on localhost HTTP), redirects `303` to provider authorize URL with PKCE `S256` (+ `nonce` for Google).
- `POST /api/auth/{google|github|discord}/link` → requires active session authenticated within the last **10 minutes** (`FRESH_AUTH_WINDOW_MS`); redirects `303` to provider authorize URL.
- `POST /api/auth/{google|github|discord}/unlink` → requires active session authenticated within the last **10 minutes** and atomically refuses to remove the account's last remaining sign-in method (`409 last_provider` / `auth_error=last_provider`). A successful unlink revokes all other sessions in the same transaction.
- `GET /api/auth/{google|github|discord}/callback` → atomically consumes single-use state bound to browser cookie + provider, verifies callback + token + identity server-side, rotates any prior session token on login, sets revocable session cookie (`__Host-lockelab_session`, `Secure; HttpOnly; SameSite=Lax; Path=/`, 30-day TTL), and redirects `303` back to validated same-origin `returnTo`.

## Account management

The client submits the current account ID with linking, unlinking, reauthentication and sign-out requests to prevent an old tab from changing a different account. The browser stores the last successful provider name locally for the sign-in hint. Signing out here clears this account’s offline data after warning about unsynced edits or queued backups. Expired and remotely revoked sessions keep their offline data.

After ten minutes the client offers a connected method for verification. `POST /api/auth/{provider}/reauth` verifies the original session and account, rotates the session and optionally starts the requested `linkProvider` flow. None of the three providers can be made to ask for credentials again: GitHub and Discord have no such option, and Google states that it "does not support Google Account reauth requests" (its `prompt` parameter accepts only `none`, `consent` and `select_account`, and the optional `auth_time` claim reports the last Google sign-in on that browser, which is unavailable by default). Verification therefore confirms the linked identity but not when the user last entered credentials. Unlinking, signing out other devices and account deletion require a separate confirmation after verification.

**Export synced runs** downloads active server revisions as an importable JSON bundle, including runs paused on the current device. Pending edits and emulator files are excluded. Use the local run export and individual backup downloads for those.

**Delete cloud account** requires a fresh login, the matching `X-LockeLab-Account` header and the exact JSON body `{"confirm":"DELETE"}` on `POST /api/account/delete`. It immediately invalidates all sessions and removes provider links. There is no seven-day recovery for account deletion. Bounded batches remove data in both databases. Scheduled cleanup continues interrupted work and performs a final sweep after one hour. Keep the scheduled trigger and both bindings enabled. Other devices may retain isolated offline data.

## Pre-Release Verification Checklist

1. **Disabled without credentials:** Deploy without provider secrets and verify `/api/auth/{provider}/login` returns `503` and `/api/auth/session` returns `{ accountId: null, providers: [] }`.
2. **Each provider works on trusted preview:** Sign in with Google, Discord, and GitHub separately on the preview origin.
3. **Account linking across devices:** Link GitHub and Discord to a Google account, then sign in through GitHub and Discord in clean browser profiles and confirm the same `accountId` and runs load without duplicates.
4. **Security edge cases:** Test cancelled consent (`auth_error=cancelled`), replayed callbacks, missing/mismatched browser cookie, duplicate provider link (`provider_already_linked`), linking an identity owned by another account (`identity_already_linked`), matching emails across two unlinked accounts (must stay separate), fresh-auth expiry before link/unlink (`reauth_required`), last-provider unlink rejection (`last_provider`), and sign-out revocation.
