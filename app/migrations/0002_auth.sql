-- LockeLab Phase 6: OAuth/OIDC provider identities, revocable sessions, and
-- single-use browser-bound authorization states.
-- Additive migration designed to run after the main worker's 0001 migration.

-- Main worker owns the accounts table; create a minimal fallback only if absent
-- so this migration can also be verified standalone against an empty database.
CREATE TABLE IF NOT EXISTS accounts (
  id TEXT PRIMARY KEY
);

-- Stable provider user IDs mapped to LockeLab accounts.
-- Never stores email addresses or provider tokens, preventing email-based merges.
-- PRIMARY KEY (provider, provider_user_id) prevents transferring or sharing an identity.
-- UNIQUE (account_id, provider) guarantees at most one identity per provider per account.
CREATE TABLE IF NOT EXISTS auth_identities (
  provider TEXT NOT NULL CHECK (provider IN ('google', 'github', 'discord')),
  provider_user_id TEXT NOT NULL CHECK (length(provider_user_id) BETWEEN 1 AND 255),
  account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL CHECK (created_at > 0),
  PRIMARY KEY (provider, provider_user_id),
  UNIQUE (account_id, provider)
);

CREATE INDEX IF NOT EXISTS idx_auth_identities_account
  ON auth_identities (account_id);

-- Revocable server-side sessions (stores SHA-256 hex digest of the cookie token only).
-- authenticated_at tracks the last interactive sign-in for fresh-auth link/unlink checks
-- independently of last_seen_at activity updates.
CREATE TABLE IF NOT EXISTS auth_sessions (
  token_hash TEXT PRIMARY KEY CHECK (length(token_hash) = 64),
  account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL CHECK (created_at > 0),
  authenticated_at INTEGER NOT NULL CHECK (authenticated_at > 0),
  last_seen_at INTEGER NOT NULL CHECK (last_seen_at > 0),
  expires_at INTEGER NOT NULL CHECK (expires_at > created_at),
  revoked_at INTEGER
);

CREATE INDEX IF NOT EXISTS idx_auth_sessions_account
  ON auth_sessions (account_id);

CREATE INDEX IF NOT EXISTS idx_auth_sessions_expires
  ON auth_sessions (expires_at);

-- Short-lived, single-use OAuth/OIDC authorization attempts bound to a browser cookie,
-- provider, intent ('login' or 'link'), PKCE code_verifier, and (for Google OIDC) nonce.
CREATE TABLE IF NOT EXISTS auth_oauth_states (
  state_hash TEXT PRIMARY KEY CHECK (length(state_hash) = 64),
  browser_binding_hash TEXT NOT NULL CHECK (length(browser_binding_hash) = 64),
  provider TEXT NOT NULL CHECK (provider IN ('google', 'github', 'discord')),
  intent TEXT NOT NULL CHECK (intent IN ('login', 'link')),
  account_id TEXT REFERENCES accounts(id) ON DELETE CASCADE,
  code_verifier TEXT NOT NULL CHECK (length(code_verifier) BETWEEN 43 AND 128),
  nonce TEXT,
  return_to TEXT NOT NULL CHECK (length(return_to) BETWEEN 1 AND 512),
  created_at INTEGER NOT NULL CHECK (created_at > 0),
  expires_at INTEGER NOT NULL CHECK (expires_at > created_at),
  CHECK ((intent = 'login' AND account_id IS NULL) OR (intent = 'link' AND account_id IS NOT NULL)),
  CHECK ((provider = 'google' AND nonce IS NOT NULL AND length(nonce) BETWEEN 16 AND 256) OR (provider <> 'google'))
);

CREATE INDEX IF NOT EXISTS idx_auth_oauth_states_expires
  ON auth_oauth_states (expires_at);
