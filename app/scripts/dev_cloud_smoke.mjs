import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { gzipSync, gunzipSync } from "node:zlib";
const host = "http://127.0.0.1:" + Number(process.env.LOCKELAB_SMOKE_PORT ?? 5176);
const tail = process.argv.includes("--tailscale");
const child = Bun.spawn(["bun","scripts/dev_cloud.mjs","--smoke",...(tail ? ["--tailscale"] : [])], {stdout:"pipe",stderr:"inherit"});
const startup = setTimeout(() => child.kill("SIGTERM"), 120_000);
try {
  let code;
  let output = "";
  for await (const data of child.stdout.values({preventCancel:true})) {
    output += new TextDecoder().decode(data);
    code = output.match(/Temporary pairing PIN ([0-9]{4})\b/)?.[1];
    if (code && (!tail || output.includes("Available within your tailnet"))) break;
  }
  clearTimeout(startup);
  if (!code) throw new Error("Failed to start test server");
  const remote = tail ? output.match(/Phone (https:\/\/[a-z0-9.-]+\.ts\.net:8443)/)?.[1] : host;
  assert(remote);
  const call = (path,opts={},base=host) => fetch(base+path,{redirect:"manual",...opts});
  const login = (value, origin=host, base=host) => call("/api/local/login",{method:"POST",headers:{origin},body:new URLSearchParams({code:value})},base);
  assert.equal((await login(code,"https://example.org")).status,403);
  assert.equal((await login("bad")).status,403);
  assert.equal((await call("/api/runs")).status,401);
  assert.equal((await call("/api/auth/google/login",{method:"POST"})).status,404);
  const page = await call("/");
  assert.equal(page.headers.get("cache-control"), "no-store");
  assert.equal((await call("/api/auth/session")).headers.get("cache-control"), "no-store");
  const html = await page.text();
  const js = [...html.matchAll(/(?:src|href)="(\/assets\/[^"]+\.js)"/g)].map(m => m[1]);

  assert.match((await call(js[0], {method:"HEAD"})).headers.get("cache-control"), /immutable/);
  const entry = (await Promise.all(js.map(async path => (await call(path)).text()))).join("");
  const panel = entry.match(/CloudPanel-[a-zA-Z0-9_-]+\.js/)?.[0];
  assert(panel && (await (await call("/assets/"+panel)).text()).includes("/api/local/login"),"missing pairing UI");
  const clients = [];
  for (let i=0;i<2;i++) {
    const base = i === 0 ? host : remote;
    assert.equal((await call("/games/index.json",{},base)).status,200);
    const auth = await login(code,base,base);
    if (base !== host) assert.match(auth.headers.get("set-cookie"), /^__Host-.*; Secure/);
    assert.equal(auth.status,303);
    const cookie = auth.headers.get("set-cookie").split(";")[0];
    clients.push((path,method="GET",body,extra={}) => call("/api/"+path,{method,body,headers:{cookie,origin:base,...extra}},base));
  }
  const [mac,phone] = clients;
  const session = async client => (await client("auth/session")).json();
  const account = (await session(mac)).accountId;
  assert(account);
  assert.equal((await session(phone)).accountId,account);
  const editor = process.argv.includes("--editor");
  const bytes = editor ? Buffer.from((await import("../src/data/save/yellowFixture")).buildYellowSave({
    pikachuLevel:18, potionCount:12, moneyHundreds:42,
  })) : Buffer.alloc(524410,97);
  const fileName = editor ? "yellow.sav" : "test.dsv";
  const hash = createHash("sha256").update(bytes).digest("hex");
  const run = {id:"test-run",gameId:editor ? "yellow" : "platinum",name:"Test",createdAt:new Date().toISOString(),rules:[],encounters:{},beatenTrainers:{},lastSave:{hash,fileName,byteLength:bytes.length,acceptedAt:new Date().toISOString()}};
  if (editor) {
    // Seed the same tracker records a real import would have, so re-linking has zero diff.
    const { loadTestBundle } = await import("../src/data/testBundle");
    const { parseSaveBuffer } = await import("../src/data/save/detect");
    const { buildSaveSyncPlan, applySaveSyncPlan } = await import("../src/data/save/reconcile");
    const bundle = loadTestBundle(run.gameId);
    const parsed = parseSaveBuffer(Uint8Array.from(bytes).buffer, fileName);
    const fingerprint = run.lastSave;
    delete run.lastSave;
    const options = { syncBadges:true, includeBoxes:true, graveBoxIndex:null, fingerprint };
    Object.assign(run, applySaveSyncPlan(run, buildSaveSyncPlan(parsed, bundle, run, options), {fingerprint}, bundle));
    const repeat = buildSaveSyncPlan(parsed, bundle, run, options);
    assert.equal(repeat.addedCount + repeat.updatedCount, 0);
    assert.equal(repeat.requiresReview, false);
  }
  const path = "runs/test-run";
  assert.equal((await mac(path,"PUT",JSON.stringify({run,revision:0,requestId:"create"}),{"content-type":"application/json"})).status,200);
  assert.equal((await (await phone(path)).json()).run.name,"Test");
  const backup = path+"/backup";
  const upload = await mac(backup,"PUT",gzipSync(bytes),{"X-Backup-Revision":"1","X-Backup-Filename":fileName,"X-Backup-Format":editor ? "gen1-sav" : "gen4-dsv","X-Backup-Encoding":"gzip","X-Backup-Original-Bytes":String(bytes.length),"X-Backup-Sha256":hash});
  assert.equal(upload.status,200);
  assert.equal((await phone(backup,"HEAD")).headers.get("X-Backup-Sha256"),hash);
  assert.deepEqual(gunzipSync(Buffer.from(await (await phone(backup)).arrayBuffer())),bytes);
  if (editor) {
    const updated = (await import("../src/data/save/yellowFixture")).buildYellowSave({
      pikachuLevel:19, potionCount:14, moneyHundreds:50,
    });
    await (await import("./cloud_editor_check")).verifyCloudEditor(host,code,bytes,updated);
    const synced = await (await phone(path)).json();
    assert.equal(synced.revision, 3);
    assert.equal(synced.run.lastSave.hash, createHash("sha256").update(updated).digest("hex"));
    const restored = await phone(backup);
    assert.equal(restored.status, 200);
    assert.deepEqual(gunzipSync(Buffer.from(await restored.arrayBuffer())), Buffer.from(updated));
  }
  assert.equal((await phone("auth/logout","POST")).status,200);
  assert.equal((await phone("runs")).status,401);
  assert.equal((await mac("runs")).status,200);
  const wrong = code === "0000" ? "0001" : "0000";
  for (let i = 0; i < 5; i++) assert.equal((await login(wrong)).status,403);
  const blocked = await login(code,remote,remote);
  assert.equal(blocked.status,429);
  assert(Number(blocked.headers.get("retry-after")) > 0);
  assert.equal((await mac("runs")).status,200);
  console.log("PIN pairing, cooldown, CSRF, two sessions, tracker sync, backup bytes and isolated logout passed.");
} finally {
  clearTimeout(startup);
  child.kill("SIGTERM");
  await child.exited;
}
