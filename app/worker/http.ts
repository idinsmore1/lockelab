import { readBoundedBody } from "./binary";
import type { ApiErrorBody } from "./types";

const SAFE_METHODS = new Set(["GET", "HEAD"]);
const JSON_MEDIA_TYPE = "application/json";

export const HTTPS_SESSION_COOKIE = "__Host-lockelab_session";
export const DEV_SESSION_COOKIE = "lockelab_session";
export const HTTPS_OAUTH_COOKIE = "__Host-lockelab_oauth";
export const DEV_OAUTH_COOKIE = "lockelab_oauth";

/**
 * Enforces `Cache-Control: no-store` and privacy/security headers on every API response,
 * while preserving status, body, and all existing headers (including multiple Set-Cookie headers).
 */
export function enforceNoStore(response: Response): Response {
  const headers = new Headers(response.headers);
  headers.set("Cache-Control", "no-store");
  headers.set("Pragma", "no-cache");
  headers.set("X-Content-Type-Options", "nosniff");
  headers.set("Content-Security-Policy", "default-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'");
  headers.set("X-Frame-Options", "DENY");
  headers.set("Referrer-Policy", "no-referrer");

  const existingVary = headers.get("Vary");
  if (!existingVary) {
    headers.set("Vary", "Cookie, Origin");
  } else {
    const tokens = new Set(existingVary.split(",").map((part) => part.trim().toLowerCase()));
    const merged = [existingVary.trim()];
    if (!tokens.has("cookie")) merged.push("Cookie");
    if (!tokens.has("origin")) merged.push("Origin");
    headers.set("Vary", merged.join(", "));
  }

  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

export function jsonResponse(status: number, body: unknown, extraHeaders?: HeadersInit): Response {
  const headers = new Headers(extraHeaders);
  headers.set("Content-Type", "application/json; charset=utf-8");
  return enforceNoStore(new Response(JSON.stringify(body), { status, headers }));
}

export function methodNotAllowed(
  allow: string,
  body: unknown = { error: "Method not allowed.", code: "METHOD_NOT_ALLOWED" },
): Response {
  return jsonResponse(405, body, { Allow: allow });
}

export function formatCookie(
  name: string,
  value: string,
  isHttps: boolean,
  maxAgeSeconds: number,
): string {
  const parts = [
    `${name}=${value}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
    `Max-Age=${Math.max(0, Math.floor(maxAgeSeconds))}`,
  ];
  if (isHttps) {
    parts.push("Secure");
  }
  return parts.join("; ");
}

export function buildClearAuthCookieHeaders(requestUrl: URL): Headers {
  const isHttps = requestUrl.protocol === "https:";
  const headers = new Headers();
  headers.append(
    "Set-Cookie",
    formatCookie(isHttps ? HTTPS_SESSION_COOKIE : DEV_SESSION_COOKIE, "", isHttps, 0),
  );
  headers.append(
    "Set-Cookie",
    formatCookie(isHttps ? HTTPS_OAUTH_COOKIE : DEV_OAUTH_COOKIE, "", isHttps, 0),
  );
  return headers;
}

export function errorResponse(
  status: number,
  error: string,
  code?: string,
  extra?: { revision?: number; deletedAt?: number | null },
): Response {
  const body: ApiErrorBody = { error };
  if (code !== undefined) body.code = code;
  if (extra?.revision !== undefined) body.revision = extra.revision;
  if (extra?.deletedAt !== undefined) body.deletedAt = extra.deletedAt;
  return jsonResponse(status, body);
}

function parseOrigin(value: string | null): string | null {
  if (!value) return null;
  try {
    const parsed = new URL(value);
    if (parsed.origin === "null") return null;
    return parsed.origin;
  } catch {
    return null;
  }
}

/**
 * Enforces same-origin CSRF protection across all `/api/*` requests.
 *
 * - Safe methods (`GET`, `HEAD`):
 *   - Rejects any mismatched `Origin` header.
 *   - Rejects `Sec-Fetch-Site: cross-site` on non-auth routes, and on auth routes unless
 *     it is a top-level navigation (e.g., OAuth provider callback redirect).
 * - `OPTIONS`:
 *   - Rejected with 405 (API is strictly same-origin; no cross-origin CORS preflight).
 * - State-changing methods (`POST`, `PUT`, `PATCH`, `DELETE`, etc.):
 *   - Rejects any present `Origin` not strictly matching the request origin.
 *   - Rejects any present `Sec-Fetch-Site` other than `same-origin`.
 *   - Fails closed unless at least one positive same-origin signal (`Origin`, `Sec-Fetch-Site`,
 *     or `Referer`) proves the request came from the same origin.
 */
export function checkSameOriginCsrf(request: Request, isAuthRoute: boolean): Response | null {
  const method = request.method.toUpperCase();
  if (method === "OPTIONS") {
    return errorResponse(405, "Method not allowed.", "METHOD_NOT_ALLOWED");
  }

  let expectedOrigin: string;
  try {
    expectedOrigin = new URL(request.url).origin;
  } catch {
    return errorResponse(400, "Invalid request URL.", "INVALID_URL");
  }

  const originHeader = request.headers.get("Origin");
  const secFetchSite = request.headers.get("Sec-Fetch-Site")?.trim().toLowerCase() ?? null;
  const secFetchMode = request.headers.get("Sec-Fetch-Mode")?.trim().toLowerCase() ?? null;

  if (originHeader !== null) {
    if (originHeader.trim() !== expectedOrigin) {
      return errorResponse(403, "Cross-origin request rejected.", "CSRF_REJECTED");
    }
  }

  if (SAFE_METHODS.has(method)) {
    if (secFetchSite === "cross-site") {
      // Allow top-level navigations into /api/auth/* (e.g. OAuth login/callback redirects).
      const isAuthTopLevelNav = isAuthRoute && secFetchMode === "navigate";
      if (!isAuthTopLevelNav) {
        return errorResponse(403, "Cross-site API request rejected.", "CSRF_REJECTED");
      }
    }
    return null;
  }

  // State-changing request: enforce strict same-origin proof.
  if (secFetchSite !== null && secFetchSite !== "same-origin") {
    return errorResponse(403, "Cross-site state-changing request rejected.", "CSRF_REJECTED");
  }

  const hasMatchingOrigin = originHeader !== null && originHeader.trim() === expectedOrigin;
  const hasSameOriginFetchSite = secFetchSite === "same-origin";
  const refererOrigin = parseOrigin(request.headers.get("Referer"));
  const hasMatchingReferer = refererOrigin !== null && refererOrigin === expectedOrigin;

  if (!hasMatchingOrigin && !hasSameOriginFetchSite && !hasMatchingReferer) {
    return errorResponse(403, "Same-origin proof required for state-changing requests.", "CSRF_REJECTED");
  }

  return null;
}

export type BoundedJsonResult =
  | { ok: true; value: unknown }
  | { ok: false; response: Response };

/**
 * Reads and parses a JSON request body while strictly bounding memory usage to `maxBytes`.
 * Checks Content-Type and Content-Length upfront, and enforces the byte limit while streaming
 * chunks so missing or spoofed Content-Length headers cannot exhaust Worker memory.
 */
export async function readBoundedJson(request: Request, maxBytes: number): Promise<BoundedJsonResult> {
  const contentType = request.headers.get("Content-Type");
  const mediaType = contentType?.split(";")[0]?.trim().toLowerCase() ?? "";
  if (mediaType !== JSON_MEDIA_TYPE) {
    return {
      ok: false,
      response: errorResponse(415, "Content-Type must be application/json.", "UNSUPPORTED_MEDIA_TYPE"),
    };
  }

  const contentLengthHeader = request.headers.get("Content-Length");
  if (contentLengthHeader !== null) {
    const trimmed = contentLengthHeader.trim();
    if (!/^\d+$/.test(trimmed)) {
      return { ok: false, response: errorResponse(400, "Invalid Content-Length header.", "INVALID_BODY") };
    }
    const declaredBytes = Number(trimmed);
    if (!Number.isSafeInteger(declaredBytes) || declaredBytes > maxBytes) {
      return {
        ok: false,
        response: errorResponse(413, `Request body exceeds ${maxBytes} byte limit.`, "PAYLOAD_TOO_LARGE"),
      };
    }
  }

  if (!request.body) {
    return { ok: false, response: errorResponse(400, "Missing JSON request body.", "INVALID_BODY") };
  }

  let bodyResult: Awaited<ReturnType<typeof readBoundedBody>>;
  try {
    bodyResult = await readBoundedBody(request.body, maxBytes);
  } catch {
    return { ok: false, response: errorResponse(400, "Failed to read request body.", "INVALID_BODY") };
  }

  if (!bodyResult.ok) {
    if (bodyResult.reason === "too_large") {
      return {
        ok: false,
        response: errorResponse(413, `Request body exceeds ${maxBytes} byte limit.`, "PAYLOAD_TOO_LARGE"),
      };
    }
    return { ok: false, response: errorResponse(400, "Empty JSON request body.", "INVALID_BODY") };
  }

  const combined = bodyResult.bytes;
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: false }).decode(combined);
  } catch {
    return { ok: false, response: errorResponse(400, "Request body must be valid UTF-8.", "INVALID_BODY") };
  }

  try {
    const value: unknown = JSON.parse(text);
    return { ok: true, value };
  } catch {
    return { ok: false, response: errorResponse(400, "Request body must be valid JSON.", "INVALID_JSON") };
  }
}
