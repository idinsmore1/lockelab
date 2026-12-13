import * as oauth from "oauth4webapi";

export const AUTH_PROVIDERS = ["google", "github", "discord"] as const;
export type AuthProvider = (typeof AUTH_PROVIDERS)[number];

export interface ProviderCredentials {
  clientId: string;
  clientSecret: string;
}

export interface ProviderAuthUrlParams {
  provider: AuthProvider;
  credentials: ProviderCredentials;
  redirectUri: string;
  state: string;
  codeChallenge: string;
  nonce: string | null;
}

export interface VerifyCallbackParams {
  provider: AuthProvider;
  credentials: ProviderCredentials;
  callbackUrl: URL;
  redirectUri: string;
  expectedState: string;
  codeVerifier: string;
  expectedNonce: string | null;
  fetchImpl?: typeof fetch;
  now?: () => number;
  jwksCache?: oauth.JWKSCacheInput;
}

export interface VerifiedProviderIdentity {
  providerUserId: string;
}

export type ProviderErrorCode =
  | "cancelled"
  | "provider_error"
  | "invalid_callback"
  | "github_credentials"
  | "github_callback"
  | "github_code"
  | "github_unreachable"
  | "github_profile_denied"
  | "github_profile_unreachable"
  | "token_exchange_failed"
  | "identity_verification_failed";

export class ProviderCallbackError extends Error {
  readonly code: ProviderErrorCode;

  constructor(code: ProviderErrorCode, message: string) {
    super(message);
    this.name = "ProviderCallbackError";
    this.code = code;
  }
}

const MAX_PROVIDER_JSON_BYTES = 64 * 1024;
const PROVIDER_FETCH_TIMEOUT_MS = 10_000;
const CONTROL_CHAR_RE = /[\u0000-\u001f\u007f]/;
const DISCORD_SNOWFLAKE_RE = /^\d{1,32}$/;
const USER_AGENT = "LockeLab-Auth/1.0";

const AUTHORIZATION_SERVERS: Record<AuthProvider, oauth.AuthorizationServer> = {
  google: {
    issuer: "https://accounts.google.com",
    authorization_endpoint: "https://accounts.google.com/o/oauth2/v2/auth",
    token_endpoint: "https://oauth2.googleapis.com/token",
    jwks_uri: "https://www.googleapis.com/oauth2/v3/certs",
  },
  github: {
    issuer: "https://github.com/login/oauth",
    authorization_endpoint: "https://github.com/login/oauth/authorize",
    token_endpoint: "https://github.com/login/oauth/access_token",
  },
  discord: {
    issuer: "https://discord.com",
    authorization_endpoint: "https://discord.com/oauth2/authorize",
    token_endpoint: "https://discord.com/api/oauth2/token",
  },
};

const GITHUB_USER_URL = new URL("https://api.github.com/user");
const DISCORD_USER_URL = new URL("https://discord.com/api/v10/users/@me");

// Isolate-local JWKS cache shared across Google OIDC verifications to avoid
// fetching Google's public keys on every callback.
const defaultGoogleJwksCache: oauth.JWKSCacheInput = {};

export function isAuthProvider(value: string): value is AuthProvider {
  return value === "google" || value === "github" || value === "discord";
}

export function buildAuthorizationUrl(params: ProviderAuthUrlParams): string {
  const as = AUTHORIZATION_SERVERS[params.provider];
  const endpoint = as.authorization_endpoint;
  if (!endpoint) {
    throw new Error(`Missing authorization endpoint for provider: ${params.provider}`);
  }

  const url = new URL(endpoint);
  url.searchParams.set("client_id", params.credentials.clientId);
  url.searchParams.set("redirect_uri", params.redirectUri);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("state", params.state);
  url.searchParams.set("code_challenge", params.codeChallenge);
  url.searchParams.set("code_challenge_method", "S256");

  if (params.provider === "google") {
    if (!params.nonce) {
      throw new Error("Google OIDC authorization request requires a nonce.");
    }
    // Minimal OIDC scope: stable `sub` claim in ID token only (no email/profile).
    url.searchParams.set("scope", "openid");
    url.searchParams.set("nonce", params.nonce);
    url.searchParams.set("prompt", "select_account");
  } else if (params.provider === "discord") {
    // Minimal Discord scope: stable snowflake `id` from /users/@me only (no email).
    url.searchParams.set("scope", "identify");
    url.searchParams.set("prompt", "consent");
  }
  // GitHub: intentionally omit `scope` (empty scope grants read-only access to
  // public user profile and stable numeric `id` via /user without email/repo access).

  return url.toString();
}

function createProviderFetch(fetchImpl?: typeof fetch) {
  const baseFetch = fetchImpl ?? globalThis.fetch;
  return async <Method extends string, BodyType>(
    url: string,
    init: oauth.CustomFetchOptions<Method, BodyType>,
  ): Promise<Response> => {
    const requestInit: RequestInit = {
      method: init.method,
      headers: init.headers,
      body: init.body as BodyInit | null | undefined,
      redirect: "manual",
    };
    if (init.signal) {
      requestInit.signal = init.signal;
    } else if (typeof AbortSignal !== "undefined" && typeof AbortSignal.timeout === "function") {
      requestInit.signal = AbortSignal.timeout(PROVIDER_FETCH_TIMEOUT_MS);
    }
    return baseFetch(url, requestInit);
  };
}

async function readBoundedJson(response: Response): Promise<Record<string, unknown>> {
  const contentLength = response.headers.get("content-length");
  if (contentLength) {
    const declared = Number(contentLength);
    if (Number.isFinite(declared) && declared > MAX_PROVIDER_JSON_BYTES) {
      throw new ProviderCallbackError("identity_verification_failed", "Provider response exceeded byte limit.");
    }
  }

  let bytes: Uint8Array;
  if (response.body) {
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (!value || value.byteLength === 0) continue;
        total += value.byteLength;
        if (total > MAX_PROVIDER_JSON_BYTES) {
          await reader.cancel().catch(() => {});
          throw new ProviderCallbackError("identity_verification_failed", "Provider response exceeded byte limit.");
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
    const buf = await response.arrayBuffer();
    if (buf.byteLength > MAX_PROVIDER_JSON_BYTES) {
      throw new ProviderCallbackError("identity_verification_failed", "Provider response exceeded byte limit.");
    }
    bytes = new Uint8Array(buf);
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    throw new ProviderCallbackError("identity_verification_failed", "Provider returned invalid JSON.");
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new ProviderCallbackError("identity_verification_failed", "Provider returned unexpected payload.");
  }
  return parsed as Record<string, unknown>;
}

function buildClient(credentials: ProviderCredentials, now?: () => number): oauth.Client {
  const client: oauth.Client = {
    client_id: credentials.clientId,
    token_endpoint_auth_method: "client_secret_post",
  };
  if (now) {
    client[oauth.clockSkew] = Math.round((now() - Date.now()) / 1000);
  }
  return client;
}

export async function verifyProviderCallback(params: VerifyCallbackParams): Promise<VerifiedProviderIdentity> {
  // Use a fresh AS object when an explicit jwksCache is supplied (e.g. isolated tests)
  // so oauth4webapi's internal WeakMap(as -> jwks) stays scoped to that cache.
  const as = params.jwksCache
    ? { ...AUTHORIZATION_SERVERS[params.provider] }
    : AUTHORIZATION_SERVERS[params.provider];
  const client = buildClient(params.credentials, params.now);
  const customFetchImpl = createProviderFetch(params.fetchImpl);

  let callbackParams: URLSearchParams;
  try {
    callbackParams = oauth.validateAuthResponse(as, client, params.callbackUrl, params.expectedState);
  } catch (error) {
    if (error instanceof oauth.AuthorizationResponseError) {
      if (error.error === "access_denied") {
        throw new ProviderCallbackError("cancelled", "Sign-in was cancelled at the provider.");
      }
      throw new ProviderCallbackError("provider_error", "Provider returned an authorization error.");
    }
    throw new ProviderCallbackError("invalid_callback", "Authorization callback validation failed.");
  }

  let tokenResponse: Response;
  try {
    tokenResponse = await oauth.authorizationCodeGrantRequest(
      as,
      client,
      oauth.ClientSecretPost(params.credentials.clientSecret),
      callbackParams,
      params.redirectUri,
      params.codeVerifier,
      { [oauth.customFetch]: customFetchImpl },
    );
  } catch {
    throw new ProviderCallbackError(params.provider === "github" ? "github_unreachable" : "token_exchange_failed", "Failed to reach provider token endpoint.");
  }

  if (params.provider === "google") {
    if (!params.expectedNonce) {
      throw new ProviderCallbackError("invalid_callback", "Missing OIDC nonce for Google sign-in.");
    }
    let tokenResult: oauth.TokenEndpointResponse;
    try {
      tokenResult = await oauth.processAuthorizationCodeResponse(as, client, tokenResponse, {
        expectedNonce: params.expectedNonce,
        requireIdToken: true,
      });
    } catch {
      throw new ProviderCallbackError("token_exchange_failed", "Google token or ID token validation failed.");
    }

    try {
      await oauth.validateApplicationLevelSignature(as, tokenResponse, {
        [oauth.customFetch]: customFetchImpl,
        [oauth.jwksCache]: params.jwksCache ?? defaultGoogleJwksCache,
      });
    } catch {
      throw new ProviderCallbackError("identity_verification_failed", "Google ID token signature verification failed.");
    }

    const claims = oauth.getValidatedIdTokenClaims(tokenResult);
    const sub = typeof claims?.sub === "string" ? claims.sub.trim() : "";
    if (!sub || sub.length > 255 || CONTROL_CHAR_RE.test(sub)) {
      throw new ProviderCallbackError("identity_verification_failed", "Google ID token missing valid subject.");
    }
    return { providerUserId: sub };
  }

  let tokenResult: oauth.TokenEndpointResponse;
  try {
    tokenResult = await oauth.processAuthorizationCodeResponse(as, client, tokenResponse);
  } catch (error) {
    // GitHub may return HTTP 200 with an OAuth error instead of an access token.
    // Only translate known codes. Never log the response or pass its text to the browser.
    if (params.provider === "github") {
      const cause = error instanceof oauth.OperationProcessingError ? error.cause as { body?: { error?: unknown } } | undefined : undefined;
      const code = error instanceof oauth.ResponseBodyError ? error.error : cause?.body?.error;
      if (code === "incorrect_client_credentials") throw new ProviderCallbackError("github_credentials", "GitHub rejected the app credentials.");
      if (code === "redirect_uri_mismatch") throw new ProviderCallbackError("github_callback", "GitHub rejected the callback address.");
      if (code === "bad_verification_code") throw new ProviderCallbackError("github_code", "GitHub rejected the authorization code.");
    }
    throw new ProviderCallbackError("token_exchange_failed", "Provider token exchange failed.");
  }

  if (params.provider === "github") {
    const headers = new Headers({
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
      "User-Agent": USER_AGENT,
    });
    let userResponse: Response;
    try {
      userResponse = await oauth.protectedResourceRequest(
        tokenResult.access_token,
        "GET",
        GITHUB_USER_URL,
        headers,
        undefined,
        { [oauth.customFetch]: customFetchImpl },
      );
    } catch {
      throw new ProviderCallbackError("github_profile_unreachable", "GitHub user identity request failed.");
    }
    if (!userResponse.ok) {
      throw new ProviderCallbackError("github_profile_denied", "GitHub user identity endpoint returned an error.");
    }
    const payload = await readBoundedJson(userResponse);
    const rawId = payload.id;
    if (typeof rawId !== "number" || !Number.isSafeInteger(rawId) || rawId <= 0) {
      throw new ProviderCallbackError("identity_verification_failed", "GitHub user payload missing valid numeric id.");
    }
    return { providerUserId: String(rawId) };
  }

  // Discord
  const headers = new Headers({
    Accept: "application/json",
    "User-Agent": USER_AGENT,
  });
  let userResponse: Response;
  try {
    userResponse = await oauth.protectedResourceRequest(
      tokenResult.access_token,
      "GET",
      DISCORD_USER_URL,
      headers,
      undefined,
      { [oauth.customFetch]: customFetchImpl },
    );
  } catch {
    throw new ProviderCallbackError("identity_verification_failed", "Discord user identity request failed.");
  }
  if (!userResponse.ok) {
    throw new ProviderCallbackError("identity_verification_failed", "Discord user identity endpoint returned an error.");
  }
  const payload = await readBoundedJson(userResponse);
  const rawId = payload.id;
  if (typeof rawId !== "string" || !DISCORD_SNOWFLAKE_RE.test(rawId)) {
    throw new ProviderCallbackError("identity_verification_failed", "Discord user payload missing valid snowflake id.");
  }
  return { providerUserId: rawId };
}
