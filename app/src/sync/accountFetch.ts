/** A session cookie can change under another tab. Bind every account request
 * to the identity which owns the local snapshot, including reads. */
export async function accountFetch(owner: string, path: string, options: RequestInit = {}) {
  if (!owner || !path.startsWith("/api/") || path.includes("\\")) throw new Error("Invalid account request");
  const headers = new Headers(options.headers);
  headers.set("X-LockeLab-Account", owner);
  const response = await fetch(path, {
    ...options, headers, mode: "same-origin", credentials: "same-origin", redirect: "error", cache: "no-store",
  });
  if (response.status === 401) {
    window.dispatchEvent(new Event("lockelab-session-expired"));
    throw Object.assign(new Error("Sign in again to resume synchronization."), { status: 401 });
  }
  return response;
}
