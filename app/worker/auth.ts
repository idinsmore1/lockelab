import * as oauth from "oauth4webapi";
import type { Env } from "./types";
import {
  AUTH_PROVIDERS,
  ProviderCallbackError,
  buildAuthorizationUrl,
  isAuthProvider,
  verifyProviderCallback,
  type AuthProvider,
  type ProviderCredentials,
} from "./auth-providers";

declare module "./types" {
  interface Env {
    AUTH_ENABLED?: string;
    AUTH_ALLOWED_ORIGINS?: string;
    APP_ORIGIN?: string;
    SESSION_SECRET?: string;
    GOOGLE_CLIENT_ID?: string;
    GOOGLE_CLIENT_SECRET?: string;
    GITHUB_CLIENT_ID?: string;
    GITHUB_CLIENT_SECRET?: string;
    DISCORD_CLIENT_ID?: string;
    DISCORD_CLIENT_SECRET?: string;
  }
}

export { AUTH_PROVIDERS, type AuthProvider } from "./auth-providers";

export const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days
export const FRESH_AUTH_WINDOW_MS = 10 * 60 * 1000; // 10 minutes
export const OAUTH_STATE_TTL_MS = 10 * 60 * 1000; // 10 minutes
const SESSION_TOUCH_INTERVAL_MS = 5 * 60 * 1000; // 5 minutes

const MAX_FORM_BODY_BYTES = 4096;
const MAX_COOKIE_HEADER_BYTES = 8192;
const MAX_CALLBACK_QUERY_BYTES = 4096;
const MAX_RETURN_TO_LENGTH = 512;
const MAX_CREDENTIAL_LENGTH = 512;
const MAX_OAUTH_CODE_LENGTH = 2048;

const TOKEN_RE = /^[A-Za-z0-9_-]{32,128}$/;
const STATE_RE = /^[A-Za-z0-9_-]{22,256}$/;
const CONTROL_CHAR_RE = /[\u0000-\u001f\u007f]/;

const HTTPS_SESSION_COOKIE = "__Host-lockelab_session";
const DEV_SESSION_COOKIE = "lockelab_session";
const HTTPS_OAUTH_COOKIE = "__Host-lockelab_oauth";
const DEV_OAUTH_COOKIE = "lockelab_oauth";

export interface AuthRuntimeOptions {
  fetch?: typeof fetch;
  now?: () => number;
  jwksCache?: oauth.JWKSCacheInput;
}

export interface SessionInfoResponse {
  accountId: string | null;
  providers: string[];
  freshUntil?: number;
}

interface SessionRecord {
  tokenHash: string;
  accountId: string;
  authenticatedAt: number;
  lastSeenAt: number;
  expiresAt: number;
}

interface SessionRow {
  account_id: string;
  authenticated_at: number;
  last_seen_at: number;
  expires_at: number;
  revoked_at: number | null;
}

interface OAuthStateRow {
  state_hash: string;
  browser_binding_hash: string;
  provider: AuthProvider;
  intent: "login" | "link";
  account_id: string | null;
  code_verifier: string;
  nonce: string | null;
  return_to: string;
  expires_at: number;
}

interface IdentityRow {
  provider: AuthProvider;
  account_id: string;
}

const textEncoder = new TextEncoder();

function toBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function toHex(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i += 1) {
    out += bytes[i].toString(16).padStart(2, "0");
  }
  return out;
}

function randomBase64Url(byteLength = 32): string {
  const bytes = new Uint8Array(byteLength);
  crypto.getRandomValues(bytes);
  return toBase64Url(bytes);
}

async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", textEncoder.encode(value));
  return toHex(new Uint8Array(digest));
}

async function hashSessionToken(token: string, env: Env): Promise<string> {
  const pepper = env.SESSION_SECRET?.trim();
  if (pepper && pepper.length <= MAX_CREDENTIAL_LENGTH) {
    const key = await crypto.subtle.importKey(
      "raw",
      textEncoder.encode(pepper),
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["sign"],
    );
    const sig = await crypto.subtle.sign("HMAC", key, textEncoder.encode(token));
    return toHex(new Uint8Array(sig));
  }
  return sha256Hex(token);
}

function timingSafeEqualString(a: string, b: string): boolean {
  const bytesA = textEncoder.encode(a);
  const bytesB = textEncoder.encode(b);
  if (bytesA.length !== bytesB.length) {
    return false;
  }
  let diff = 0;
  for (let i = 0; i < bytesA.length; i += 1) {
    diff |= bytesA[i] ^ bytesB[i];
  }
  return diff === 0;
}

function isHttpsRequest(requestUrl: URL): boolean {
  return requestUrl.protocol === "https:";
}

function sessionCookieName(requestUrl: URL): string {
  return isHttpsRequest(requestUrl) ? HTTPS_SESSION_COOKIE : DEV_SESSION_COOKIE;
}

function oauthCookieName(requestUrl: URL): string {
  return isHttpsRequest(requestUrl) ? HTTPS_OAUTH_COOKIE : DEV_OAUTH_COOKIE;
}

function formatCookie(
  name: string,
  value: string,
  requestUrl: URL,
  maxAgeSeconds: number,
): string {
  const parts = [
    `${name}=${value}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
    `Max-Age=${Math.max(0, Math.floor(maxAgeSeconds))}`,
  ];
  if (isHttpsRequest(requestUrl)) {
    parts.push("Secure");
  }
  return parts.join("; ");
}

function readCookie(request: Request, name: string): string | null {
  const raw = request.headers.get("cookie");
  if (!raw || raw.length > MAX_COOKIE_HEADER_BYTES) {
    return null;
  }
  const segments = raw.split(";");
  for (let i = 0; i < segments.length; i += 1) {
    const segment = segments[i].trim();
    if (!segment) continue;
    const eq = segment.indexOf("=");
    if (eq <= 0) continue;
    const key = segment.slice(0, eq).trim();
    if (key === name) {
      return segment.slice(eq + 1).trim();
    }
  }
  return null;
}

function baseHeaders(extra?: Headers): Headers {
  const headers = extra ? new Headers(extra) : new Headers();
  headers.set("Cache-Control", "no-store");
  headers.set("Pragma", "no-cache");
  headers.set("Vary", "Cookie");
  headers.set("X-Content-Type-Options", "nosniff");
  headers.set("Referrer-Policy", "no-referrer");
  return headers;
}

function jsonResponse(status: number, body: unknown, extraHeaders?: Headers): Response {
  const headers = baseHeaders(extraHeaders);
  headers.set("Content-Type", "application/json; charset=utf-8");
  return new Response(JSON.stringify(body), { status, headers });
}

function redirectResponse(location: string, extraHeaders?: Headers): Response {
  const headers = baseHeaders(extraHeaders);
  headers.set("Location", location);
  return new Response(null, { status: 303, headers });
}

function methodNotAllowed(allow: string): Response {
  const headers = baseHeaders();
  headers.set("Allow", allow);
  headers.set("Content-Type", "application/json; charset=utf-8");
  return new Response(JSON.stringify({ error: "method_not_allowed" }), { status: 405, headers });
}

function isBrowserNavigation(request: Request): boolean {
  const mode = request.headers.get("sec-fetch-mode")?.trim().toLowerCase();
  return mode === "navigate";
}

function readBoundedCredential(value: string | undefined): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > MAX_CREDENTIAL_LENGTH || CONTROL_CHAR_RE.test(trimmed)) {
    return null;
  }
  return trimmed;
}

function getProviderCredentials(env: Env, provider: AuthProvider): ProviderCredentials | null {
  if (!env.SESSION_SECRET?.trim() || env.SESSION_SECRET.trim().length > MAX_CREDENTIAL_LENGTH || !env.DB || env.CLOUD_ENABLED !== "true" || (env.AUTH_ENABLED !== undefined && env.AUTH_ENABLED !== "true")) {
    return null;
  }
  let clientId: string | null = null;
  let clientSecret: string | null = null;
  if (provider === "google") {
    clientId = readBoundedCredential(env.GOOGLE_CLIENT_ID);
    clientSecret = readBoundedCredential(env.GOOGLE_CLIENT_SECRET);
  } else if (provider === "github") {
    clientId = readBoundedCredential(env.GITHUB_CLIENT_ID);
    clientSecret = readBoundedCredential(env.GITHUB_CLIENT_SECRET);
  } else {
    clientId = readBoundedCredential(env.DISCORD_CLIENT_ID);
    clientSecret = readBoundedCredential(env.DISCORD_CLIENT_SECRET);
  }
  if (!clientId || !clientSecret) {
    return null;
  }
  return { clientId, clientSecret };
}

function isAuthEnabled(env: Env): boolean {
  if (!env.SESSION_SECRET?.trim() || env.SESSION_SECRET.trim().length > MAX_CREDENTIAL_LENGTH || !env.DB || env.CLOUD_ENABLED !== "true" || (env.AUTH_ENABLED !== undefined && env.AUTH_ENABLED !== "true")) {
    return false;
  }
  return AUTH_PROVIDERS.some((provider) => getProviderCredentials(env, provider) !== null);
}

function normalizeOrigin(raw: string): string | null {
  try {
    const parsed = new URL(raw.trim());
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
      return null;
    }
    return parsed.origin;
  } catch {
    return null;
  }
}

function isAllowedOrigin(requestUrl: URL, env: Env): boolean {
  const configuredRaw: string[] = [];
  if (env.AUTH_ALLOWED_ORIGINS?.trim()) {
    configuredRaw.push(...env.AUTH_ALLOWED_ORIGINS.split(","));
  }
  if (env.APP_ORIGIN?.trim()) {
    configuredRaw.push(env.APP_ORIGIN);
  }

  if (configuredRaw.length > 0) {
    const allowed = new Set<string>();
    for (const item of configuredRaw) {
      const normalized = normalizeOrigin(item);
      if (normalized) {
        allowed.add(normalized);
      }
    }
    return allowed.has(requestUrl.origin);
  }

  if (requestUrl.protocol === "https:") return false;
  if (
    requestUrl.protocol === "http:" &&
    (requestUrl.hostname === "localhost" || requestUrl.hostname === "127.0.0.1")
  ) {
    return true;
  }
  return false;
}

function validateSameOriginMutation(request: Request, requestUrl: URL): boolean {
  const secFetchSite = request.headers.get("sec-fetch-site")?.trim().toLowerCase();
  if (secFetchSite && secFetchSite !== "same-origin") {
    return false;
  }
  const origin = request.headers.get("origin")?.trim();
  if (origin && origin !== requestUrl.origin) {
    return false;
  }
  return true;
}

const REAUTH_RETURN_PREFIX = "reauth:";
const REAUTH_MARKER_RE = /^reauth:([0-9a-f]{64}):(|google|github|discord):(\/.*)$/;

interface ReauthMarker {
  sessionTokenHash: string;
  linkProvider: AuthProvider | null;
  returnTo: string;
}

function encodeReauthMarker(
  sessionTokenHash: string,
  linkProvider: AuthProvider | null,
  returnTo: string,
): string {
  return `${REAUTH_RETURN_PREFIX}${sessionTokenHash}:${linkProvider ?? ""}:${returnTo}`;
}

function parseReauthMarker(raw: string, requestUrl: URL): ReauthMarker | null {
  const match = REAUTH_MARKER_RE.exec(raw);
  if (!match) {
    return null;
  }
  const [, sessionTokenHash, rawLinkProvider, rawReturnTo] = match;
  if (rawLinkProvider !== "" && !isAuthProvider(rawLinkProvider)) {
    return null;
  }
  const returnTo = validateReturnTo(rawReturnTo, requestUrl);
  if (!returnTo) {
    return null;
  }
  return {
    sessionTokenHash,
    linkProvider: rawLinkProvider === "" ? null : rawLinkProvider,
    returnTo,
  };
}

function validateReturnTo(raw: string | null, requestUrl: URL): string | null {
  if (raw === null || raw === "") {
    return "/";
  }
  if (
    raw.length > MAX_RETURN_TO_LENGTH ||
    raw.startsWith(REAUTH_RETURN_PREFIX) ||
    !raw.startsWith("/") ||
    raw.startsWith("//") ||
    raw.includes("\\") ||
    CONTROL_CHAR_RE.test(raw)
  ) {
    return null;
  }
  try {
    const resolved = new URL(raw, requestUrl.origin);
    if (resolved.origin !== requestUrl.origin) {
      return null;
    }
    // Percent-encoding can expand a short path beyond the database limit.
    const normalized = `${resolved.pathname}${resolved.search}${resolved.hash}`;
    return normalized.length <= MAX_RETURN_TO_LENGTH ? normalized : null;
  } catch {
    return null;
  }
}

function buildReturnUrl(
  requestUrl: URL,
  returnTo: string,
  params: Record<string, string>,
): string {
  const safePath = validateReturnTo(returnTo, requestUrl) ?? "/";
  const target = new URL(safePath, requestUrl.origin);
  target.searchParams.delete("auth_error");
  target.searchParams.delete("auth_status");
  target.searchParams.delete("provider");
  for (const [key, value] of Object.entries(params)) {
    target.searchParams.set(key, value);
  }
  return target.toString();
}

async function readBoundedFormBody(
  request: Request,
): Promise<{ ok: true; params: URLSearchParams } | { ok: false; status: number; error: string }> {
  const declaredLen = request.headers.get("content-length");
  if (declaredLen !== null) {
    const parsedLen = Number(declaredLen);
    if (!Number.isFinite(parsedLen) || parsedLen < 0) {
      return { ok: false, status: 400, error: "invalid_content_length" };
    }
    if (parsedLen > MAX_FORM_BODY_BYTES) {
      return { ok: false, status: 413, error: "payload_too_large" };
    }
  }

  let bytes: Uint8Array;
  if (request.body) {
    const reader = request.body.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (!value || value.byteLength === 0) continue;
        total += value.byteLength;
        if (total > MAX_FORM_BODY_BYTES) {
          await reader.cancel().catch(() => {});
          return { ok: false, status: 413, error: "payload_too_large" };
        }
        chunks.push(value);
      }
    } finally {
      reader.releaseLock();
    }
    bytes = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.byteLength;
    }
  } else {
    bytes = new Uint8Array(0);
  }

  if (bytes.byteLength === 0) {
    return { ok: true, params: new URLSearchParams() };
  }

  const contentType = request.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() ?? "";
  if (contentType && contentType !== "application/x-www-form-urlencoded") {
    return { ok: false, status: 415, error: "unsupported_media_type" };
  }

  const text = new TextDecoder().decode(bytes);
  return { ok: true, params: new URLSearchParams(text) };
}

async function resolveActiveSession(
  request: Request,
  env: Env,
  requestUrl: URL,
  nowMs: number,
  touch: boolean,
): Promise<SessionRecord | null> {
  if (!isAuthEnabled(env)) {
    return null;
  }

  const rawToken = readCookie(request, sessionCookieName(requestUrl));
  if (!rawToken || !TOKEN_RE.test(rawToken)) {
    return null;
  }

  const tokenHash = await hashSessionToken(rawToken, env);
  const row = await env.DB.prepare(
    `SELECT account_id, authenticated_at, last_seen_at, expires_at, revoked_at
     FROM auth_sessions
     WHERE token_hash = ?
       AND NOT EXISTS (SELECT 1 FROM account_deletions WHERE account_id = auth_sessions.account_id)`,
  )
    .bind(tokenHash)
    .first<SessionRow>();

  if (!row || row.revoked_at !== null || row.expires_at <= nowMs) {
    return null;
  }

  if (touch && nowMs - row.last_seen_at >= SESSION_TOUCH_INTERVAL_MS) {
    await env.DB.prepare(
      `UPDATE auth_sessions
       SET last_seen_at = ?
       WHERE token_hash = ? AND revoked_at IS NULL AND expires_at > ?`,
    )
      .bind(nowMs, tokenHash, nowMs)
      .run();
  }

  return {
    tokenHash,
    accountId: row.account_id,
    authenticatedAt: row.authenticated_at,
    lastSeenAt: row.last_seen_at,
    expiresAt: row.expires_at,
  };
}

function isFreshSession(session: SessionRecord, nowMs: number): boolean {
  return nowMs - session.authenticatedAt <= FRESH_AUTH_WINDOW_MS;
}

function respondActionError(
  request: Request,
  requestUrl: URL,
  status: number,
  code: string,
  returnTo: string,
  extraHeaders?: Headers,
): Response {
  if (isBrowserNavigation(request)) {
    return redirectResponse(buildReturnUrl(requestUrl, returnTo, { auth_error: code }), extraHeaders);
  }
  return jsonResponse(status, { error: code }, extraHeaders);
}

function isUniqueConstraintError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return /UNIQUE constraint failed|PRIMARY KEY constraint failed|SQLITE_CONSTRAINT/i.test(message);
}

async function listAccountProviders(env: Env, accountId: string): Promise<AuthProvider[]> {
  const result = await env.DB.prepare(
    `SELECT provider FROM auth_identities WHERE account_id = ? ORDER BY provider ASC`,
  )
    .bind(accountId)
    .all<{ provider: string }>();

  const providers: AuthProvider[] = [];
  for (const row of result.results ?? []) {
    if (isAuthProvider(row.provider)) {
      providers.push(row.provider);
    }
  }
  return providers;
}

async function handleGetSession(
  request: Request,
  env: Env,
  requestUrl: URL,
  nowMs: number,
): Promise<Response> {
  const session = await resolveActiveSession(request, env, requestUrl, nowMs, false);
  if (!session) {
    const body: SessionInfoResponse = { accountId: null, providers: [] };
    return jsonResponse(200, body);
  }
  const providers = await listAccountProviders(env, session.accountId);
  const body: SessionInfoResponse = {
    accountId: session.accountId,
    providers,
    freshUntil: Math.min(session.expiresAt, session.authenticatedAt + FRESH_AUTH_WINDOW_MS),
  };
  return jsonResponse(200, body);
}

async function handleLogout(
  request: Request,
  env: Env,
  requestUrl: URL,
  nowMs: number,
): Promise<Response> {
  if (!validateSameOriginMutation(request, requestUrl)) {
    return jsonResponse(403, { error: "forbidden_origin" });
  }

  const headers = new Headers();
  headers.append("Set-Cookie", formatCookie(sessionCookieName(requestUrl), "", requestUrl, 0));
  headers.append("Set-Cookie", formatCookie(oauthCookieName(requestUrl), "", requestUrl, 0));

  const rawToken = readCookie(request, sessionCookieName(requestUrl));
  if (rawToken && TOKEN_RE.test(rawToken) && env.DB) {
    const tokenHash = await hashSessionToken(rawToken, env);
    const expected = request.headers.get("X-LockeLab-Account");
    const revoked = await env.DB.prepare(
      `UPDATE auth_sessions SET revoked_at = ? WHERE token_hash = ? AND revoked_at IS NULL
         AND (? IS NULL OR account_id = ?)`,
    ).bind(nowMs, tokenHash, expected, expected).run();
    if (expected !== null && !revoked.meta.changes) {
      return jsonResponse(401, { error: "session_changed" });
    }
  }

  if (isBrowserNavigation(request)) {
    return redirectResponse(buildReturnUrl(requestUrl, "/", { auth_status: "signed_out" }), headers);
  }
  return jsonResponse(200, { ok: true }, headers);
}

// Best-effort burst control before D1. Isolates do not share counters.
// Rotate on access and cap the map so unique sources cannot grow it indefinitely.
let startWindow = -1;
const starts = new Map<string, number>();
function allowOAuthStart(request: Request, now: number): boolean {
  const source = request.headers.get("CF-Connecting-IP");
  if (!source || source.length > 45) return true;
  const minute = Math.floor(now / 60000);
  if (minute !== startWindow) {
    starts.clear();
    startWindow = minute;
  }
  const count = starts.get(source) ?? 0;
  if (count >= 12) return false;
  if (!count && starts.size >= 1024) starts.delete(starts.keys().next().value!);
  starts.set(source, count + 1);
  return true;
}

async function beginOAuthFlow(params: {
  env: Env;
  requestUrl: URL;
  provider: AuthProvider;
  credentials: ProviderCredentials;
  dbIntent: "login" | "link";
  accountId: string | null;
  storedReturnTo: string;
  nowMs: number;
  extraHeaders?: Headers;
}): Promise<Response> {
  const state = oauth.generateRandomState();
  const codeVerifier = oauth.generateRandomCodeVerifier();
  const codeChallenge = await oauth.calculatePKCECodeChallenge(codeVerifier);
  const nonce = params.provider === "google" ? oauth.generateRandomNonce() : null;
  const browserBinding = randomBase64Url(32);

  const [stateHash, browserBindingHash] = await Promise.all([
    sha256Hex(state),
    sha256Hex(browserBinding),
  ]);

  const expiresAt = params.nowMs + OAUTH_STATE_TTL_MS;

  await params.env.DB.batch([
    params.env.DB.prepare(
      `INSERT INTO auth_oauth_states (
         state_hash,
         browser_binding_hash,
         provider,
         intent,
         account_id,
         code_verifier,
         nonce,
         return_to,
         created_at,
         expires_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).bind(
      stateHash,
      browserBindingHash,
      params.provider,
      params.dbIntent,
      params.accountId,
      codeVerifier,
      nonce,
      params.storedReturnTo,
      params.nowMs,
      expiresAt,
    ),
  ]);

  const redirectUri = `${params.requestUrl.origin}/api/auth/${params.provider}/callback`;
  const authUrl = buildAuthorizationUrl({
    provider: params.provider,
    credentials: params.credentials,
    redirectUri,
    state,
    codeChallenge,
    nonce,
  });

  const headers = params.extraHeaders ? new Headers(params.extraHeaders) : new Headers();
  headers.append(
    "Set-Cookie",
    formatCookie(
      oauthCookieName(params.requestUrl),
      browserBinding,
      params.requestUrl,
      Math.floor(OAUTH_STATE_TTL_MS / 1000),
    ),
  );
  return redirectResponse(authUrl, headers);
}

async function handleStartOAuth(
  request: Request,
  env: Env,
  requestUrl: URL,
  provider: AuthProvider,
  intent: "login" | "link" | "reauth",
  nowMs: number,
): Promise<Response> {
  const credentials = getProviderCredentials(env, provider);
  if (!credentials) {
    return respondActionError(request, requestUrl, 503, "auth_disabled", "/");
  }
  if (!isAllowedOrigin(requestUrl, env) || !validateSameOriginMutation(request, requestUrl)) {
    return jsonResponse(403, { error: "forbidden_origin" });
  }

  const parsedBody = await readBoundedFormBody(request);
  if (!parsedBody.ok) {
    return jsonResponse(parsedBody.status, { error: parsedBody.error });
  }

  const rawReturnTo = parsedBody.params.get("returnTo") ?? parsedBody.params.get("return_to");
  const returnTo = validateReturnTo(rawReturnTo, requestUrl);
  if (!returnTo) {
    return respondActionError(request, requestUrl, 400, "invalid_return_to", "/");
  }

  let linkProvider: AuthProvider | null = null;
  if (intent === "reauth") {
    const rawLinkProvider =
      parsedBody.params.get("linkProvider") ?? parsedBody.params.get("link_provider");
    if (rawLinkProvider !== null && rawLinkProvider !== "") {
      if (!isAuthProvider(rawLinkProvider)) {
        return respondActionError(request, requestUrl, 400, "invalid_link_provider", returnTo);
      }
      if (!getProviderCredentials(env, rawLinkProvider)) {
        return respondActionError(request, requestUrl, 503, "auth_disabled", returnTo);
      }
      linkProvider = rawLinkProvider;
    }
  }

  if (!allowOAuthStart(request, nowMs)) {
    return respondActionError(request, requestUrl, 429, "too_many_login_attempts", "/");
  }

  let dbIntent: "login" | "link" = "login";
  let stateAccountId: string | null = null;
  let storedReturnTo = returnTo;

  if (intent === "link") {
    const session = await resolveActiveSession(request, env, requestUrl, nowMs, false);
    if (!session) {
      return respondActionError(request, requestUrl, 401, "unauthenticated", returnTo);
    }
    const expectedAccount = parsedBody.params.get("accountId");
    if (expectedAccount !== null && expectedAccount !== session.accountId) {
      return respondActionError(request, requestUrl, 401, "session_changed", returnTo);
    }
    if (!isFreshSession(session, nowMs)) {
      return respondActionError(request, requestUrl, 403, "reauth_required", returnTo);
    }
    const existingProvider = await env.DB.prepare(
      `SELECT provider FROM auth_identities WHERE account_id = ? AND provider = ?`,
    )
      .bind(session.accountId, provider)
      .first<{ provider: string }>();
    if (existingProvider) {
      return respondActionError(request, requestUrl, 409, "provider_already_linked", returnTo);
    }
    dbIntent = "link";
    stateAccountId = session.accountId;
  } else if (intent === "reauth") {
    const session = await resolveActiveSession(request, env, requestUrl, nowMs, false);
    if (!session) {
      return respondActionError(request, requestUrl, 401, "unauthenticated", returnTo);
    }
    const expectedAccount = parsedBody.params.get("accountId");
    if (expectedAccount !== null && expectedAccount !== session.accountId) {
      return respondActionError(request, requestUrl, 401, "session_changed", returnTo);
    }
    const linked = await listAccountProviders(env, session.accountId);
    if (!linked.includes(provider)) {
      return respondActionError(request, requestUrl, 404, "provider_not_linked", returnTo);
    }
    if (linkProvider && linked.includes(linkProvider)) {
      return respondActionError(request, requestUrl, 409, "provider_already_linked", returnTo);
    }
    const encodedReturnTo = encodeReauthMarker(session.tokenHash, linkProvider, returnTo);
    if (encodedReturnTo.length > MAX_RETURN_TO_LENGTH) {
      return respondActionError(request, requestUrl, 400, "invalid_return_to", "/");
    }
    dbIntent = "link";
    stateAccountId = session.accountId;
    storedReturnTo = encodedReturnTo;
  }

  return beginOAuthFlow({
    env,
    requestUrl,
    provider,
    credentials,
    dbIntent,
    accountId: stateAccountId,
    storedReturnTo,
    nowMs,
  });
}

function revokeOtherSessions(env: Env, session: SessionRecord, nowMs: number, unlinked?: AuthProvider) {
  const revoke = `UPDATE auth_sessions SET revoked_at = ?
     WHERE account_id = ? AND token_hash <> ? AND revoked_at IS NULL AND expires_at > ?`;
  if (!unlinked) return env.DB.prepare(revoke).bind(nowMs, session.accountId, session.tokenHash, nowMs);
  // In an unlink batch this runs after the guarded DELETE. If a concurrent unlink won the race and
  // the last-provider guard kept this identity, the row still exists and nobody is signed out.
  return env.DB.prepare(
    `${revoke} AND NOT EXISTS (SELECT 1 FROM auth_identities WHERE account_id = ? AND provider = ?)`,
  ).bind(nowMs, session.accountId, session.tokenHash, nowMs, session.accountId, unlinked);
}

async function handleUnlink(
  request: Request,
  env: Env,
  requestUrl: URL,
  provider: AuthProvider,
  nowMs: number,
): Promise<Response> {
  if (!isAuthEnabled(env)) {
    return respondActionError(request, requestUrl, 503, "auth_disabled", "/");
  }
  if (!isAllowedOrigin(requestUrl, env) || !validateSameOriginMutation(request, requestUrl)) {
    return jsonResponse(403, { error: "forbidden_origin" });
  }

  const parsedBody = await readBoundedFormBody(request);
  if (!parsedBody.ok) {
    return jsonResponse(parsedBody.status, { error: parsedBody.error });
  }
  const rawReturnTo = parsedBody.params.get("returnTo") ?? parsedBody.params.get("return_to");
  const returnTo = validateReturnTo(rawReturnTo, requestUrl);
  if (!returnTo) {
    return respondActionError(request, requestUrl, 400, "invalid_return_to", "/");
  }

  const session = await resolveActiveSession(request, env, requestUrl, nowMs, false);
  if (!session) {
    return respondActionError(request, requestUrl, 401, "unauthenticated", returnTo);
  }
  const expectedAccount = parsedBody.params.get("accountId");
  if (expectedAccount !== null && expectedAccount !== session.accountId) {
    return respondActionError(request, requestUrl, 401, "session_changed", returnTo);
  }
  if (!isFreshSession(session, nowMs)) {
    return respondActionError(request, requestUrl, 403, "reauth_required", returnTo);
  }

  const linked = await listAccountProviders(env, session.accountId);
  if (!linked.includes(provider)) {
    return respondActionError(request, requestUrl, 404, "provider_not_linked", returnTo);
  }
  if (linked.length <= 1) {
    return respondActionError(request, requestUrl, 409, "last_provider", returnTo);
  }

  // Atomic guard ensures concurrent unlink requests can never remove the last sign-in method.
  const [result] = await env.DB.batch([
    env.DB.prepare(
      `DELETE FROM auth_identities
       WHERE account_id = ?
         AND provider = ?
         AND (SELECT COUNT(*) FROM auth_identities WHERE account_id = ?) > 1`,
    ).bind(session.accountId, provider, session.accountId),
    revokeOtherSessions(env, session, nowMs, provider),
  ]);

  if (!result.meta || result.meta.changes < 1) {
    return respondActionError(request, requestUrl, 409, "last_provider", returnTo);
  }

  return redirectResponse(
    buildReturnUrl(requestUrl, returnTo, { auth_status: "unlinked", provider }),
  );
}

async function resolveOrCreateAccountForLogin(
  env: Env,
  provider: AuthProvider,
  providerUserId: string,
  nowMs: number,
): Promise<string> {
  const existing = await env.DB.prepare(
    `SELECT account_id FROM auth_identities WHERE provider = ? AND provider_user_id = ?`,
  )
    .bind(provider, providerUserId)
    .first<{ account_id: string }>();

  if (existing) {
    return existing.account_id;
  }

  const newAccountId = crypto.randomUUID();
  try {
    await env.DB.batch([
      env.DB.prepare(`INSERT INTO accounts (id) VALUES (?)`).bind(newAccountId),
      env.DB.prepare(
        `INSERT INTO auth_identities (provider, provider_user_id, account_id, created_at)
         VALUES (?, ?, ?, ?)`,
      ).bind(provider, providerUserId, newAccountId, nowMs),
    ]);
    return newAccountId;
  } catch (error) {
    if (!isUniqueConstraintError(error)) {
      throw error;
    }
    // Concurrent first login for the same provider identity: look up the winner.
    const raced = await env.DB.prepare(
      `SELECT account_id FROM auth_identities WHERE provider = ? AND provider_user_id = ?`,
    )
      .bind(provider, providerUserId)
      .first<{ account_id: string }>();
    if (raced) {
      return raced.account_id;
    }
    throw error;
  }
}

async function handleCallback(
  request: Request,
  env: Env,
  requestUrl: URL,
  provider: AuthProvider,
  nowMs: number,
  options?: AuthRuntimeOptions,
): Promise<Response> {
  const clearOauthHeaders = new Headers();
  clearOauthHeaders.append(
    "Set-Cookie",
    formatCookie(oauthCookieName(requestUrl), "", requestUrl, 0),
  );

  const credentials = getProviderCredentials(env, provider);
  if (!credentials) {
    return jsonResponse(503, { error: "auth_disabled" }, clearOauthHeaders);
  }
  if (!isAllowedOrigin(requestUrl, env)) {
    return jsonResponse(403, { error: "forbidden_origin" }, clearOauthHeaders);
  }

  if (requestUrl.search.length > MAX_CALLBACK_QUERY_BYTES) {
    return respondActionError(request, requestUrl, 400, "invalid_callback", "/", clearOauthHeaders);
  }

  const stateParam = requestUrl.searchParams.get("state");
  const codeParam = requestUrl.searchParams.get("code");
  const errorParam = requestUrl.searchParams.get("error");
  const browserBinding = readCookie(request, oauthCookieName(requestUrl));

  if (
    !stateParam ||
    !STATE_RE.test(stateParam) ||
    !browserBinding ||
    !TOKEN_RE.test(browserBinding) ||
    (codeParam !== null && (codeParam.length > MAX_OAUTH_CODE_LENGTH || CONTROL_CHAR_RE.test(codeParam))) ||
    (errorParam !== null && (errorParam.length > 128 || CONTROL_CHAR_RE.test(errorParam)))
  ) {
    return respondActionError(request, requestUrl, 400, "invalid_state", "/", clearOauthHeaders);
  }

  const [stateHash, browserBindingHash] = await Promise.all([
    sha256Hex(stateParam),
    sha256Hex(browserBinding),
  ]);

  // Atomically consume the single-use OAuth state bound to this browser and provider.
  const stateRow = await env.DB.prepare(
    `DELETE FROM auth_oauth_states
     WHERE state_hash = ?
       AND browser_binding_hash = ?
       AND provider = ?
     RETURNING state_hash, browser_binding_hash, provider, intent, account_id, code_verifier, nonce, return_to, expires_at`,
  )
    .bind(stateHash, browserBindingHash, provider)
    .first<OAuthStateRow>();

  if (
    !stateRow ||
    !timingSafeEqualString(stateRow.state_hash, stateHash) ||
    !timingSafeEqualString(stateRow.browser_binding_hash, browserBindingHash)
  ) {
    return respondActionError(request, requestUrl, 400, "invalid_state", "/", clearOauthHeaders);
  }

  const isReauthState =
    stateRow.intent === "link" && stateRow.return_to.startsWith(REAUTH_RETURN_PREFIX);
  let reauthContext: ReauthMarker | null = null;
  let returnTo: string;
  if (isReauthState) {
    reauthContext = parseReauthMarker(stateRow.return_to, requestUrl);
    if (!reauthContext || !stateRow.account_id) {
      return respondActionError(request, requestUrl, 400, "invalid_state", "/", clearOauthHeaders);
    }
    returnTo = reauthContext.returnTo;
  } else {
    returnTo = validateReturnTo(stateRow.return_to, requestUrl) ?? "/";
  }
  if (stateRow.expires_at <= nowMs) {
    return respondActionError(
      request,
      requestUrl,
      400,
      "expired_state",
      returnTo,
      clearOauthHeaders,
    );
  }

  let verifiedUserId: string;
  try {
    const verified = await verifyProviderCallback({
      provider,
      credentials,
      callbackUrl: requestUrl,
      redirectUri: `${requestUrl.origin}/api/auth/${provider}/callback`,
      expectedState: stateParam,
      codeVerifier: stateRow.code_verifier,
      expectedNonce: stateRow.nonce,
      fetchImpl: options?.fetch,
      now: options?.now,
      jwksCache: options?.jwksCache,
    });
    verifiedUserId = verified.providerUserId;
  } catch (error) {
    if (error instanceof ProviderCallbackError) {
      if (error.code === "cancelled") {
        return redirectResponse(
          buildReturnUrl(requestUrl, returnTo, { auth_error: "cancelled" }),
          clearOauthHeaders,
        );
      }
      const status =
        error.code === "invalid_callback" || error.code === "provider_error" ? 400 : 502;
      return respondActionError(
        request,
        requestUrl,
        status,
        error.code,
        returnTo,
        clearOauthHeaders,
      );
    }
    return respondActionError(
      request,
      requestUrl,
      502,
      "identity_verification_failed",
      returnTo,
      clearOauthHeaders,
    );
  }

  if (reauthContext !== null) {
    if (!stateRow.account_id) {
      return respondActionError(
        request,
        requestUrl,
        400,
        "invalid_state",
        returnTo,
        clearOauthHeaders,
      );
    }

    const activeSession = await resolveActiveSession(request, env, requestUrl, nowMs, false);
    if (
      !activeSession ||
      activeSession.accountId !== stateRow.account_id ||
      !timingSafeEqualString(activeSession.tokenHash, reauthContext.sessionTokenHash)
    ) {
      return respondActionError(
        request,
        requestUrl,
        401,
        "session_changed",
        returnTo,
        clearOauthHeaders,
      );
    }

    const identity = await env.DB.prepare(
      `SELECT account_id FROM auth_identities WHERE provider = ? AND provider_user_id = ?`,
    )
      .bind(provider, verifiedUserId)
      .first<{ account_id: string }>();

    if (!identity || identity.account_id !== activeSession.accountId) {
      return respondActionError(
        request,
        requestUrl,
        403,
        "reauth_account_mismatch",
        returnTo,
        clearOauthHeaders,
      );
    }

    const newSessionToken = randomBase64Url(32);
    const newTokenHash = await hashSessionToken(newSessionToken, env);
    const sessionExpiresAt = nowMs + SESSION_TTL_MS;

    const rotateResults = await env.DB.batch([
      env.DB.prepare(
        `INSERT INTO auth_sessions (
           token_hash,
           account_id,
           created_at,
           authenticated_at,
           last_seen_at,
           expires_at,
           revoked_at
         )
         SELECT ?, account_id, ?, ?, ?, ?, NULL
         FROM auth_sessions
         WHERE token_hash = ?
           AND account_id = ?
           AND revoked_at IS NULL
           AND expires_at > ?`,
      ).bind(
        newTokenHash,
        nowMs,
        nowMs,
        nowMs,
        sessionExpiresAt,
        activeSession.tokenHash,
        activeSession.accountId,
        nowMs,
      ),
      env.DB.prepare(
        `UPDATE auth_sessions
         SET revoked_at = ?
         WHERE token_hash = ?
           AND account_id = ?
           AND revoked_at IS NULL`,
      ).bind(nowMs, activeSession.tokenHash, activeSession.accountId),
    ]);

    if (!rotateResults[0]?.meta || rotateResults[0].meta.changes < 1) {
      return respondActionError(
        request,
        requestUrl,
        401,
        "session_changed",
        returnTo,
        clearOauthHeaders,
      );
    }

    const sessionCookieHeader = formatCookie(
      sessionCookieName(requestUrl),
      newSessionToken,
      requestUrl,
      Math.floor(SESSION_TTL_MS / 1000),
    );

    if (reauthContext.linkProvider) {
      const linkCredentials = getProviderCredentials(env, reauthContext.linkProvider);
      if (!linkCredentials) {
        const errHeaders = new Headers(clearOauthHeaders);
        errHeaders.append("Set-Cookie", sessionCookieHeader);
        return respondActionError(
          request,
          requestUrl,
          503,
          "auth_disabled",
          returnTo,
          errHeaders,
        );
      }

      const existingLink = await env.DB.prepare(
        `SELECT provider FROM auth_identities WHERE account_id = ? AND provider = ?`,
      )
        .bind(activeSession.accountId, reauthContext.linkProvider)
        .first<{ provider: string }>();

      if (existingLink) {
        const errHeaders = new Headers(clearOauthHeaders);
        errHeaders.append("Set-Cookie", sessionCookieHeader);
        return respondActionError(
          request,
          requestUrl,
          409,
          "provider_already_linked",
          returnTo,
          errHeaders,
        );
      }

      const linkStartHeaders = new Headers();
      linkStartHeaders.append("Set-Cookie", sessionCookieHeader);
      return beginOAuthFlow({
        env,
        requestUrl,
        provider: reauthContext.linkProvider,
        credentials: linkCredentials,
        dbIntent: "link",
        accountId: activeSession.accountId,
        storedReturnTo: returnTo,
        nowMs,
        extraHeaders: linkStartHeaders,
      });
    }

    const responseHeaders = new Headers(clearOauthHeaders);
    responseHeaders.append("Set-Cookie", sessionCookieHeader);
    return redirectResponse(
      buildReturnUrl(requestUrl, returnTo, { auth_status: "reauthenticated", provider }),
      responseHeaders,
    );
  }

  if (stateRow.intent === "link") {
    if (!stateRow.account_id) {
      return respondActionError(
        request,
        requestUrl,
        400,
        "invalid_state",
        returnTo,
        clearOauthHeaders,
      );
    }

    const activeSession = await resolveActiveSession(request, env, requestUrl, nowMs, false);
    if (!activeSession || activeSession.accountId !== stateRow.account_id) {
      return respondActionError(
        request,
        requestUrl,
        401,
        "session_changed",
        returnTo,
        clearOauthHeaders,
      );
    }
    if (!isFreshSession(activeSession, nowMs)) {
      return respondActionError(
        request,
        requestUrl,
        403,
        "reauth_required",
        returnTo,
        clearOauthHeaders,
      );
    }

    const existingIdentity = await env.DB.prepare(
      `SELECT provider, account_id FROM auth_identities WHERE provider = ? AND provider_user_id = ?`,
    )
      .bind(provider, verifiedUserId)
      .first<IdentityRow>();

    if (existingIdentity) {
      const code =
        existingIdentity.account_id === stateRow.account_id
          ? "provider_already_linked"
          : "identity_already_linked";
      return respondActionError(request, requestUrl, 409, code, returnTo, clearOauthHeaders);
    }

    const existingForAccount = await env.DB.prepare(
      `SELECT provider, account_id FROM auth_identities WHERE account_id = ? AND provider = ?`,
    )
      .bind(stateRow.account_id, provider)
      .first<IdentityRow>();

    if (existingForAccount) {
      return respondActionError(
        request,
        requestUrl,
        409,
        "provider_already_linked",
        returnTo,
        clearOauthHeaders,
      );
    }

    try {
      await env.DB.prepare(
        `INSERT INTO auth_identities (provider, provider_user_id, account_id, created_at)
         VALUES (?, ?, ?, ?)`,
      )
        .bind(provider, verifiedUserId, stateRow.account_id, nowMs)
        .run();
    } catch (error) {
      if (isUniqueConstraintError(error)) {
        const collision = await env.DB.prepare(
          `SELECT account_id FROM auth_identities WHERE provider = ? AND provider_user_id = ?`,
        )
          .bind(provider, verifiedUserId)
          .first<{ account_id: string }>();
        const code =
          collision && collision.account_id !== stateRow.account_id
            ? "identity_already_linked"
            : "provider_already_linked";
        return respondActionError(request, requestUrl, 409, code, returnTo, clearOauthHeaders);
      }
      throw error;
    }

    return redirectResponse(
      buildReturnUrl(requestUrl, returnTo, { auth_status: "linked", provider }),
      clearOauthHeaders,
    );
  }

  // Login flow: resolve existing account or create a new account (never merge by email).
  const accountId = await resolveOrCreateAccountForLogin(env, provider, verifiedUserId, nowMs);

  // Rotate any prior session token sent by this browser to prevent session fixation
  // and cleanly isolate account switches.
  const priorRawToken = readCookie(request, sessionCookieName(requestUrl));
  const priorTokenHash =
    priorRawToken && TOKEN_RE.test(priorRawToken)
      ? await hashSessionToken(priorRawToken, env)
      : null;

  const newSessionToken = randomBase64Url(32);
  const newTokenHash = await hashSessionToken(newSessionToken, env);
  const sessionExpiresAt = nowMs + SESSION_TTL_MS;

  const sessionWrites: D1PreparedStatement[] = [];
  if (priorTokenHash) {
    sessionWrites.push(
      env.DB.prepare(
        `UPDATE auth_sessions SET revoked_at = ? WHERE token_hash = ? AND revoked_at IS NULL`,
      ).bind(nowMs, priorTokenHash),
    );
  }
  sessionWrites.push(
    env.DB.prepare(
      `INSERT INTO auth_sessions (
         token_hash,
         account_id,
         created_at,
         authenticated_at,
         last_seen_at,
         expires_at,
         revoked_at
       ) VALUES (?, ?, ?, ?, ?, ?, NULL)`,
    ).bind(newTokenHash, accountId, nowMs, nowMs, nowMs, sessionExpiresAt),
  );
  await env.DB.batch(sessionWrites);

  const responseHeaders = new Headers(clearOauthHeaders);
  responseHeaders.append(
    "Set-Cookie",
    formatCookie(
      sessionCookieName(requestUrl),
      newSessionToken,
      requestUrl,
      Math.floor(SESSION_TTL_MS / 1000),
    ),
  );

  return redirectResponse(
    buildReturnUrl(requestUrl, returnTo, { auth_status: "signed_in", provider }),
    responseHeaders,
  );
}

/**
 * Resolves the authenticated LockeLab account ID from the request's session cookie,
 * or returns null when unauthenticated, revoked, expired, or auth is disabled.
 */
export async function authenticate(
  request: Request,
  env: Env,
  options?: AuthRuntimeOptions,
): Promise<string | null> {
  let requestUrl: URL;
  try {
    requestUrl = new URL(request.url);
  } catch {
    return null;
  }
  const nowMs = options?.now ? options.now() : Date.now();
  const session = await resolveActiveSession(request, env, requestUrl, nowMs, true);
  return session?.accountId ?? null;
}

/**
 * Resolves the authenticated LockeLab account ID only when the session is active
 * and completed a provider sign-in flow within FRESH_AUTH_WINDOW_MS. That proves the linked
 * identity, not a fresh password entry: Google, GitHub and Discord can all reuse a browser's
 * existing provider session, and none offers a documented way to force re-entry.
 * Returns null when unauthenticated, stale, revoked, expired, or auth is disabled.
 */
export async function authenticateFresh(
  request: Request,
  env: Env,
  options?: AuthRuntimeOptions,
): Promise<string | null> {
  let requestUrl: URL;
  try {
    requestUrl = new URL(request.url);
  } catch {
    return null;
  }
  const nowMs = options?.now ? options.now() : Date.now();
  const session = await resolveActiveSession(request, env, requestUrl, nowMs, false);
  if (!session || !isFreshSession(session, nowMs)) {
    return null;
  }
  return session.accountId;
}

/**
 * Handles all /api/auth/* routes:
 * - GET  /api/auth/session
 * - POST /api/auth/logout or /api/auth/logout-others
 * - POST /api/auth/{google|github|discord}/{login|link|reauth|unlink}
 * - GET  /api/auth/{google|github|discord}/callback
 */
export async function handleAuth(request: Request, env: Env, options?: AuthRuntimeOptions): Promise<Response> {
  try {
    return await routeAuth(request, env, options);
  } catch (error) {
    // Account deletion may have committed during the provider round trip.
    if (!/ACCOUNT_DELETED|FOREIGN KEY constraint failed/i.test(String(error))) throw error;
    return respondActionError(request, new URL(request.url), 401, "session_changed", "/");
  }
}

async function routeAuth(
  request: Request,
  env: Env,
  options?: AuthRuntimeOptions,
): Promise<Response> {
  let requestUrl: URL;
  try {
    requestUrl = new URL(request.url);
  } catch {
    return jsonResponse(400, { error: "invalid_url" });
  }

  const nowMs = options?.now ? options.now() : Date.now();
  const pathname = requestUrl.pathname;

  if (pathname === "/api/auth/session") {
    if (request.method !== "GET") {
      return methodNotAllowed("GET");
    }
    return handleGetSession(request, env, requestUrl, nowMs);
  }

  if (pathname === "/api/auth/logout-others") {
    if (request.method !== "POST") return methodNotAllowed("POST");
    if (!isAuthEnabled(env)) return jsonResponse(503, { error: "auth_disabled" });
    if (!isAllowedOrigin(requestUrl, env) || !validateSameOriginMutation(request, requestUrl)) {
      return jsonResponse(403, { error: "forbidden_origin" });
    }
    const expected = request.headers.get("X-LockeLab-Account");
    if (!expected) return jsonResponse(400, { error: "account_header_required" });
    const session = await resolveActiveSession(request, env, requestUrl, nowMs, false);
    if (!session || session.accountId !== expected) return jsonResponse(401, { error: "session_changed" });
    if (!isFreshSession(session, nowMs)) return jsonResponse(403, { error: "reauth_required" });
    await revokeOtherSessions(env, session, nowMs).run();
    return jsonResponse(200, { ok: true });
  }

  if (pathname === "/api/auth/logout") {
    if (request.method !== "POST") {
      return methodNotAllowed("POST");
    }
    return handleLogout(request, env, requestUrl, nowMs);
  }

  const prefix = "/api/auth/";
  if (!pathname.startsWith(prefix)) {
    return jsonResponse(404, { error: "not_found" });
  }

  const segments = pathname.slice(prefix.length).split("/");
  if (segments.length !== 2) {
    return jsonResponse(404, { error: "not_found" });
  }

  const [rawProvider, action] = segments;
  if (!isAuthProvider(rawProvider)) {
    return jsonResponse(404, { error: "not_found" });
  }

  if (action === "login" || action === "link" || action === "reauth") {
    if (request.method !== "POST") {
      return methodNotAllowed("POST");
    }
    return handleStartOAuth(request, env, requestUrl, rawProvider, action, nowMs);
  }

  if (action === "unlink") {
    if (request.method !== "POST") {
      return methodNotAllowed("POST");
    }
    return handleUnlink(request, env, requestUrl, rawProvider, nowMs);
  }

  if (action === "callback") {
    if (request.method !== "GET") {
      return methodNotAllowed("GET");
    }
    return handleCallback(request, env, requestUrl, rawProvider, nowMs, options);
  }

  return jsonResponse(404, { error: "not_found" });
}
