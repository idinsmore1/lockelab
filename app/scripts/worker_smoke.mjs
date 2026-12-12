// Local workerd integration, disposable D1 bindings and a synthetic session.
// Run from app with bun scripts/worker_smoke.mjs.
import { Miniflare, convertV4MiniflareOptions } from "miniflare";
import { build } from "esbuild";
import { readFileSync, readdirSync } from "node:fs";
import { createHmac, createHash, randomBytes } from "node:crypto";
import { gzipSync, gunzipSync } from "node:zlib";
import assert from "node:assert/strict";

const {outputFiles} = await build({entryPoints:["worker/index.ts"], bundle:true, format:"esm", write:false});
let origin;
const secret = randomBytes(32).toString("hex");
const token = randomBytes(32).toString("base64url");
const mf = new Miniflare(convertV4MiniflareOptions({
  modules:true, script: outputFiles[0].text, compatibilityDate:"2026-11-30",
  d1Databases:["DB","BACKUPS"], bindings:{
    CLOUD_ENABLED:"true", WRITES_ENABLED:"true", BACKUPS_ENABLED:"true",
    GOOGLE_CLIENT_ID:"local", GOOGLE_CLIENT_SECRET:"local", SESSION_SECRET:secret,
  },
}));
try {
  origin = (await mf.ready).origin;
  const db = await mf.getD1Database("DB");
  const files = await mf.getD1Database("BACKUPS");
  for (const [folder, binding] of [["migrations",db],["backup-migrations",files]]) {
    for (const name of readdirSync(folder).filter(f => f.endsWith(".sql")).sort()) {
      const sql = readFileSync(folder + "/" + name,"utf8").replace(/--[^\n]*/g,"");
      const statements = sql.match(/CREATE TRIGGER[\s\S]*?END;|(?:CREATE|INSERT|ALTER)[\s\S]*?;/gi);
      await binding.batch(statements.map(s => binding.prepare(s)));
    }
  }
  const now = Date.now();
  await db.prepare("INSERT INTO accounts(id) VALUES ('alice')").run();
  const hash = createHmac("sha256",secret).update(token).digest("hex");
  await db.prepare("INSERT INTO auth_sessions VALUES (?, 'alice', ?, ?, ?, ?, NULL)").bind(hash,now,now,now,now+600000).run();
  const path = "/api/runs/run-test";
  async function send(method, suffix="", body, extra={}, expected=200) {
    const response = await fetch(origin+path+suffix,{method, body,
      headers:{Origin:origin,Cookie:"lockelab_session="+token,"X-LockeLab-Account":"alice","Content-Type":"application/json",...extra}});
    assert.equal(response.headers.get("cache-control"),"no-store");
    if (response.status !== expected) throw new Error(method+" "+suffix+" "+response.status+" "+await response.text());
    return response;
  }
  const bytes = Buffer.concat([randomBytes(262144),Buffer.alloc(262144),Buffer.alloc(122)]);
  const digest = createHash("sha256").update(bytes).digest("hex");
  const run = {id:"run-test",gameId:"platinum",name:"Test",createdAt:new Date().toISOString(),rules:[],encounters:{},beatenTrainers:{},lastSave:{hash:digest}};
  const create = JSON.stringify({run,revision:0,requestId:"create"});
  await send("PUT","",create);
  await send("PUT","",create);
  await send("PUT","",JSON.stringify({run:{...run,name:"changed"},revision:0,requestId:"create"}),{},409);
  await send("GET","",undefined,{"X-LockeLab-Account":"bob"},401);
  const headers = {"Content-Type":"application/octet-stream","X-Backup-Revision":"1","X-Backup-Format":"gen4-dsv",
    "X-Backup-Filename":"test.dsv","X-Backup-Encoding":"gzip","X-Backup-Original-Bytes":String(bytes.length),"X-Backup-Sha256":digest};
  await send("PUT","/backup",gzipSync(bytes),headers);
  await send("DELETE","",JSON.stringify({revision:1,requestId:"delete"}));
  await send("GET","/backup",undefined,{},404);
  await send("POST","/restore",JSON.stringify({revision:2,requestId:"restore"}));
  const download = await send("GET","/backup");
  assert.deepEqual(gunzipSync(Buffer.from(await download.arrayBuffer())),bytes);
  for (const [binding,table] of [[db,"runs"],[files,"run_backups"]]) {
    const {meta} = await binding.prepare("SELECT revision FROM "+table+" WHERE owner_id=? AND run_id=?").bind("alice","run-test").all();
    console.log(table, {size:meta.size_after, reads:meta.rows_read, writes:meta.rows_written});
  }
  console.log("Local Worker, D1, session pinning, conditional writes, recovery and gzip round trip passed.");
} finally { await mf.dispose(); }
