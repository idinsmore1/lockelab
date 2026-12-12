import { afterEach, expect, it, vi } from "vitest";
import { accountFetch } from "./accountFetch";
afterEach(() => vi.unstubAllGlobals());

it("binds the expected local account and forbids redirects and caching", async () => {
  const request = vi.fn().mockResolvedValue(new Response());
  vi.stubGlobal("fetch", request);
  await accountFetch("one", "/api/runs", {headers: {"X-LockeLab-Account": "two"}, redirect: "follow"});
  const init = request.mock.calls[0][1];
  expect(init.headers.get("X-LockeLab-Account")).toBe("one");
  expect(init).toMatchObject({mode:"same-origin", credentials:"same-origin", redirect:"error", cache:"no-store"});
});
it("stops account traffic when another tab has changed the session", async () => {
  const events = new EventTarget();
  const expired = vi.fn();
  events.addEventListener("lockelab-session-expired", expired);
  vi.stubGlobal("window", events);
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(null, { status: 401 })));
  await expect(accountFetch("one", "/api/runs")).rejects.toMatchObject({status:401});
  expect(expired).toHaveBeenCalledTimes(1);
});
it("refuses unscoped requests", async () => {
  await expect(accountFetch("", "/api/runs")).rejects.toThrow();
  await expect(accountFetch("id", "//example.test/api/runs")).rejects.toThrow();
});
