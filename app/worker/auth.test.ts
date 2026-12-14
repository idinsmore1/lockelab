import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import {
  FRESH_AUTH_WINDOW_MS,
  OAUTH_STATE_TTL_MS,
  SESSION_TTL_MS,
  authenticate,
  authenticateFresh,
  handleAuth,
  type AuthProvider,
  type AuthRuntimeOptions,
} from "./auth";
import { createWorker } from "./handler";
import type { Env } from "./types";

const migrations = path.resolve(import.meta.dirname, "../migrations");
const schema = readdirSync(migrations)
  .filter(name => name.endsWith(".sql"))
  .sort()
  .map(name => readFileSync(path.join(migrations, name), "utf8"))
  .join("\n");

interface FakeD1Meta {
  changes: number;
}

interface FakeD1Result<T = Record<string, unknown>> {
  results: T[];
  success: boolean;
  meta: FakeD1Meta;
}

class FakeD1PreparedStatement {
  private readonly db: DatabaseSync;
  private readonly sql: string;
  private readonly params: unknown[];

  constructor(db: DatabaseSync, sql: string, params: unknown[] = []) {
    this.db = db;
    this.sql = sql;
    this.params = params;
  }

  bind(...values: unknown[]): FakeD1PreparedStatement {
    return new FakeD1PreparedStatement(this.db, this.sql, values);
  }

  _executeSync<T = Record<string, unknown>>(): FakeD1Result<T> {
    const stmt = this.db.prepare(this.sql);
    const trimmed = this.sql.trimStart().toUpperCase();
    const bound = this.params.map((v) =>
      v instanceof ArrayBuffer ? new Uint8Array(v) : v,
    ) as Parameters<typeof stmt.all>;

    if (trimmed.startsWith("SELECT") || /\bRETURNING\b/i.test(this.sql)) {
      const rows = stmt.all(...bound) as T[];
      return {
        results: rows,
        success: true,
        meta: { changes: trimmed.startsWith("SELECT") ? 0 : rows.length },
      };
    }

    const info = stmt.run(...bound);
    return {
      results: [],
      success: true,
      meta: { changes: Number(info.changes ?? 0) },
    };
  }

  async all<T = Record<string, unknown>>(): Promise<FakeD1Result<T>> {
    return this._executeSync<T>();
  }

  async first<T = Record<string, unknown>>(): Promise<T | null> {
    const res = this._executeSync<T>();
    return res.results.length > 0 ? res.results[0] : null;
  }

  async run(): Promise<FakeD1Result> {
    return this._executeSync();
  }
}

class FakeD1Database {
  readonly sqlite: DatabaseSync;

  constructor() {
    this.sqlite = new DatabaseSync(":memory:");
    this.sqlite.exec("PRAGMA foreign_keys = ON;");
    this.sqlite.exec(schema);
  }

  prepare(sql: string): FakeD1PreparedStatement {
    return new FakeD1PreparedStatement(this.sqlite, sql);
  }

  async batch<T = Record<string, unknown>>(
    statements: FakeD1PreparedStatement[],
  ): Promise<FakeD1Result<T>[]> {
    this.sqlite.exec("BEGIN IMMEDIATE");
    try {
      const results: FakeD1Result<T>[] = [];
      for (const stmt of statements) {
        results.push(stmt._executeSync<T>());
      }
      this.sqlite.exec("COMMIT");
      return results;
    } catch (error) {
      this.sqlite.exec("ROLLBACK");
      throw error;
    }
  }
}

function base64UrlEncode(input: Uint8Array | string): string {
  const bytes = typeof input === "string" ? new TextEncoder().encode(input) : input;
  return Buffer.from(bytes)
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
}

async function computePkceChallenge(verifier: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
  return base64UrlEncode(new Uint8Array(digest));
}

async function createRsaSigningFixture(kid = "test-google-key-1") {
  const keyPair = await crypto.subtle.generateKey(
    {
      name: "RSASSA-PKCS1-v1_5",
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: "SHA-256",
    },
    true,
    ["sign", "verify"],
  );
  const publicJwk = (await crypto.subtle.exportKey("jwk", keyPair.publicKey)) as Record<
    string,
    unknown
  >;
  publicJwk.kid = kid;
  publicJwk.use = "sig";
  publicJwk.alg = "RS256";

  async function signJwt(payload: Record<string, unknown>, signingKey = keyPair.privateKey) {
    const header = { alg: "RS256", typ: "JWT", kid };
    const encodedHeader = base64UrlEncode(JSON.stringify(header));
    const encodedPayload = base64UrlEncode(JSON.stringify(payload));
    const signingInput = new TextEncoder().encode(`${encodedHeader}.${encodedPayload}`);
    const signature = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", signingKey, signingInput);
    return `${encodedHeader}.${encodedPayload}.${base64UrlEncode(new Uint8Array(signature))}`;
  }

  return { keyPair, jwks: { keys: [publicJwk] }, signJwt };
}

function getSetCookies(response: Response): string[] {
  const headers = response.headers as Headers & { getSetCookie?: () => string[] };
  if (typeof headers.getSetCookie === "function") {
    return headers.getSetCookie();
  }
  const combined = response.headers.get("set-cookie");
  return combined ? [combined] : [];
}

class CookieJar {
  private readonly cookies = new Map<string, string>();

  absorb(response: Response): void {
    for (const raw of getSetCookies(response)) {
      const parts = raw.split(";").map((p) => p.trim());
      const [nameVal, ...attrs] = parts;
      const eq = nameVal.indexOf("=");
      if (eq <= 0) continue;
      const name = nameVal.slice(0, eq);
      const val = nameVal.slice(eq + 1);
      const maxAgeAttr = attrs.find((a) => a.toLowerCase().startsWith("max-age="));
      const maxAge = maxAgeAttr ? Number(maxAgeAttr.slice("max-age=".length)) : null;
      if (maxAge !== null && maxAge <= 0) {
        this.cookies.delete(name);
      } else {
        this.cookies.set(name, val);
      }
    }
  }

  get(name: string): string | undefined {
    return this.cookies.get(name);
  }

  header(): string {
    return [...this.cookies.entries()].map(([k, v]) => `${k}=${v}`).join("; ");
  }
}

const ORIGIN = "https://lockelab.example.com";

function makeEnv(db: FakeD1Database, overrides: Partial<Env> = {}): Env {
  return {
    DB: db as unknown as D1Database,
    BACKUPS: {} as D1Database,
    ASSETS: {} as Fetcher,
    CLOUD_ENABLED: "true",
    APP_ORIGIN: ORIGIN,
    SESSION_SECRET: "test-session-pepper-secret",
    GOOGLE_CLIENT_ID: "google-client-id",
    GOOGLE_CLIENT_SECRET: "google-client-secret",
    GITHUB_CLIENT_ID: "github-client-id",
    GITHUB_CLIENT_SECRET: "github-client-secret",
    DISCORD_CLIENT_ID: "discord-client-id",
    DISCORD_CLIENT_SECRET: "discord-client-secret",
    ...overrides,
  };
}

interface MockProviderBehavior {
  googleSub?: string;
  googleEmail?: string;
  googleNonceOverride?: string;
  googleTamperSignature?: boolean;
  githubId?: number;
  githubEmail?: string;
  discordId?: string;
  discordEmail?: string;
  capturedTokenRequests?: Array<{ url: string; params: URLSearchParams }>;
}

async function createMockProviderFetch(
  behavior: MockProviderBehavior,
  getNow: () => number,
) {
  const rsa = await createRsaSigningFixture();
  const wrongKey = await createRsaSigningFixture("wrong-key");
  const jwksCache = {};

  const mockFetch: typeof fetch = async (input, init) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;

    if (url === "https://www.googleapis.com/oauth2/v3/certs") {
      return new Response(JSON.stringify(rsa.jwks), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }

    if (url === "https://oauth2.googleapis.com/token") {
      const bodyStr =
        init?.body instanceof URLSearchParams
          ? init.body.toString()
          : typeof init?.body === "string"
            ? init.body
            : "";
      const params = new URLSearchParams(bodyStr);
      behavior.capturedTokenRequests?.push({ url, params });

      const code = params.get("code") ?? "";
      const expectedNonce = behavior.googleNonceOverride ?? code.split(":nonce:")[1] ?? "missing";
      const nowSec = Math.floor(getNow() / 1000);
      const idToken = await rsa.signJwt(
        {
          iss: "https://accounts.google.com",
          sub: behavior.googleSub ?? "google-user-1001",
          aud: "google-client-id",
          iat: nowSec - 5,
          exp: nowSec + 300,
          nonce: expectedNonce,
          ...(behavior.googleEmail ? { email: behavior.googleEmail } : {}),
        },
        behavior.googleTamperSignature ? wrongKey.keyPair.privateKey : rsa.keyPair.privateKey,
      );

      return new Response(
        JSON.stringify({
          access_token: "google-access-token",
          token_type: "Bearer",
          expires_in: 3600,
          id_token: idToken,
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }

    if (url === "https://github.com/login/oauth/access_token") {
      const bodyStr =
        init?.body instanceof URLSearchParams
          ? init.body.toString()
          : typeof init?.body === "string"
            ? init.body
            : "";
      const params = new URLSearchParams(bodyStr);
      behavior.capturedTokenRequests?.push({ url, params });
      return new Response(
        JSON.stringify({
          access_token: "github-access-token",
          token_type: "bearer",
          scope: "",
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }

    if (url === "https://api.github.com/user") {
      const auth = new Headers(init?.headers).get("authorization");
      const ua = new Headers(init?.headers).get("user-agent");
      if (auth !== "Bearer github-access-token" || !ua) {
        return new Response(JSON.stringify({ message: "Unauthorized" }), { status: 401 });
      }
      return new Response(
        JSON.stringify({
          id: behavior.githubId ?? 424242,
          login: "octocat",
          ...(behavior.githubEmail ? { email: behavior.githubEmail } : {}),
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }

    if (url === "https://discord.com/api/oauth2/token") {
      const bodyStr =
        init?.body instanceof URLSearchParams
          ? init.body.toString()
          : typeof init?.body === "string"
            ? init.body
            : "";
      const params = new URLSearchParams(bodyStr);
      behavior.capturedTokenRequests?.push({ url, params });
      return new Response(
        JSON.stringify({
          access_token: "discord-access-token",
          token_type: "Bearer",
          expires_in: 604800,
          scope: "identify",
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }

    if (url === "https://discord.com/api/v10/users/@me") {
      const auth = new Headers(init?.headers).get("authorization");
      if (auth !== "Bearer discord-access-token") {
        return new Response(JSON.stringify({ message: "401: Unauthorized" }), { status: 401 });
      }
      return new Response(
        JSON.stringify({
          id: behavior.discordId ?? "987654321098765432",
          username: "trainer",
          ...(behavior.discordEmail ? { email: behavior.discordEmail } : {}),
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }

    throw new Error(`Unexpected upstream fetch URL in test: ${url}`);
  };

  return { mockFetch, jwksCache };
}

async function runOAuthFlow(params: {
  env: Env;
  jar: CookieJar;
  provider: AuthProvider;
  action: "login" | "link" | "reauth";
  options: AuthRuntimeOptions;
  returnTo?: string;
  linkProvider?: string;
  origin?: string;
  secFetchMode?: string;
  githubIssuer?: string;
}) {
  const origin = params.origin ?? ORIGIN;
  const formParams = new URLSearchParams();
  if (params.returnTo !== undefined) {
    formParams.set("returnTo", params.returnTo);
  }
  if (params.linkProvider !== undefined) {
    formParams.set("linkProvider", params.linkProvider);
  }
  const formBody = [...formParams.keys()].length > 0 ? formParams.toString() : undefined;
  const startHeaders = new Headers({
    Origin: origin,
    "Sec-Fetch-Site": "same-origin",
  });
  if (params.secFetchMode) {
    startHeaders.set("Sec-Fetch-Mode", params.secFetchMode);
  }
  if (formBody) {
    startHeaders.set("Content-Type", "application/x-www-form-urlencoded");
  }
  const cookieHeader = params.jar.header();
  if (cookieHeader) {
    startHeaders.set("Cookie", cookieHeader);
  }

  const startRes = await handleAuth(
    new Request(`${origin}/api/auth/${params.provider}/${params.action}`, {
      method: "POST",
      headers: startHeaders,
      body: formBody,
    }),
    params.env,
    params.options,
  );
  params.jar.absorb(startRes);
  if (startRes.status !== 303) {
    return { startRes, callbackRes: null, authUrl: null };
  }

  const location = startRes.headers.get("Location");
  expect(location).toBeTruthy();
  const authUrl = new URL(location!);
  const state = authUrl.searchParams.get("state")!;
  const nonce = authUrl.searchParams.get("nonce");
  const code = nonce ? `auth-code-123:nonce:${nonce}` : "auth-code-123";

  const callbackUrl = new URL(`${origin}/api/auth/${params.provider}/callback`);
  callbackUrl.searchParams.set("code", code);
  callbackUrl.searchParams.set("state", state);
  if (params.provider === "google") {
    callbackUrl.searchParams.set("iss", "https://accounts.google.com");
  } else if (params.provider === "github") {
    callbackUrl.searchParams.set("iss", params.githubIssuer ?? "https://github.com/login/oauth");
  } else if (params.provider === "discord") {
    callbackUrl.searchParams.set("iss", "https://discord.com");
  }

  const cbHeaders = new Headers();
  if (params.secFetchMode) {
    cbHeaders.set("Sec-Fetch-Mode", params.secFetchMode);
  }
  const cbCookie = params.jar.header();
  if (cbCookie) {
    cbHeaders.set("Cookie", cbCookie);
  }

  const callbackRes = await handleAuth(
    new Request(callbackUrl.toString(), { method: "GET", headers: cbHeaders }),
    params.env,
    params.options,
  );
  params.jar.absorb(callbackRes);

  return { startRes, callbackRes, authUrl };
}

async function signedInDevices() {
  const db = new FakeD1Database();
  const env = makeEnv(db);
  const now = () => 1_770_000_000_000;
  const { mockFetch, jwksCache } = await createMockProviderFetch({}, now);
  const options = { fetch: mockFetch, now, jwksCache };
  const caller = new CookieJar(), discord = new CookieJar(), github = new CookieJar(), other = new CookieJar();
  const account = (jar: CookieJar) => authenticate(
    new Request(ORIGIN, { headers: { Cookie: jar.header() } }), env, options,
  );
  await runOAuthFlow({ env, jar: caller, provider: "github", action: "login", options });
  await runOAuthFlow({ env, jar: caller, provider: "discord", action: "link", options });
  await runOAuthFlow({ env, jar: discord, provider: "discord", action: "login", options });
  await runOAuthFlow({ env, jar: github, provider: "github", action: "login", options });
  await runOAuthFlow({ env, jar: other, provider: "google", action: "login", options });
  const accountId = (await account(caller))!;
  expect(accountId).toBeTruthy();
  expect(await account(discord)).toBe(accountId);
  expect(await account(github)).toBe(accountId);
  const otherId = await account(other);
  expect(otherId).toBeTruthy();
  expect(otherId).not.toBe(accountId);
  return { db, env, options, caller, discord, github, other, account, accountId, otherId };
}

describe("Phase 6 worker authentication", () => {
  it("requires the current account, same origin and recent sign-in to sign out elsewhere", async () => {
    const { env, options, caller, discord, github, other, account, accountId, otherId } = await signedInDevices();
    const logoutOthers = (headers: Record<string, string>, age = 0, method = "POST") => handleAuth(
      new Request(ORIGIN + "/api/auth/logout-others", {
        method, headers: { Origin: ORIGIN, Cookie: caller.header(), ...headers },
      }), env, { ...options, now: () => options.now() + age },
    );
    const pinned = { "X-LockeLab-Account": accountId };
    expect((await logoutOthers(pinned, 0, "GET")).status).toBe(405);
    expect((await logoutOthers({})).status).toBe(400);
    expect((await logoutOthers({ ...pinned, Origin: "https://other.example" })).status).toBe(403);
    expect((await logoutOthers({ ...pinned, Cookie: "" })).status).toBe(401);
    expect((await logoutOthers({ "X-LockeLab-Account": otherId! })).status).toBe(401);
    const stale = await logoutOthers(pinned, FRESH_AUTH_WINDOW_MS + 1);
    expect(stale.status).toBe(403);
    expect(await stale.json()).toEqual({ error: "reauth_required" });
    expect(await account(discord)).toBe(accountId);
    expect(await account(github)).toBe(accountId);
    expect(await (await logoutOthers(pinned)).json()).toEqual({ ok: true });
    expect(await account(caller)).toBe(accountId);
    expect(await account(discord)).toBeNull();
    expect(await account(github)).toBeNull();
    expect(await account(other)).toBe(otherId);
  });

  it("unlinks and revokes every other session of just this account in one transaction", async () => {
    const { db, env, options, caller, discord, github, other, account, accountId, otherId } = await signedInDevices();
    const unlink = () => handleAuth(new Request(ORIGIN + "/api/auth/discord/unlink", {
      method: "POST", headers: { Origin: ORIGIN, Cookie: caller.header() },
      body: new URLSearchParams({ accountId }),
    }), env, options);

    db.sqlite.exec(`CREATE TRIGGER fail_revoke BEFORE UPDATE OF revoked_at ON auth_sessions
      BEGIN SELECT RAISE(ABORT, 'revocation failed'); END`);
    await expect(unlink()).rejects.toThrow("revocation failed");
    db.sqlite.exec("DROP TRIGGER fail_revoke");
    expect((await unlink()).status).toBe(303);
    expect(await account(caller)).toBe(accountId);
    expect(await account(discord)).toBeNull();
    expect(await account(github)).toBeNull();
    expect(await account(other)).toBe(otherId);
  });

  it("signs nobody out when a concurrent unlink leaves this provider as the last one", async () => {
    const { db, env, options, caller, discord, github, account, accountId } = await signedInDevices();
    // Another request removes the other providers after this one passed its checks but before its batch.
    const batch = db.batch.bind(db);
    db.batch = async (statements: Parameters<typeof batch>[0]) => {
      db.sqlite.prepare("DELETE FROM auth_identities WHERE account_id = ? AND provider <> 'discord'").run(accountId);
      return batch(statements);
    };
    const response = await handleAuth(new Request(ORIGIN + "/api/auth/discord/unlink", {
      method: "POST", headers: { Origin: ORIGIN, Cookie: caller.header(), Accept: "application/json" },
      body: new URLSearchParams({ accountId }),
    }), env, options);
    expect(response.status).toBe(409);
    expect(await account(caller)).toBe(accountId);
    expect(await account(discord)).toBe(accountId);
    expect(await account(github)).toBe(accountId);
  });

  it("stays completely disabled when provider credentials are missing or auth is disabled", async () => {
    const db = new FakeD1Database();
    const noCredsEnv = makeEnv(db, {
      GOOGLE_CLIENT_ID: undefined,
      GOOGLE_CLIENT_SECRET: undefined,
      GITHUB_CLIENT_ID: undefined,
      GITHUB_CLIENT_SECRET: undefined,
      DISCORD_CLIENT_ID: undefined,
      DISCORD_CLIENT_SECRET: undefined,
    });

    const sessionRes = await handleAuth(
      new Request(`${ORIGIN}/api/auth/session`, { method: "GET" }),
      noCredsEnv,
    );
    expect(sessionRes.status).toBe(200);
    expect(sessionRes.headers.get("Cache-Control")).toBe("no-store");
    expect(await sessionRes.json()).toEqual({ accountId: null, providers: [] });

    for (const provider of ["google", "github", "discord"] as const) {
      const loginRes = await handleAuth(
        new Request(`${ORIGIN}/api/auth/${provider}/login`, {
          method: "POST",
          headers: { Origin: ORIGIN, "Sec-Fetch-Site": "same-origin" },
        }),
        noCredsEnv,
      );
      expect(loginRes.status).toBe(503);
      expect(await loginRes.json()).toEqual({ error: "auth_disabled" });
    }

    // Partial credential (client ID without secret) must still keep the provider disabled.
    const partialEnv = makeEnv(db, {
      GOOGLE_CLIENT_ID: "only-id",
      GOOGLE_CLIENT_SECRET: "   ",
      GITHUB_CLIENT_ID: undefined,
      GITHUB_CLIENT_SECRET: undefined,
      DISCORD_CLIENT_ID: undefined,
      DISCORD_CLIENT_SECRET: undefined,
    });
    const partialRes = await handleAuth(
      new Request(`${ORIGIN}/api/auth/google/login`, {
        method: "POST",
        headers: { Origin: ORIGIN, "Sec-Fetch-Site": "same-origin" },
      }),
      partialEnv,
    );
    expect(partialRes.status).toBe(503);

    // Explicit AUTH_ENABLED=false disables auth even with full credentials present.
    const killSwitchEnv = makeEnv(db, { AUTH_ENABLED: "false" });
    const killRes = await handleAuth(
      new Request(`${ORIGIN}/api/auth/google/login`, {
        method: "POST",
        headers: { Origin: ORIGIN, "Sec-Fetch-Site": "same-origin" },
      }),
      killSwitchEnv,
    );
    expect(killRes.status).toBe(503);

    const authId = await authenticate(
      new Request(`${ORIGIN}/api/runs`, {
        headers: { Cookie: "__Host-lockelab_session=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa" },
      }),
      noCredsEnv,
    );
    expect(authId).toBeNull();
  });

  it("completes Google OIDC sign-in with PKCE S256, minimal openid scope, nonce, and JWKS signature verification", async () => {
    const db = new FakeD1Database();
    const env = makeEnv(db);
    let now = 1_770_000_000_000;
    const capturedTokenRequests: Array<{ url: string; params: URLSearchParams }> = [];
    const { mockFetch, jwksCache } = await createMockProviderFetch(
      { googleSub: "google-sub-001", capturedTokenRequests },
      () => now,
    );
    const options: AuthRuntimeOptions = { fetch: mockFetch, now: () => now, jwksCache };
    const jar = new CookieJar();

    const { startRes, callbackRes, authUrl } = await runOAuthFlow({
      env,
      jar,
      provider: "google",
      action: "login",
      options,
      returnTo: "/?tab=settings",
    });

    expect(startRes.status).toBe(303);
    expect(authUrl?.origin).toBe("https://accounts.google.com");
    expect(authUrl?.searchParams.get("scope")).toBe("openid");
    expect(authUrl?.searchParams.get("code_challenge_method")).toBe("S256");
    expect(authUrl?.searchParams.get("nonce")).toBeTruthy();

    const startCookies = getSetCookies(startRes);
    expect(startCookies.some((c) => c.startsWith("__Host-lockelab_oauth="))).toBe(true);
    expect(startCookies.some((c) => c.includes("HttpOnly") && c.includes("Secure") && c.includes("SameSite=Lax"))).toBe(true);

    // Verify PKCE code_verifier matches code_challenge
    expect(capturedTokenRequests).toHaveLength(1);
    const verifier = capturedTokenRequests[0].params.get("code_verifier")!;
    expect(await computePkceChallenge(verifier)).toBe(authUrl?.searchParams.get("code_challenge"));

    expect(callbackRes?.status).toBe(303);
    expect(callbackRes?.headers.get("Location")).toBe(
      `${ORIGIN}/?tab=settings&auth_status=signed_in&provider=google`,
    );
    expect(callbackRes?.headers.get("Cache-Control")).toBe("no-store");
    expect(callbackRes?.headers.get("Referrer-Policy")).toBe("no-referrer");

    // OAuth binding cookie cleared, session cookie issued with Secure + HttpOnly + SameSite=Lax
    expect(jar.get("__Host-lockelab_oauth")).toBeUndefined();
    const sessionToken = jar.get("__Host-lockelab_session");
    expect(sessionToken).toBeTruthy();

    // Raw session token must never be stored in D1
    const storedSessions = db.sqlite.prepare("SELECT token_hash, account_id FROM auth_sessions").all() as Array<{
      token_hash: string;
      account_id: string;
    }>;
    expect(storedSessions).toHaveLength(1);
    expect(storedSessions[0].token_hash).not.toBe(sessionToken);

    // Session endpoint and authenticate() resolve the same account
    const sessionRes = await handleAuth(
      new Request(`${ORIGIN}/api/auth/session`, {
        headers: { Cookie: jar.header() },
      }),
      env,
      options,
    );
    expect(sessionRes.status).toBe(200);
    const sessionData = (await sessionRes.json()) as {
      accountId: string;
      providers: string[];
      freshUntil: number;
    };
    expect(sessionData.accountId).toBe(storedSessions[0].account_id);
    expect(sessionData.providers).toEqual(["google"]);
    expect(sessionData.freshUntil).toBe(now + FRESH_AUTH_WINDOW_MS);

    const authedAccountId = await authenticate(
      new Request(`${ORIGIN}/api/runs`, { headers: { Cookie: jar.header() } }),
      env,
      options,
    );
    expect(authedAccountId).toBe(sessionData.accountId);
  });

  it("rejects Google OIDC callbacks with tampered signature, mismatched nonce, or mismatched iss", async () => {
    const db = new FakeD1Database();
    const env = makeEnv(db);
    const now = 1_770_000_000_000;

    // 1. Tampered JWS signature
    const badSig = await createMockProviderFetch(
      { googleSub: "google-sub-tampered", googleTamperSignature: true },
      () => now,
    );
    const res1 = await runOAuthFlow({
      env,
      jar: new CookieJar(),
      provider: "google",
      action: "login",
      options: { fetch: badSig.mockFetch, now: () => now, jwksCache: badSig.jwksCache },
    });
    expect(res1.callbackRes?.status).toBe(502);
    expect(await res1.callbackRes?.json()).toEqual({ error: "identity_verification_failed" });

    // 2. Mismatched nonce
    const badNonce = await createMockProviderFetch(
      { googleSub: "google-sub-nonce", googleNonceOverride: "wrong-nonce-value" },
      () => now,
    );
    const res2 = await runOAuthFlow({
      env,
      jar: new CookieJar(),
      provider: "google",
      action: "login",
      options: { fetch: badNonce.mockFetch, now: () => now, jwksCache: badNonce.jwksCache },
    });
    expect(res2.callbackRes?.status).toBe(502);
    expect(await res2.callbackRes?.json()).toEqual({ error: "token_exchange_failed" });

    // 3. Wrong iss parameter (RFC 9207 mix-up protection)
    const good = await createMockProviderFetch({ googleSub: "google-sub-iss" }, () => now);
    const jar = new CookieJar();
    const startRes = await handleAuth(
      new Request(`${ORIGIN}/api/auth/google/login`, {
        method: "POST",
        headers: { Origin: ORIGIN, "Sec-Fetch-Site": "same-origin" },
      }),
      env,
      { fetch: good.mockFetch, now: () => now, jwksCache: good.jwksCache },
    );
    jar.absorb(startRes);
    const state = new URL(startRes.headers.get("Location")!).searchParams.get("state")!;
    const badIssRes = await handleAuth(
      new Request(
        `${ORIGIN}/api/auth/google/callback?code=abc&state=${state}&iss=https://evil.example.com`,
        { headers: { Cookie: jar.header() } },
      ),
      env,
      { fetch: good.mockFetch, now: () => now, jwksCache: good.jwksCache },
    );
    expect(badIssRes.status).toBe(400);
    expect(await badIssRes.json()).toEqual({ error: "invalid_callback" });
  });

  it.each([
    ["incorrect_client_credentials", "github_credentials"],
    ["redirect_uri_mismatch", "github_callback"],
    ["bad_verification_code", "github_code"],
    ["untrusted-error", "token_exchange_failed"],
  ])("reports only safe GitHub callback errors for %s", async (error, expected) => {
    const { callbackRes } = await runOAuthFlow({
      env: makeEnv(new FakeD1Database()), jar: new CookieJar(), provider: "github",
      action: "login", secFetchMode: "navigate",
      options: { fetch: async () => Response.json({ error, error_description: "private details" }) },
    });
    expect(callbackRes?.headers.get("Location")).toBe(`${ORIGIN}/?auth_error=${expected}`);
    expect(callbackRes?.headers.get("Set-Cookie")).not.toContain("lockelab_session=");
  });

  it("rejects a mismatched GitHub issuer before sending the authorization code", async () => {
    let requests = 0;
    const { callbackRes } = await runOAuthFlow({
      env: makeEnv(new FakeD1Database()), jar: new CookieJar(), provider: "github",
      action: "login", githubIssuer: "https://github.com",
      options: { fetch: async () => { requests++; throw new Error("Unexpected provider request"); } },
    });
    expect(callbackRes?.status).toBe(400);
    expect(await callbackRes?.json()).toEqual({ error: "invalid_callback" });
    expect(requests).toBe(0);
  });

  it("completes GitHub and Discord OAuth 2.0 sign-in with PKCE and minimal scopes", async () => {
    const db = new FakeD1Database();
    const env = makeEnv(db);
    const now = 1_770_000_000_000;
    const capturedTokenRequests: Array<{ url: string; params: URLSearchParams }> = [];
    const { mockFetch, jwksCache } = await createMockProviderFetch(
      { githubId: 9001, discordId: "123456789012345678", capturedTokenRequests },
      () => now,
    );
    const options: AuthRuntimeOptions = { fetch: mockFetch, now: () => now, jwksCache };

    // GitHub: no extra scope requested
    const ghJar = new CookieJar();
    const gh = await runOAuthFlow({ env, jar: ghJar, provider: "github", action: "login", options });
    expect(gh.authUrl?.searchParams.has("scope")).toBe(false);
    expect(gh.authUrl?.searchParams.get("code_challenge_method")).toBe("S256");
    expect(gh.callbackRes?.status).toBe(303);
    expect(gh.callbackRes?.headers.get("Location")).toBe(
      `${ORIGIN}/?auth_status=signed_in&provider=github`,
    );
    const ghAccount = await authenticate(
      new Request(`${ORIGIN}/api/runs`, { headers: { Cookie: ghJar.header() } }),
      env,
      options,
    );
    expect(ghAccount).toBeTruthy();

    // Discord: minimal `identify` scope only
    const dcJar = new CookieJar();
    const dc = await runOAuthFlow({ env, jar: dcJar, provider: "discord", action: "login", options });
    expect(dc.authUrl?.searchParams.get("scope")).toBe("identify");
    expect(dc.authUrl?.searchParams.get("code_challenge_method")).toBe("S256");
    expect(dc.callbackRes?.status).toBe(303);
    expect(dc.callbackRes?.headers.get("Location")).toBe(
      `${ORIGIN}/?auth_status=signed_in&provider=discord`,
    );
    const dcAccount = await authenticate(
      new Request(`${ORIGIN}/api/runs`, { headers: { Cookie: dcJar.header() } }),
      env,
      options,
    );
    expect(dcAccount).toBeTruthy();
    expect(dcAccount).not.toBe(ghAccount);
  });

  it("links Google and Discord to an existing GitHub login and preserves its account on fresh sign-ins", async () => {
    const env = makeEnv(new FakeD1Database());
    const now = () => 1_770_000_000_000;
    const { mockFetch, jwksCache } = await createMockProviderFetch({}, now);
    const options = { fetch: mockFetch, now, jwksCache };
    const jar = new CookieJar();
    const account = (cookies: CookieJar) => authenticate(
      new Request(`${ORIGIN}/api/runs`, { headers: { Cookie: cookies.header() } }), env, options,
    );
    await runOAuthFlow({ env, jar, provider: "github", action: "login", options });
    const original = await account(jar);
    expect(original).toBeTruthy();
    for (const provider of ["google", "discord"] as const) {
      const linked = await runOAuthFlow({ env, jar, provider, action: "link", options });
      expect(linked.authUrl?.searchParams.get("redirect_uri")).toBe(`${ORIGIN}/api/auth/${provider}/callback`);
      expect(linked.callbackRes?.headers.get("Location")).toBe(`${ORIGIN}/?auth_status=linked&provider=${provider}`);
      const fresh = new CookieJar();
      await runOAuthFlow({ env, jar: fresh, provider, action: "login", options });
      expect(await account(fresh)).toBe(original);
    }
    expect(await account(jar)).toBe(original);
  });

  it("links GitHub and Discord to a Google account so signing in on another device opens the same account", async () => {
    const db = new FakeD1Database();
    const env = makeEnv(db);
    const now = 1_770_000_000_000;
    const { mockFetch, jwksCache } = await createMockProviderFetch(
      { googleSub: "g-main", githubId: 555, discordId: "777777777777777777" },
      () => now,
    );
    const options: AuthRuntimeOptions = { fetch: mockFetch, now: () => now, jwksCache };

    // Device 1 signs in with Google
    const device1 = new CookieJar();
    await runOAuthFlow({ env, jar: device1, provider: "google", action: "login", options });
    const accountId = await authenticate(
      new Request(`${ORIGIN}/api/runs`, { headers: { Cookie: device1.header() } }),
      env,
      options,
    );
    expect(accountId).toBeTruthy();

    // Device 1 links GitHub and Discord
    const linkGh = await runOAuthFlow({ env, jar: device1, provider: "github", action: "link", options });
    expect(linkGh.callbackRes?.status).toBe(303);
    expect(linkGh.callbackRes?.headers.get("Location")).toBe(
      `${ORIGIN}/?auth_status=linked&provider=github`,
    );

    const linkDc = await runOAuthFlow({ env, jar: device1, provider: "discord", action: "link", options });
    expect(linkDc.callbackRes?.status).toBe(303);
    expect(linkDc.callbackRes?.headers.get("Location")).toBe(
      `${ORIGIN}/?auth_status=linked&provider=discord`,
    );

    const sessionRes = await handleAuth(
      new Request(`${ORIGIN}/api/auth/session`, { headers: { Cookie: device1.header() } }),
      env,
      options,
    );
    expect(await sessionRes.json()).toEqual({
      accountId,
      providers: ["discord", "github", "google"],
      freshUntil: now + FRESH_AUTH_WINDOW_MS,
    });

    // Device 2 signs in through GitHub -> same account
    const device2 = new CookieJar();
    await runOAuthFlow({ env, jar: device2, provider: "github", action: "login", options });
    expect(
      await authenticate(
        new Request(`${ORIGIN}/api/runs`, { headers: { Cookie: device2.header() } }),
        env,
        options,
      ),
    ).toBe(accountId);

    // Device 3 signs in through Discord -> same account
    const device3 = new CookieJar();
    await runOAuthFlow({ env, jar: device3, provider: "discord", action: "login", options });
    expect(
      await authenticate(
        new Request(`${ORIGIN}/api/runs`, { headers: { Cookie: device3.header() } }),
        env,
        options,
      ),
    ).toBe(accountId);

    // Only one account row created across all three providers
    const countRow = db.sqlite.prepare("SELECT COUNT(*) as c FROM accounts").get() as { c: number };
    expect(countRow.c).toBe(1);
  });

  it("never merges unrelated accounts that share the same email address", async () => {
    const db = new FakeD1Database();
    const env = makeEnv(db);
    const now = 1_770_000_000_000;
    const { mockFetch, jwksCache } = await createMockProviderFetch(
      {
        googleSub: "g-alice",
        googleEmail: "alice@example.com",
        githubId: 10101,
        githubEmail: "alice@example.com",
        discordId: "202020202020202020",
        discordEmail: "alice@example.com",
      },
      () => now,
    );
    const options: AuthRuntimeOptions = { fetch: mockFetch, now: () => now, jwksCache };

    const gJar = new CookieJar();
    await runOAuthFlow({ env, jar: gJar, provider: "google", action: "login", options });
    const gAccount = await authenticate(
      new Request(`${ORIGIN}/api/runs`, { headers: { Cookie: gJar.header() } }),
      env,
      options,
    );

    const ghJar = new CookieJar();
    await runOAuthFlow({ env, jar: ghJar, provider: "github", action: "login", options });
    const ghAccount = await authenticate(
      new Request(`${ORIGIN}/api/runs`, { headers: { Cookie: ghJar.header() } }),
      env,
      options,
    );

    const dcJar = new CookieJar();
    await runOAuthFlow({ env, jar: dcJar, provider: "discord", action: "login", options });
    const dcAccount = await authenticate(
      new Request(`${ORIGIN}/api/runs`, { headers: { Cookie: dcJar.header() } }),
      env,
      options,
    );

    expect(gAccount).toBeTruthy();
    expect(ghAccount).toBeTruthy();
    expect(dcAccount).toBeTruthy();
    expect(new Set([gAccount, ghAccount, dcAccount]).size).toBe(3);
  });

  it("rejects duplicate provider links and refuses to transfer an identity already linked to another account", async () => {
    const db = new FakeD1Database();
    const env = makeEnv(db);
    const now = 1_770_000_000_000;
    const { mockFetch, jwksCache } = await createMockProviderFetch(
      { googleSub: "g-acct-a", githubId: 8888, discordId: "999999999999999999" },
      () => now,
    );
    const options: AuthRuntimeOptions = { fetch: mockFetch, now: () => now, jwksCache };

    // Account A links Google + GitHub
    const jarA = new CookieJar();
    await runOAuthFlow({ env, jar: jarA, provider: "google", action: "login", options });
    await runOAuthFlow({ env, jar: jarA, provider: "github", action: "link", options });
    const acctA = await authenticate(
      new Request(`${ORIGIN}/api/runs`, { headers: { Cookie: jarA.header() } }),
      env,
      options,
    );

    // Duplicate provider link on Account A (already has GitHub)
    const dupStart = await handleAuth(
      new Request(`${ORIGIN}/api/auth/github/link`, {
        method: "POST",
        headers: { Origin: ORIGIN, "Sec-Fetch-Site": "same-origin", Cookie: jarA.header() },
      }),
      env,
      options,
    );
    expect(dupStart.status).toBe(409);
    expect(await dupStart.json()).toEqual({ error: "provider_already_linked" });

    // Browser form navigation version redirects cleanly instead of stranding user on JSON
    const dupNav = await handleAuth(
      new Request(`${ORIGIN}/api/auth/github/link`, {
        method: "POST",
        headers: {
          Origin: ORIGIN,
          "Sec-Fetch-Site": "same-origin",
          "Sec-Fetch-Mode": "navigate",
          Cookie: jarA.header(),
        },
      }),
      env,
      options,
    );
    expect(dupNav.status).toBe(303);
    expect(dupNav.headers.get("Location")).toBe(`${ORIGIN}/?auth_error=provider_already_linked`);

    // Account B (Discord) tries to link Account A's GitHub identity -> must fail with 409 and NOT transfer
    const jarB = new CookieJar();
    await runOAuthFlow({ env, jar: jarB, provider: "discord", action: "login", options });
    const stealAttempt = await runOAuthFlow({
      env,
      jar: jarB,
      provider: "github",
      action: "link",
      options,
    });
    expect(stealAttempt.callbackRes?.status).toBe(409);
    expect(await stealAttempt.callbackRes?.json()).toEqual({ error: "identity_already_linked" });

    // Verify GitHub identity still belongs exclusively to Account A
    const ownerRow = db.sqlite
      .prepare("SELECT account_id FROM auth_identities WHERE provider = 'github' AND provider_user_id = '8888'")
      .get() as { account_id: string };
    expect(ownerRow.account_id).toBe(acctA);
  });

  it("requires fresh authentication for link and unlink, and enforces keeping at least one provider", async () => {
    const db = new FakeD1Database();
    const env = makeEnv(db);
    let now = 1_770_000_000_000;
    const { mockFetch, jwksCache } = await createMockProviderFetch(
      { googleSub: "g-fresh", githubId: 3333 },
      () => now,
    );
    const options: AuthRuntimeOptions = { fetch: mockFetch, now: () => now, jwksCache };

    const jar = new CookieJar();
    await runOAuthFlow({ env, jar, provider: "google", action: "login", options });
    const accountId = await authenticate(
      new Request(`${ORIGIN}/api/runs`, { headers: { Cookie: jar.header() } }),
      env,
      options,
    );

    // Cannot unlink last remaining provider
    const lastUnlink = await handleAuth(
      new Request(`${ORIGIN}/api/auth/google/unlink`, {
        method: "POST",
        headers: { Origin: ORIGIN, "Sec-Fetch-Site": "same-origin", Cookie: jar.header() },
      }),
      env,
      options,
    );
    expect(lastUnlink.status).toBe(409);
    expect(await lastUnlink.json()).toEqual({ error: "last_provider" });

    // Advance past FRESH_AUTH_WINDOW_MS (still within SESSION_TTL_MS)
    now += FRESH_AUTH_WINDOW_MS + 1;

    // Session is still valid for normal API calls (which update last_seen_at, NOT authenticated_at)
    expect(
      await authenticate(
        new Request(`${ORIGIN}/api/runs`, { headers: { Cookie: jar.header() } }),
        env,
        options,
      ),
    ).toBe(accountId);

    // Stale session cannot link or unlink
    const staleLink = await handleAuth(
      new Request(`${ORIGIN}/api/auth/github/link`, {
        method: "POST",
        headers: { Origin: ORIGIN, "Sec-Fetch-Site": "same-origin", Cookie: jar.header() },
      }),
      env,
      options,
    );
    expect(staleLink.status).toBe(403);
    expect(await staleLink.json()).toEqual({ error: "reauth_required" });

    const staleUnlink = await handleAuth(
      new Request(`${ORIGIN}/api/auth/google/unlink`, {
        method: "POST",
        headers: { Origin: ORIGIN, "Sec-Fetch-Site": "same-origin", Cookie: jar.header() },
      }),
      env,
      options,
    );
    expect(staleUnlink.status).toBe(403);
    expect(await staleUnlink.json()).toEqual({ error: "reauth_required" });

    // Re-authenticate via Google -> rotates session cookie and refreshes authenticated_at
    const oldCookieHeader = jar.header();
    await runOAuthFlow({ env, jar, provider: "google", action: "login", options });
    expect(jar.header()).not.toBe(oldCookieHeader);

    // Old rotated session token is now revoked
    expect(
      await authenticate(
        new Request(`${ORIGIN}/api/runs`, { headers: { Cookie: oldCookieHeader } }),
        env,
        options,
      ),
    ).toBeNull();

    // Freshly re-authenticated session can link GitHub and then unlink Google
    const linked = await runOAuthFlow({ env, jar, provider: "github", action: "link", options });
    expect(linked.callbackRes?.status).toBe(303);

    const unlinkGoogle = await handleAuth(
      new Request(`${ORIGIN}/api/auth/google/unlink`, {
        method: "POST",
        headers: { Origin: ORIGIN, "Sec-Fetch-Site": "same-origin", Cookie: jar.header() },
      }),
      env,
      options,
    );
    expect(unlinkGoogle.status).toBe(303);
    expect(unlinkGoogle.headers.get("Location")).toBe(
      `${ORIGIN}/?auth_status=unlinked&provider=google`,
    );

    // Unlinking a provider that is no longer linked returns 404
    const unlinkAgain = await handleAuth(
      new Request(`${ORIGIN}/api/auth/google/unlink`, {
        method: "POST",
        headers: { Origin: ORIGIN, "Sec-Fetch-Site": "same-origin", Cookie: jar.header() },
      }),
      env,
      options,
    );
    expect(unlinkAgain.status).toBe(404);

    // Remaining GitHub cannot be unlinked because it's now the last sign-in method
    const unlinkLast = await handleAuth(
      new Request(`${ORIGIN}/api/auth/github/unlink`, {
        method: "POST",
        headers: { Origin: ORIGIN, "Sec-Fetch-Site": "same-origin", Cookie: jar.header() },
      }),
      env,
      options,
    );
    expect(unlinkLast.status).toBe(409);
    expect(await unlinkLast.json()).toEqual({ error: "last_provider" });
  });

  it("handles cancelled, replayed, cross-browser, cross-provider, and expired callbacks safely", async () => {
    const db = new FakeD1Database();
    const env = makeEnv(db);
    let now = 1_770_000_000_000;
    const { mockFetch, jwksCache } = await createMockProviderFetch({ githubId: 4444 }, () => now);
    const options: AuthRuntimeOptions = { fetch: mockFetch, now: () => now, jwksCache };

    // 1. Cancelled callback consumes state and redirects to auth_error=cancelled; replay is rejected
    const cancelJar = new CookieJar();
    const start1 = await handleAuth(
      new Request(`${ORIGIN}/api/auth/github/login`, {
        method: "POST",
        headers: { Origin: ORIGIN, "Sec-Fetch-Site": "same-origin" },
      }),
      env,
      options,
    );
    cancelJar.absorb(start1);
    const state1 = new URL(start1.headers.get("Location")!).searchParams.get("state")!;
    const cancelCookieHeader = cancelJar.header();

    const cancelRes = await handleAuth(
      new Request(`${ORIGIN}/api/auth/github/callback?error=access_denied&state=${state1}`, {
        headers: { Cookie: cancelCookieHeader },
      }),
      env,
      options,
    );
    expect(cancelRes.status).toBe(303);
    expect(cancelRes.headers.get("Location")).toBe(`${ORIGIN}/?auth_error=cancelled`);

    const replayCancelled = await handleAuth(
      new Request(`${ORIGIN}/api/auth/github/callback?code=fake&state=${state1}`, {
        headers: { Cookie: cancelCookieHeader },
      }),
      env,
      options,
    );
    expect(replayCancelled.status).toBe(400);
    expect(await replayCancelled.json()).toEqual({ error: "invalid_state" });

    // 2. Wrong browser cookie and wrong provider cannot consume victim's state; valid callback works once, replay fails
    const victimJar = new CookieJar();
    const start2 = await handleAuth(
      new Request(`${ORIGIN}/api/auth/github/login`, {
        method: "POST",
        headers: { Origin: ORIGIN, "Sec-Fetch-Site": "same-origin" },
      }),
      env,
      options,
    );
    victimJar.absorb(start2);
    const state2 = new URL(start2.headers.get("Location")!).searchParams.get("state")!;
    const victimOauthCookie = victimJar.header();

    // Missing browser cookie
    const noCookieCb = await handleAuth(
      new Request(`${ORIGIN}/api/auth/github/callback?code=ok&state=${state2}`),
      env,
      options,
    );
    expect(noCookieCb.status).toBe(400);

    // Attacker's wrong browser cookie
    const wrongCookieCb = await handleAuth(
      new Request(`${ORIGIN}/api/auth/github/callback?code=ok&state=${state2}`, {
        headers: { Cookie: "__Host-lockelab_oauth=zzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzz" },
      }),
      env,
      options,
    );
    expect(wrongCookieCb.status).toBe(400);

    // Wrong provider endpoint (discord instead of github)
    const wrongProviderCb = await handleAuth(
      new Request(`${ORIGIN}/api/auth/discord/callback?code=ok&state=${state2}`, {
        headers: { Cookie: victimOauthCookie },
      }),
      env,
      options,
    );
    expect(wrongProviderCb.status).toBe(400);

    // Genuine victim callback still succeeds
    const genuineCb = await handleAuth(
      new Request(`${ORIGIN}/api/auth/github/callback?code=ok&state=${state2}`, {
        headers: { Cookie: victimOauthCookie },
      }),
      env,
      options,
    );
    expect(genuineCb.status).toBe(303);

    // Immediate replay of genuine callback is rejected
    const replayGenuine = await handleAuth(
      new Request(`${ORIGIN}/api/auth/github/callback?code=ok&state=${state2}`, {
        headers: { Cookie: victimOauthCookie },
      }),
      env,
      options,
    );
    expect(replayGenuine.status).toBe(400);
    expect(await replayGenuine.json()).toEqual({ error: "invalid_state" });

    // 3. Expired OAuth state rejected after OAUTH_STATE_TTL_MS
    const expJar = new CookieJar();
    const start3 = await handleAuth(
      new Request(`${ORIGIN}/api/auth/github/login`, {
        method: "POST",
        headers: { Origin: ORIGIN, "Sec-Fetch-Site": "same-origin" },
      }),
      env,
      options,
    );
    expJar.absorb(start3);
    const state3 = new URL(start3.headers.get("Location")!).searchParams.get("state")!;
    now += OAUTH_STATE_TTL_MS + 1;

    const expiredCb = await handleAuth(
      new Request(`${ORIGIN}/api/auth/github/callback?code=ok&state=${state3}`, {
        headers: { Cookie: expJar.header() },
      }),
      env,
      options,
    );
    expect(expiredCb.status).toBe(400);
    expect(await expiredCb.json()).toEqual({ error: "expired_state" });
  });

  it("revokes sessions on logout, handles expiry, and isolates account switching", async () => {
    const db = new FakeD1Database();
    const env = makeEnv(db);
    let now = 1_770_000_000_000;
    const { mockFetch, jwksCache } = await createMockProviderFetch(
      { googleSub: "g-user-a", githubId: 20202 },
      () => now,
    );
    const options: AuthRuntimeOptions = { fetch: mockFetch, now: () => now, jwksCache };

    // Sign in as Account A
    const jar = new CookieJar();
    await runOAuthFlow({ env, jar, provider: "google", action: "login", options });
    const cookieA = jar.header();
    const acctA = await authenticate(
      new Request(`${ORIGIN}/api/runs`, { headers: { Cookie: cookieA } }),
      env,
      options,
    );
    expect(acctA).toBeTruthy();

    // Switch directly to Account B in the same browser -> revokes A's session
    await runOAuthFlow({ env, jar, provider: "github", action: "login", options });
    const cookieB = jar.header();
    const acctB = await authenticate(
      new Request(`${ORIGIN}/api/runs`, { headers: { Cookie: cookieB } }),
      env,
      options,
    );
    expect(acctB).toBeTruthy();
    expect(acctB).not.toBe(acctA);
    expect(
      await authenticate(
        new Request(`${ORIGIN}/api/runs`, { headers: { Cookie: cookieA } }),
        env,
        options,
      ),
    ).toBeNull();

    // Sign out revokes Account B's session server-side even if client replays cookieB
    const logoutRes = await handleAuth(
      new Request(`${ORIGIN}/api/auth/logout`, {
        method: "POST",
        headers: { Origin: ORIGIN, "Sec-Fetch-Site": "same-origin", Cookie: cookieB },
      }),
      env,
      options,
    );
    expect(logoutRes.status).toBe(200);
    expect(await logoutRes.json()).toEqual({ ok: true });
    jar.absorb(logoutRes);
    expect(jar.get("__Host-lockelab_session")).toBeUndefined();

    expect(
      await authenticate(
        new Request(`${ORIGIN}/api/runs`, { headers: { Cookie: cookieB } }),
        env,
        options,
      ),
    ).toBeNull();

    // Session expiration after SESSION_TTL_MS
    const jarC = new CookieJar();
    await runOAuthFlow({ env, jar: jarC, provider: "google", action: "login", options });
    now += SESSION_TTL_MS + 1;
    expect(
      await authenticate(
        new Request(`${ORIGIN}/api/runs`, { headers: { Cookie: jarC.header() } }),
        env,
        options,
      ),
    ).toBeNull();
  });

  it("enforces bounded inputs, open-redirect protection, CSRF checks, and allowed origins", async () => {
    const db = new FakeD1Database();
    const env = makeEnv(db);

    // Open redirect rejections
    for (const badReturn of [
      "https://evil.example.com",
      "//evil.example.com/phish",
      "/\\evil.example.com",
      "/ok\r\nSet-Cookie: bad=1",
      `/${"a".repeat(600)}`,
      `/${"é".repeat(201)}`, // Percent-encoding expands each character to six.
      `/?q=${"é".repeat(85)}`,
      `/#${"é".repeat(85)}x`,
    ]) {
      const res = await handleAuth(
        new Request(`${ORIGIN}/api/auth/google/login`, {
          method: "POST",
          headers: {
            Origin: ORIGIN,
            "Sec-Fetch-Site": "same-origin",
            "Content-Type": "application/x-www-form-urlencoded",
          },
          body: new URLSearchParams({ returnTo: badReturn }).toString(),
        }),
        env,
      );
      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({ error: "invalid_return_to" });
    }

    // Oversized POST body rejected with 413
    const hugeRes = await handleAuth(
      new Request(`${ORIGIN}/api/auth/google/login`, {
        method: "POST",
        headers: {
          Origin: ORIGIN,
          "Sec-Fetch-Site": "same-origin",
          "Content-Type": "application/x-www-form-urlencoded",
        },
        body: `returnTo=/${"x".repeat(5000)}`,
      }),
      env,
    );
    expect(hugeRes.status).toBe(413);

    // Cross-site Origin and Sec-Fetch-Site rejected
    const csrfOriginRes = await handleAuth(
      new Request(`${ORIGIN}/api/auth/google/login`, {
        method: "POST",
        headers: { Origin: "https://evil.example.com", "Sec-Fetch-Site": "cross-site" },
      }),
      env,
    );
    expect(csrfOriginRes.status).toBe(403);

    // Untrusted host origin rejected when APP_ORIGIN is configured
    const untrustedHostRes = await handleAuth(
      new Request("https://untrusted.example.com/api/auth/google/login", {
        method: "POST",
        headers: { Origin: "https://untrusted.example.com", "Sec-Fetch-Site": "same-origin" },
      }),
      env,
    );
    expect(untrustedHostRes.status).toBe(403);

    // Local HTTP dev works when allowed (uses non-__Host- cookie without Secure)
    const localEnv = makeEnv(db, { APP_ORIGIN: undefined, AUTH_ALLOWED_ORIGINS: "http://localhost:8787" });
    const localRes = await handleAuth(
      new Request("http://localhost:8787/api/auth/github/login", {
        method: "POST",
        headers: { Origin: "http://localhost:8787", "Sec-Fetch-Site": "same-origin" },
      }),
      localEnv,
    );
    expect(localRes.status).toBe(303);
    const localCookies = getSetCookies(localRes);
    expect(localCookies.some((c) => c.startsWith("lockelab_oauth=") && !c.includes("Secure"))).toBe(true);

    // Method not allowed & unknown provider
    const wrongMethod = await handleAuth(new Request(`${ORIGIN}/api/auth/google/login`, { method: "GET" }), env);
    expect(wrongMethod.status).toBe(405);
    expect(wrongMethod.headers.get("Allow")).toBe("POST");

    const unknownProvider = await handleAuth(
      new Request(`${ORIGIN}/api/auth/twitter/login`, {
        method: "POST",
        headers: { Origin: ORIGIN, "Sec-Fetch-Site": "same-origin" },
      }),
      env,
    );
    expect(unknownProvider.status).toBe(404);
  });

  it("aborts an in-flight link callback if the browser switches accounts or the session goes stale", async () => {
    const db = new FakeD1Database();
    const env = makeEnv(db);
    let now = 1_770_000_000_000;
    const { mockFetch, jwksCache } = await createMockProviderFetch(
      { googleSub: "g-link-race", githubId: 70707 },
      () => now,
    );
    const options: AuthRuntimeOptions = { fetch: mockFetch, now: () => now, jwksCache };

    // Sign in with Google, start linking GitHub, then log out before callback arrives
    const jar = new CookieJar();
    await runOAuthFlow({ env, jar, provider: "google", action: "login", options });

    const startLink = await handleAuth(
      new Request(`${ORIGIN}/api/auth/github/link`, {
        method: "POST",
        headers: { Origin: ORIGIN, "Sec-Fetch-Site": "same-origin", Cookie: jar.header() },
      }),
      env,
      options,
    );
    jar.absorb(startLink);
    const state = new URL(startLink.headers.get("Location")!).searchParams.get("state")!;
    const oauthCookie = `__Host-lockelab_oauth=${jar.get("__Host-lockelab_oauth")}`;

    // User logs out before completing callback
    await handleAuth(
      new Request(`${ORIGIN}/api/auth/logout`, {
        method: "POST",
        headers: { Origin: ORIGIN, "Sec-Fetch-Site": "same-origin", Cookie: jar.header() },
      }),
      env,
      options,
    );

    const lateCallback = await handleAuth(
      new Request(`${ORIGIN}/api/auth/github/callback?code=ok&state=${state}`, {
        headers: { Cookie: oauthCookie },
      }),
      env,
      options,
    );
    expect(lateCallback.status).toBe(401);
    expect(await lateCallback.json()).toEqual({ error: "session_changed" });

    // Stale session between /link start and /callback also rejects cleanly
    const jar2 = new CookieJar();
    await runOAuthFlow({ env, jar: jar2, provider: "google", action: "login", options });
    now += FRESH_AUTH_WINDOW_MS - 30_000;
    const startNearExpiry = await handleAuth(
      new Request(`${ORIGIN}/api/auth/github/link`, {
        method: "POST",
        headers: { Origin: ORIGIN, "Sec-Fetch-Site": "same-origin", Cookie: jar2.header() },
      }),
      env,
      options,
    );
    expect(startNearExpiry.status).toBe(303);
    jar2.absorb(startNearExpiry);
    const state2 = new URL(startNearExpiry.headers.get("Location")!).searchParams.get("state")!;
    // Advance 60s: OAuth state is still valid (<10m), but session is now past FRESH_AUTH_WINDOW_MS
    now += 60_000;
    const staleLinkCb = await handleAuth(
      new Request(`${ORIGIN}/api/auth/github/callback?code=ok&state=${state2}`, {
        headers: { Cookie: jar2.header() },
      }),
      env,
      options,
    );
    expect(staleLinkCb.status).toBe(403);
    expect(await staleLinkCb.json()).toEqual({ error: "reauth_required" });
  });

  it("bounds callback query size, upstream identity payloads, and invalidates sessions when SESSION_SECRET rotates", async () => {
    const db = new FakeD1Database();
    const env = makeEnv(db);
    const now = 1_770_000_000_000;

    // Oversized callback query string (> 4096 bytes)
    const hugeQueryRes = await handleAuth(
      new Request(`${ORIGIN}/api/auth/github/callback?code=${"a".repeat(4200)}&state=${"b".repeat(40)}`),
      env,
    );
    expect(hugeQueryRes.status).toBe(400);

    // Upstream GitHub payload exceeding 64 KiB byte bound
    const oversizedFetch: typeof fetch = async (input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url === "https://github.com/login/oauth/access_token") {
        return new Response(JSON.stringify({ access_token: "tok", token_type: "bearer" }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (url === "https://api.github.com/user") {
        const big = JSON.stringify({ id: 123, bio: "x".repeat(70_000) });
        return new Response(big, { status: 200, headers: { "Content-Type": "application/json" } });
      }
      throw new Error(`Unexpected URL: ${url}`);
    };
    const oversizedRes = await runOAuthFlow({
      env,
      jar: new CookieJar(),
      provider: "github",
      action: "login",
      options: { fetch: oversizedFetch, now: () => now },
    });
    expect(oversizedRes.callbackRes?.status).toBe(502);
    expect(await oversizedRes.callbackRes?.json()).toEqual({ error: "identity_verification_failed" });

    // Rotating SESSION_SECRET immediately invalidates sessions issued under the old pepper
    const { mockFetch, jwksCache } = await createMockProviderFetch({ githubId: 6161 }, () => now);
    const jar = new CookieJar();
    await runOAuthFlow({
      env,
      jar,
      provider: "github",
      action: "login",
      options: { fetch: mockFetch, now: () => now, jwksCache },
    });
    expect(
      await authenticate(new Request(`${ORIGIN}/api/runs`, { headers: { Cookie: jar.header() } }), env, {
        now: () => now,
      }),
    ).toBeTruthy();

    const rotatedEnv = makeEnv(db, { SESSION_SECRET: "rotated-session-pepper-secret" });
    expect(
      await authenticate(
        new Request(`${ORIGIN}/api/runs`, { headers: { Cookie: jar.header() } }),
        rotatedEnv,
        { now: () => now },
      ),
    ).toBeNull();
  });

  it("integrates end-to-end with the main worker CSRF and no-store wrapper", async () => {
    const db = new FakeD1Database();
    const env = makeEnv(db);
    const now = 1_770_000_000_000;
    const { mockFetch, jwksCache } = await createMockProviderFetch({ googleSub: "g-e2e" }, () => now);
    const options: AuthRuntimeOptions = { fetch: mockFetch, now: () => now, jwksCache };

    const worker = createWorker({
      handleAuth: (req, e) => handleAuth(req, e, options),
      authenticate: (req, e) => authenticate(req, e, options),
      handleBackup: async () => new Response(null, { status: 501 }),
      deleteBackup: async () => {},
      backupUsage: async () => 0,
      now: () => now,
    });
    const ctx = { waitUntil: () => {}, passThroughOnException: () => {} } as unknown as ExecutionContext;
    const jar = new CookieJar();

    // 1. Same-origin form POST to /api/auth/google/login
    const startRes = await worker.fetch!(
      new Request(`${ORIGIN}/api/auth/google/login`, {
        method: "POST",
        headers: {
          Origin: ORIGIN,
          "Sec-Fetch-Site": "same-origin",
          "Sec-Fetch-Mode": "navigate",
        },
      }),
      env,
      ctx,
    );
    expect(startRes.status).toBe(303);
    expect(startRes.headers.get("Cache-Control")).toBe("no-store");
    jar.absorb(startRes);

    // 2. Cross-site top-level navigation redirect back from Google to /api/auth/google/callback
    const authUrl = new URL(startRes.headers.get("Location")!);
    const state = authUrl.searchParams.get("state")!;
    const nonce = authUrl.searchParams.get("nonce")!;
    const cbRes = await worker.fetch!(
      new Request(
        `${ORIGIN}/api/auth/google/callback?code=code:nonce:${nonce}&state=${state}&iss=https://accounts.google.com`,
        {
          method: "GET",
          headers: {
            "Sec-Fetch-Site": "cross-site",
            "Sec-Fetch-Mode": "navigate",
            Cookie: jar.header(),
          },
        },
      ),
      env,
      ctx,
    );
    expect(cbRes.status).toBe(303);
    expect(cbRes.headers.get("Cache-Control")).toBe("no-store");
    jar.absorb(cbRes);

    // 3. Authenticated GET /api/auth/session and GET /api/runs succeed
    const sessRes = await worker.fetch!(
      new Request(`${ORIGIN}/api/auth/session`, { headers: { Cookie: jar.header() } }),
      env,
      ctx,
    );
    expect(sessRes.status).toBe(200);
    const sess = (await sessRes.json()) as { accountId: string; providers: string[] };
    expect(sess.accountId).toBeTruthy();
    expect(sess.providers).toEqual(["google"]);

    const runsRes = await worker.fetch!(
      new Request(`${ORIGIN}/api/runs`, { headers: { Cookie: jar.header() } }),
      env,
      ctx,
    );
    expect(runsRes.status).toBe(200);
    expect(await runsRes.json()).toEqual({ runs: [] });

    // 4. Logout revokes session so subsequent /api/runs returns 401
    const logoutRes = await worker.fetch!(
      new Request(`${ORIGIN}/api/auth/logout`, {
        method: "POST",
        headers: { Origin: ORIGIN, "Sec-Fetch-Site": "same-origin", Cookie: jar.header() },
      }),
      env,
      ctx,
    );
    expect(logoutRes.status).toBe(200);

    const afterLogoutRuns = await worker.fetch!(
      new Request(`${ORIGIN}/api/runs`, { headers: { Cookie: jar.header() } }),
      env,
      ctx,
    );
    expect(afterLogoutRuns.status).toBe(401);
  });

  it("exports authenticateFresh and reports freshUntil on GET /api/auth/session", async () => {
    const db = new FakeD1Database();
    const env = makeEnv(db);
    let now = 1_770_000_000_000;
    const { mockFetch, jwksCache } = await createMockProviderFetch(
      { googleSub: "g-fresh-helper" },
      () => now,
    );
    const options: AuthRuntimeOptions = { fetch: mockFetch, now: () => now, jwksCache };

    // Unauthenticated: authenticateFresh returns null and session omits freshUntil
    expect(await authenticateFresh(new Request(`${ORIGIN}/api/account`), env, options)).toBeNull();
    const signedOutRes = await handleAuth(new Request(`${ORIGIN}/api/auth/session`), env, options);
    expect(await signedOutRes.json()).toEqual({ accountId: null, providers: [] });

    const jar = new CookieJar();
    await runOAuthFlow({ env, jar, provider: "google", action: "login", options });
    const accountId = await authenticate(
      new Request(`${ORIGIN}/api/runs`, { headers: { Cookie: jar.header() } }),
      env,
      options,
    );
    expect(accountId).toBeTruthy();

    const initialFreshUntil = now + FRESH_AUTH_WINDOW_MS;
    const freshSessionRes = await handleAuth(
      new Request(`${ORIGIN}/api/auth/session`, { headers: { Cookie: jar.header() } }),
      env,
      options,
    );
    expect(await freshSessionRes.json()).toEqual({
      accountId,
      providers: ["google"],
      freshUntil: initialFreshUntil,
    });

    // At the exact freshness boundary, authenticateFresh still succeeds
    now = initialFreshUntil;
    expect(
      await authenticateFresh(
        new Request(`${ORIGIN}/api/account`, { headers: { Cookie: jar.header() } }),
        env,
        options,
      ),
    ).toBe(accountId);

    // 1 ms past freshness window: authenticate() still succeeds, authenticateFresh() returns null
    now = initialFreshUntil + 1;
    expect(
      await authenticate(
        new Request(`${ORIGIN}/api/runs`, { headers: { Cookie: jar.header() } }),
        env,
        options,
      ),
    ).toBe(accountId);
    expect(
      await authenticateFresh(
        new Request(`${ORIGIN}/api/account`, { headers: { Cookie: jar.header() } }),
        env,
        options,
      ),
    ).toBeNull();

    // Session payload still reports the expired freshUntil timestamp so the UI knows reauth is needed
    const staleSessionRes = await handleAuth(
      new Request(`${ORIGIN}/api/auth/session`, { headers: { Cookie: jar.header() } }),
      env,
      options,
    );
    expect(await staleSessionRes.json()).toEqual({
      accountId,
      providers: ["google"],
      freshUntil: initialFreshUntil,
    });

    // Auth disabled -> authenticateFresh returns null
    expect(
      await authenticateFresh(
        new Request(`${ORIGIN}/api/account`, { headers: { Cookie: jar.header() } }),
        makeEnv(db, { AUTH_ENABLED: "false" }),
        options,
      ),
    ).toBeNull();

    // Invalid URL -> authenticateFresh returns null
    expect(
      await authenticateFresh({ url: "not a url", headers: new Headers() } as unknown as Request, env, options),
    ).toBeNull();
  });

  it("reauthenticates a stale session via POST /api/auth/:provider/reauth without linkProvider", async () => {
    const db = new FakeD1Database();
    const env = makeEnv(db);
    let now = 1_770_000_000_000;
    const { mockFetch, jwksCache } = await createMockProviderFetch(
      { googleSub: "g-reauth-only" },
      () => now,
    );
    const options: AuthRuntimeOptions = { fetch: mockFetch, now: () => now, jwksCache };

    const jar = new CookieJar();
    await runOAuthFlow({ env, jar, provider: "google", action: "login", options });
    const accountId = await authenticate(
      new Request(`${ORIGIN}/api/runs`, { headers: { Cookie: jar.header() } }),
      env,
      options,
    );
    const oldCookie = jar.header();

    // Make session stale
    now += FRESH_AUTH_WINDOW_MS + 60_000;
    expect(
      await authenticateFresh(
        new Request(`${ORIGIN}/api/account`, { headers: { Cookie: jar.header() } }),
        env,
        options,
      ),
    ).toBeNull();

    // Reauth without linkProvider -> redirects to /?auth_status=reauthenticated&provider=google
    const reauth = await runOAuthFlow({
      env,
      jar,
      provider: "google",
      action: "reauth",
      options,
    });
    expect(reauth.startRes.status).toBe(303);
    expect(reauth.callbackRes?.status).toBe(303);
    expect(reauth.callbackRes?.headers.get("Location")).toBe(
      `${ORIGIN}/?auth_status=reauthenticated&provider=google`,
    );
    expect(jar.get("__Host-lockelab_oauth")).toBeUndefined();
    expect(jar.header()).not.toBe(oldCookie);

    // Old session token is revoked; new session is fresh for the same account
    expect(
      await authenticate(
        new Request(`${ORIGIN}/api/runs`, { headers: { Cookie: oldCookie } }),
        env,
        options,
      ),
    ).toBeNull();
    expect(
      await authenticateFresh(
        new Request(`${ORIGIN}/api/account`, { headers: { Cookie: jar.header() } }),
        env,
        options,
      ),
    ).toBe(accountId);

    const sessionRes = await handleAuth(
      new Request(`${ORIGIN}/api/auth/session`, { headers: { Cookie: jar.header() } }),
      env,
      options,
    );
    expect(await sessionRes.json()).toEqual({
      accountId,
      providers: ["google"],
      freshUntil: now + FRESH_AUTH_WINDOW_MS,
    });

    // Only 1 account exists
    const acctCount = db.sqlite.prepare("SELECT COUNT(*) as c FROM accounts").get() as { c: number };
    expect(acctCount.c).toBe(1);
  });

  it("chains reauth directly into linkProvider OAuth and completes linking on the same account", async () => {
    const db = new FakeD1Database();
    const env = makeEnv(db);
    let now = 1_770_000_000_000;
    const { mockFetch, jwksCache } = await createMockProviderFetch(
      { googleSub: "g-reauth-chain", githubId: 778899 },
      () => now,
    );
    const options: AuthRuntimeOptions = { fetch: mockFetch, now: () => now, jwksCache };

    const worker = createWorker({
      handleAuth: (req, e) => handleAuth(req, e, options),
      authenticate: (req, e) => authenticate(req, e, options),
      handleBackup: async () => new Response(null, { status: 501 }),
      deleteBackup: async () => {},
      backupUsage: async () => 0,
      now: () => now,
    });
    const ctx = { waitUntil: () => {}, passThroughOnException: () => {} } as unknown as ExecutionContext;

    const jar = new CookieJar();
    await runOAuthFlow({ env, jar, provider: "google", action: "login", options });
    const accountId = await authenticate(
      new Request(`${ORIGIN}/api/runs`, { headers: { Cookie: jar.header() } }),
      env,
      options,
    );
    const staleCookie = jar.header();

    // Advance past freshness window
    now += FRESH_AUTH_WINDOW_MS + 30_000;

    // 1. POST /api/auth/google/reauth with linkProvider=github and returnTo=/?tab=settings
    const startReauth = await worker.fetch!(
      new Request(`${ORIGIN}/api/auth/google/reauth`, {
        method: "POST",
        headers: {
          Origin: ORIGIN,
          "Sec-Fetch-Site": "same-origin",
          "Sec-Fetch-Mode": "navigate",
          "Content-Type": "application/x-www-form-urlencoded",
          Cookie: jar.header(),
        },
        body: new URLSearchParams({ linkProvider: "github", returnTo: "/?tab=settings" }).toString(),
      }),
      env,
      ctx,
    );
    expect(startReauth.status).toBe(303);
    jar.absorb(startReauth);
    const googleUrl = new URL(startReauth.headers.get("Location")!);
    expect(googleUrl.origin).toBe("https://accounts.google.com");
    const state1 = googleUrl.searchParams.get("state")!;
    const nonce1 = googleUrl.searchParams.get("nonce")!;

    // 2. Google callback succeeds -> rotates session and redirects straight to GitHub OAuth
    const googleCb = await worker.fetch!(
      new Request(
        `${ORIGIN}/api/auth/google/callback?code=reauth-code:nonce:${nonce1}&state=${state1}&iss=https://accounts.google.com`,
        {
          method: "GET",
          headers: {
            "Sec-Fetch-Site": "cross-site",
            "Sec-Fetch-Mode": "navigate",
            Cookie: jar.header(),
          },
        },
      ),
      env,
      ctx,
    );
    expect(googleCb.status).toBe(303);
    const cbCookies = getSetCookies(googleCb);
    expect(cbCookies.some((c) => c.startsWith("__Host-lockelab_session=") && !c.includes("Max-Age=0"))).toBe(true);
    expect(cbCookies.some((c) => c.startsWith("__Host-lockelab_oauth=") && !c.includes("Max-Age=0"))).toBe(true);
    jar.absorb(googleCb);
    expect(jar.header()).not.toBe(staleCookie);

    const githubUrl = new URL(googleCb.headers.get("Location")!);
    expect(githubUrl.origin).toBe("https://github.com");
    expect(githubUrl.searchParams.get("redirect_uri")).toBe(`${ORIGIN}/api/auth/github/callback`);
    const state2 = githubUrl.searchParams.get("state")!;

    // Old stale cookie is already revoked
    expect(
      await authenticate(
        new Request(`${ORIGIN}/api/runs`, { headers: { Cookie: staleCookie } }),
        env,
        options,
      ),
    ).toBeNull();

    // 3. GitHub callback completes link and redirects to returnTo with auth_status=linked&provider=github
    const githubCb = await worker.fetch!(
      new Request(
        `${ORIGIN}/api/auth/github/callback?code=gh-link-code&state=${state2}&iss=https://github.com/login/oauth`,
        {
          method: "GET",
          headers: {
            "Sec-Fetch-Site": "cross-site",
            "Sec-Fetch-Mode": "navigate",
            Cookie: jar.header(),
          },
        },
      ),
      env,
      ctx,
    );
    expect(githubCb.status).toBe(303);
    expect(githubCb.headers.get("Location")).toBe(
      `${ORIGIN}/?tab=settings&auth_status=linked&provider=github`,
    );
    jar.absorb(githubCb);
    expect(jar.get("__Host-lockelab_oauth")).toBeUndefined();

    // Account now has both Google and GitHub linked and a fresh session
    const sessionRes = await handleAuth(
      new Request(`${ORIGIN}/api/auth/session`, { headers: { Cookie: jar.header() } }),
      env,
      options,
    );
    expect(await sessionRes.json()).toEqual({
      accountId,
      providers: ["github", "google"],
      freshUntil: now + FRESH_AUTH_WINDOW_MS,
    });
    expect(
      await authenticateFresh(
        new Request(`${ORIGIN}/api/account`, { headers: { Cookie: jar.header() } }),
        env,
        options,
      ),
    ).toBe(accountId);
  });

  it("immediately rejects a session awaiting batched account cleanup", async () => {
    const db = new FakeD1Database();
    const env = makeEnv(db);
    const now = 1_770_000_000_000;
    const { mockFetch, jwksCache } = await createMockProviderFetch({ googleSub: "deleted-owner" }, () => now);
    const options: AuthRuntimeOptions = { fetch: mockFetch, now: () => now, jwksCache };
    const jar = new CookieJar();
    await runOAuthFlow({ env, jar, provider: "google", action: "login", options });
    const request = new Request(ORIGIN + "/api/runs", { headers: { Cookie: jar.header() } });
    const owner = await authenticateFresh(request, env, options);
    expect(owner).toBeTruthy();
    db.sqlite.prepare("INSERT INTO account_deletions VALUES (?, ?, ?, NULL)").run(owner!, now, now);
    expect(await authenticate(request, env, options)).toBeNull();
    expect(await authenticateFresh(request, env, options)).toBeNull();
  });

  it("enforces reauth security: same account, linked provider, no auto-create/switch, and no marker spoofing", async () => {
    const db = new FakeD1Database();
    const env = makeEnv(db);
    let now = 1_770_000_000_000;
    const behavior: MockProviderBehavior = {
      googleSub: "g-owner-a",
      githubId: 11111,
    };
    const { mockFetch, jwksCache } = await createMockProviderFetch(behavior, () => now);
    const options: AuthRuntimeOptions = { fetch: mockFetch, now: () => now, jwksCache };

    // Unauthenticated reauth rejected
    const unauthRes = await handleAuth(
      new Request(`${ORIGIN}/api/auth/google/reauth`, {
        method: "POST",
        headers: { Origin: ORIGIN, "Sec-Fetch-Site": "same-origin" },
      }),
      env,
      options,
    );
    expect(unauthRes.status).toBe(401);
    expect(await unauthRes.json()).toEqual({ error: "unauthenticated" });

    // GET /reauth rejected with 405
    const wrongMethod = await handleAuth(
      new Request(`${ORIGIN}/api/auth/google/reauth`, { method: "GET" }),
      env,
      options,
    );
    expect(wrongMethod.status).toBe(405);
    expect(wrongMethod.headers.get("Allow")).toBe("POST");

    // Sign in Account A with Google
    const jarA = new CookieJar();
    await runOAuthFlow({ env, jar: jarA, provider: "google", action: "login", options });
    const staleLogout = await handleAuth(new Request(ORIGIN + "/api/auth/logout", {
      method: "POST", headers: { Origin: ORIGIN, Cookie: jarA.header(), "X-LockeLab-Account": "another" },
    }), env, options);
    expect(staleLogout.status).toBe(401);
    expect(staleLogout.headers.get("set-cookie")).toBeNull();
    // A tab rendered before an account switch cannot modify the newer session.
    for (const path of ["google/reauth", "google/unlink", "github/link"]) {
      const response = await handleAuth(new Request(ORIGIN + "/api/auth/" + path, {
        method: "POST", headers: { Origin: ORIGIN, Cookie: jarA.header(), "Sec-Fetch-Site": "same-origin" },
        body: new URLSearchParams({ accountId: "different-account" }),
      }), env, options);
      expect(response.status).toBe(401);
      expect(await response.json()).toEqual({ error: "session_changed" });
    }
    const acctA = await authenticate(
      new Request(`${ORIGIN}/api/runs`, { headers: { Cookie: jarA.header() } }),
      env,
      options,
    );

    // Sign in Account B with a different Google identity
    behavior.googleSub = "g-owner-b";
    const jarB = new CookieJar();
    await runOAuthFlow({ env, jar: jarB, provider: "google", action: "login", options });
    const acctB = await authenticate(
      new Request(`${ORIGIN}/api/runs`, { headers: { Cookie: jarB.header() } }),
      env,
      options,
    );
    expect(acctB).not.toBe(acctA);

    // Make sessions stale
    now += FRESH_AUTH_WINDOW_MS + 10_000;

    // 1. User-supplied reauth marker spoofing in returnTo is rejected across login, link, and reauth
    const fakeMarker = `reauth:${"a".repeat(64)}:github:/`;
    for (const action of ["login", "link", "reauth"] as const) {
      const spoofRes = await handleAuth(
        new Request(`${ORIGIN}/api/auth/google/${action}`, {
          method: "POST",
          headers: {
            Origin: ORIGIN,
            "Sec-Fetch-Site": "same-origin",
            "Content-Type": "application/x-www-form-urlencoded",
            Cookie: jarA.header(),
          },
          body: new URLSearchParams({ returnTo: fakeMarker }).toString(),
        }),
        env,
        options,
      );
      expect(spoofRes.status).toBe(400);
      expect(await spoofRes.json()).toEqual({ error: "invalid_return_to" });
    }

    // 2. Reauth with unlinked provider is rejected (404 provider_not_linked)
    const unlinkedProviderRes = await handleAuth(
      new Request(`${ORIGIN}/api/auth/github/reauth`, {
        method: "POST",
        headers: { Origin: ORIGIN, "Sec-Fetch-Site": "same-origin", Cookie: jarA.header() },
      }),
      env,
      options,
    );
    expect(unlinkedProviderRes.status).toBe(404);
    expect(await unlinkedProviderRes.json()).toEqual({ error: "provider_not_linked" });

    // 3. Reauth with invalid linkProvider or already-linked linkProvider rejected
    const badLinkProviderRes = await handleAuth(
      new Request(`${ORIGIN}/api/auth/google/reauth`, {
        method: "POST",
        headers: {
          Origin: ORIGIN,
          "Sec-Fetch-Site": "same-origin",
          "Content-Type": "application/x-www-form-urlencoded",
          Cookie: jarA.header(),
        },
        body: new URLSearchParams({ linkProvider: "twitter" }).toString(),
      }),
      env,
      options,
    );
    expect(badLinkProviderRes.status).toBe(400);
    expect(await badLinkProviderRes.json()).toEqual({ error: "invalid_link_provider" });

    const alreadyLinkedTarget = await handleAuth(
      new Request(`${ORIGIN}/api/auth/google/reauth`, {
        method: "POST",
        headers: {
          Origin: ORIGIN,
          "Sec-Fetch-Site": "same-origin",
          "Content-Type": "application/x-www-form-urlencoded",
          Cookie: jarA.header(),
        },
        body: new URLSearchParams({ linkProvider: "google" }).toString(),
      }),
      env,
      options,
    );
    expect(alreadyLinkedTarget.status).toBe(409);
    expect(await alreadyLinkedTarget.json()).toEqual({ error: "provider_already_linked" });

    // 4. Reauth with disabled linkProvider credentials rejected before starting OAuth
    const noGithubEnv = makeEnv(db, { GITHUB_CLIENT_ID: undefined, GITHUB_CLIENT_SECRET: undefined });
    const disabledTarget = await handleAuth(
      new Request(`${ORIGIN}/api/auth/google/reauth`, {
        method: "POST",
        headers: {
          Origin: ORIGIN,
          "Sec-Fetch-Site": "same-origin",
          "Content-Type": "application/x-www-form-urlencoded",
          Cookie: jarA.header(),
        },
        body: new URLSearchParams({ linkProvider: "github" }).toString(),
      }),
      noGithubEnv,
      options,
    );
    expect(disabledTarget.status).toBe(503);
    expect(await disabledTarget.json()).toEqual({ error: "auth_disabled" });

    // 5. Overlong returnTo that would exceed DB 512-char limit after marker encoding is rejected
    const overlongReturnTo = `/${"x".repeat(480)}`;
    const overlongRes = await handleAuth(
      new Request(`${ORIGIN}/api/auth/google/reauth`, {
        method: "POST",
        headers: {
          Origin: ORIGIN,
          "Sec-Fetch-Site": "same-origin",
          "Content-Type": "application/x-www-form-urlencoded",
          Cookie: jarA.header(),
        },
        body: new URLSearchParams({ returnTo: overlongReturnTo, linkProvider: "github" }).toString(),
      }),
      env,
      options,
    );
    expect(overlongRes.status).toBe(400);
    expect(await overlongRes.json()).toEqual({ error: "invalid_return_to" });

    // 6. Account A reauths with Account B's Google identity -> 403, NO account switch, session stays stale
    behavior.googleSub = "g-owner-b";
    const switchAttempt = await runOAuthFlow({
      env,
      jar: jarA,
      provider: "google",
      action: "reauth",
      linkProvider: "github",
      options,
    });
    expect(switchAttempt.callbackRes?.status).toBe(403);
    expect(await switchAttempt.callbackRes?.json()).toEqual({ error: "reauth_account_mismatch" });
    expect(
      await authenticate(
        new Request(`${ORIGIN}/api/runs`, { headers: { Cookie: jarA.header() } }),
        env,
        options,
      ),
    ).toBe(acctA);
    expect(
      await authenticateFresh(
        new Request(`${ORIGIN}/api/account`, { headers: { Cookie: jarA.header() } }),
        env,
        options,
      ),
    ).toBeNull();

    // 7. Account A reauths with a brand-new unseen Google identity -> 403, NO account created, session stays stale
    behavior.googleSub = "g-brand-new-stranger";
    const accountsBefore = (db.sqlite.prepare("SELECT COUNT(*) as c FROM accounts").get() as { c: number }).c;
    const strangerAttempt = await runOAuthFlow({
      env,
      jar: jarA,
      provider: "google",
      action: "reauth",
      secFetchMode: "navigate",
      options,
    });
    expect(strangerAttempt.callbackRes?.status).toBe(303);
    expect(strangerAttempt.callbackRes?.headers.get("Location")).toBe(
      `${ORIGIN}/?auth_error=reauth_account_mismatch`,
    );
    const accountsAfter = (db.sqlite.prepare("SELECT COUNT(*) as c FROM accounts").get() as { c: number }).c;
    expect(accountsAfter).toBe(accountsBefore);
    expect(
      await authenticate(
        new Request(`${ORIGIN}/api/runs`, { headers: { Cookie: jarA.header() } }),
        env,
        options,
      ),
    ).toBe(acctA);
    expect(
      await authenticateFresh(
        new Request(`${ORIGIN}/api/account`, { headers: { Cookie: jarA.header() } }),
        env,
        options,
      ),
    ).toBeNull();

    // 8. Cancelled reauth redirects cleanly to user returnTo (never leaks internal reauth marker)
    const startCancel = await handleAuth(
      new Request(`${ORIGIN}/api/auth/google/reauth`, {
        method: "POST",
        headers: {
          Origin: ORIGIN,
          "Sec-Fetch-Site": "same-origin",
          "Content-Type": "application/x-www-form-urlencoded",
          Cookie: jarA.header(),
        },
        body: new URLSearchParams({ returnTo: "/?tab=settings", linkProvider: "github" }).toString(),
      }),
      env,
      options,
    );
    jarA.absorb(startCancel);
    const cancelState = new URL(startCancel.headers.get("Location")!).searchParams.get("state")!;
    const cancelCb = await handleAuth(
      new Request(
        `${ORIGIN}/api/auth/google/callback?error=access_denied&state=${cancelState}&iss=https://accounts.google.com`,
        { headers: { Cookie: jarA.header() } },
      ),
      env,
      options,
    );
    expect(cancelCb.status).toBe(303);
    expect(cancelCb.headers.get("Location")).toBe(`${ORIGIN}/?tab=settings&auth_error=cancelled`);

    // 9. Session replaced (even for the same account) while reauth is in flight -> 401 session_changed
    behavior.googleSub = "g-owner-a";
    const startInFlight = await handleAuth(
      new Request(`${ORIGIN}/api/auth/google/reauth`, {
        method: "POST",
        headers: { Origin: ORIGIN, "Sec-Fetch-Site": "same-origin", Cookie: jarA.header() },
      }),
      env,
      options,
    );
    const inFlightUrl = new URL(startInFlight.headers.get("Location")!);
    const inFlightState = inFlightUrl.searchParams.get("state")!;
    const inFlightNonce = inFlightUrl.searchParams.get("nonce")!;
    const tempJar = new CookieJar();
    tempJar.absorb(startInFlight);
    const inFlightOauthCookie = `__Host-lockelab_oauth=${tempJar.get("__Host-lockelab_oauth")}`;

    // Replace session on jarA via a separate login for the same account
    await runOAuthFlow({ env, jar: jarA, provider: "google", action: "login", options });

    const staleBoundCb = await handleAuth(
      new Request(
        `${ORIGIN}/api/auth/google/callback?code=c:nonce:${inFlightNonce}&state=${inFlightState}&iss=https://accounts.google.com`,
        {
          headers: {
            Cookie: `${jarA.header()}; ${inFlightOauthCookie}`,
          },
        },
      ),
      env,
      options,
    );
    expect(staleBoundCb.status).toBe(401);
    expect(await staleBoundCb.json()).toEqual({ error: "session_changed" });
  });

  it("keeps rotated session if linkProvider becomes already linked before reauth callback completes", async () => {
    const db = new FakeD1Database();
    const env = makeEnv(db);
    let now = 1_770_000_000_000;
    const { mockFetch, jwksCache } = await createMockProviderFetch(
      { googleSub: "g-race-link", githubId: 90909 },
      () => now,
    );
    const options: AuthRuntimeOptions = { fetch: mockFetch, now: () => now, jwksCache };

    const jar = new CookieJar();
    await runOAuthFlow({ env, jar, provider: "google", action: "login", options });
    const accountId = await authenticate(
      new Request(`${ORIGIN}/api/runs`, { headers: { Cookie: jar.header() } }),
      env,
      options,
    );

    now += FRESH_AUTH_WINDOW_MS + 5_000;

    const startReauth = await handleAuth(
      new Request(`${ORIGIN}/api/auth/google/reauth`, {
        method: "POST",
        headers: {
          Origin: ORIGIN,
          "Sec-Fetch-Site": "same-origin",
          "Content-Type": "application/x-www-form-urlencoded",
          Cookie: jar.header(),
        },
        body: new URLSearchParams({ linkProvider: "github" }).toString(),
      }),
      env,
      options,
    );
    jar.absorb(startReauth);
    const authUrl = new URL(startReauth.headers.get("Location")!);
    const state = authUrl.searchParams.get("state")!;
    const nonce = authUrl.searchParams.get("nonce")!;

    // Simulate another session/tab linking GitHub while reauth was in flight
    db.sqlite
      .prepare(
        "INSERT INTO auth_identities (provider, provider_user_id, account_id, created_at) VALUES (?, ?, ?, ?)",
      )
      .run("github", "90909", accountId!, now);

    const cbRes = await handleAuth(
      new Request(
        `${ORIGIN}/api/auth/google/callback?code=c:nonce:${nonce}&state=${state}&iss=https://accounts.google.com`,
        { headers: { Cookie: jar.header() } },
      ),
      env,
      options,
    );
    expect(cbRes.status).toBe(409);
    expect(await cbRes.json()).toEqual({ error: "provider_already_linked" });
    jar.absorb(cbRes);

    // User still has the newly rotated fresh session cookie!
    expect(
      await authenticateFresh(
        new Request(`${ORIGIN}/api/account`, { headers: { Cookie: jar.header() } }),
        env,
        options,
      ),
    ).toBe(accountId);
  });
});

it("limits OAuth start bursts per source before writing more states", async () => {
  const env = makeEnv(new FakeD1Database());
  const start = (ip: string, time = 60000) => handleAuth(new Request(ORIGIN + "/api/auth/google/login", {
    method: "POST", headers: { Origin: ORIGIN, "CF-Connecting-IP": ip },
  }), env, { now: () => time });
  for (let i = 0; i < 12; i++) expect((await start("192.0.2.1")).status).toBe(303);
  expect((await start("192.0.2.1")).status).toBe(429);
  expect((await start("192.0.2.2")).status).toBe(303);
  expect((await start("192.0.2.1", 120000)).status).toBe(303);
});
