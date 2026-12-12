// Run with bun scripts/sync_devices.ts. Two disposable browser contexts
// exercise the real IndexedDB engine against an in-process revision stub.
import { rmSync } from "node:fs";
import { CdpClient, launchChrome } from "./e2e_verify";
import type { RunState } from "../src/types/run";
import { strict as assert } from "node:assert";

const bundle = await Bun.build({
  entrypoints: [import.meta.dir + "/../src/sync/engine.ts"],
  target: "browser", format: "esm",
  define: { "import.meta.env.VITE_CLOUD_ENABLED": '"true"', "import.meta.env.VITE_BACKUPS_ENABLED": '"false"' },
});
if (!bundle.success) throw new AggregateError(bundle.logs);
const js = await bundle.outputs[0].text();
let record: {run:RunState; revision:number; deletedAt:number|null} | undefined;
const owner = "synthetic-account";
const server = Bun.serve({
  hostname: "127.0.0.1", port: 0,
  async fetch(request) {
    const path = new URL(request.url).pathname;
    if (path === "/") return new Response("<!DOCTYPE html><title>Sync test</title>", {headers: {"Content-Type":"text/html"}});
    if (path === "/engine.js") return new Response(js, {headers: {"Content-Type":"text/javascript"}});
    if (request.headers.get("X-LockeLab-Account") !== owner) return new Response(null, {status:401});
    if (path === "/api/runs") return Response.json({runs: record ? [{
      id:record.run.id, revision:record.revision, deletedAt:record.deletedAt, acceptedHash:null,
    }] : []});
    if (!path.startsWith("/api/runs/run-synthetic")) return new Response(null, {status:404});
    if (request.method === "GET") return Response.json(record);
    const input = await request.json();
    if (input.revision !== (record?.revision ?? 0)) return Response.json({revision:record?.revision}, {status:409});
    if (request.method === "PUT") record = {run:input.run, revision:input.revision + 1, deletedAt:null};
    else if (record && request.method === "DELETE") { record.deletedAt = Date.now(); record.revision++; }
    else if (record && path.endsWith("/restore")) { record.deletedAt = null; record.revision++; }
    else return new Response(null,{status:400});
    return Response.json({revision:record.revision});
  },
});
const chrome = await launchChrome();
const cdp = await CdpClient.connect(chrome.wsUrl);
async function device() {
  const {browserContextId} = await cdp.send("Target.createBrowserContext");
  const {targetId} = await cdp.send("Target.createTarget", {url:"about:blank", browserContextId});
  const {sessionId} = await cdp.send("Target.attachToTarget", {targetId, flatten:true});
  const load = async () => {
    await cdp.send("Page.enable", {}, sessionId);
    const ready = new Promise<void>(resolve => cdp.on("Page.loadEventFired", () => resolve()));
    await cdp.send("Page.navigate", {url:String(server.url)}, sessionId);
    await Promise.race([ready, Bun.sleep(5000).then(() => { throw new Error("Page load timed out"); })]);
  };
  await load();
  const run = async (code:string) => {
    const response = await cdp.send("Runtime.evaluate", {
      expression: `(async () => {
        const api = await import("/engine.js");
        const owner = "${owner}";
        const runs = await api.loadEnrolled(owner);
        const sync = () => api.syncRuns(owner, runs, new AbortController().signal);
        ${code}
      })()`, awaitPromise:true, returnByValue:true,
    }, sessionId);
    if (response.exceptionDetails) throw new Error(response.exceptionDetails.exception?.description ?? "Device failed");
    return response.result.value;
  };
  return {run, load, sync: () => run("return sync()")};
}
try {
  const desktop = await device();
  const phone = await device();
  await desktop.run(`await api.enroll(owner, {id:"run-synthetic", name:"Test", gameId:"red", createdAt:new Date().toISOString(),
    rules:[], encounters:{}, beatenTrainers:{}})`);
  await desktop.sync();
  assert.equal((await phone.sync()).runs[0].name, "Test");
  await phone.run('await api.saveEdits(owner, [{...runs[0], rules:["dupes-clause"]}])');
  await phone.load();
  await desktop.run('await api.saveEdits(owner, [{...runs[0], name:"Renamed"}])');
  await desktop.sync();
  const merged = await phone.sync();
  assert.equal(merged.runs[0].name, "Renamed");
  assert.deepEqual(merged.runs[0].rules, ["dupes-clause"]);
  assert.deepEqual((await desktop.sync()).runs[0].rules, ["dupes-clause"]);
  await desktop.run('await api.deleteSynced(owner, "run-synthetic")');
  assert.equal((await phone.sync()).runs.length, 0);
  await phone.run('await api.restoreSynced(owner, "run-synthetic")');
  assert.equal((await desktop.sync()).runs[0].name, "Renamed");
  assert.deepEqual(await phone.run('return api.loadEnrolled("another-account")'), []);
  console.log("Two browser profiles passed enrollment, offline reload, merge, deletion, recovery and isolation.");
} finally {
  cdp.close();
  chrome.proc.kill();
  await chrome.proc.exited;
  server.stop(true);
  rmSync(chrome.userDataDir, {recursive:true, force:true});
}
