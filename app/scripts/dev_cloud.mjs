// Disposable test host. Never imported by the frontend or Worker entrypoint.
import { createHmac, randomBytes, randomInt, timingSafeEqual } from "node:crypto";
import { existsSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { build } from "esbuild";
import { Miniflare, convertV4MiniflareOptions } from "miniflare";
import { migrateLocal } from "./migrate_local.mjs";

const localPort = process.argv.includes("--smoke") ? Number(process.env.LOCKELAB_SMOKE_PORT ?? 5176) : 5174;
const local = `http://127.0.0.1:${localPort}`;
const port = 8443;
const origins = new Map([[new URL(local).host, local]]);
const tailscale = Bun.which("tailscale") || "/Applications/Tailscale.app/Contents/MacOS/Tailscale";
function readStatus(...args) {
  const result = Bun.spawnSync([tailscale, ...args, "--json"]);
  if (result.exitCode) throw new Error("Check Tailscale is installed and connected.");
  return JSON.parse(result.stdout.toString());
}

function phoneOrigin() {
  const status = readStatus("status");
  const dns = status.Self?.DNSName?.replace(/\.$/, "");
  if (status.BackendState !== "Running" || !/^[a-z0-9.-]+\.ts\.net$/i.test(dns))
    throw new Error("Connect Tailscale and enable MagicDNS first.");
  const routes = readStatus("serve", "status");
  const configs = [routes, ...Object.values(routes?.Foreground ?? {})];
  if (configs.some(route => route?.TCP?.[port] || route?.Web?.[dns + ":" + port] || route?.AllowFunnel?.[dns + ":" + port]))
    throw new Error("Tailscale port 8443 is in use. Existing routes were left unchanged.");
  return "https://" + dns + ":" + port;
}

const phone = process.argv.includes("--tailscale") ? phoneOrigin() : null;
if (phone) origins.set(new URL(phone).host, phone);
const pin = String(randomInt(10000)).padStart(4, "0");
// One shared attempt budget for the Mac and tailnet, independent of client headers.
let failures = 0;
let retryAt = 0;
const secret = randomBytes(32).toString("hex");
const account = crypto.randomUUID();
const temp = mkdtempSync(join(tmpdir(), "lockelab-cloud-"));
const out = join(temp, "site");
let mf, server, tunnel, stopping = false;
async function stop() {
  stopping = true;
  tunnel?.kill("SIGTERM");
  server?.stop(true);
  await mf?.dispose();
  rmSync(temp, { recursive: true, force: true });
}
for (const signal of ["SIGINT","SIGTERM"]) process.once(signal, async () => {
  await stop();
  process.exit(0);
});

async function login(req, origin, db) {
  const reject = (status) => new Response("Pairing failed. Go back and check the PIN shown in the terminal.", {
    status, headers: { "Cache-Control": "no-store" },
  });
  if (req.method !== "POST" || req.headers.get("origin") !== origin) return reject(403);
  if (req.headers.get("content-type")?.split(";")[0] !== "application/x-www-form-urlencoded" ||
      !req.headers.has("content-length") || Number(req.headers.get("content-length")) > 256) return reject(400);
  const supplied = new URLSearchParams(await req.text()).get("code") ?? "";
  const remaining = Math.ceil((retryAt - Date.now()) / 1000);
  if (remaining > 0) {
    return new Response("Too many incorrect PINs. Try again in " + remaining + " seconds.", {
      status: 429, headers: { "Cache-Control": "no-store", "Retry-After": String(remaining) },
    });
  }
  if (!/^[0-9]{4}$/.test(supplied) || !timingSafeEqual(Buffer.from(supplied), Buffer.from(pin))) {
    if (++failures >= 5) {
      failures = 0;
      retryAt = Date.now() + 60000;
    }
    return reject(403);
  }
  failures = 0;
  const token = randomBytes(32).toString("base64url");
  const hash = createHmac("sha256", secret).update(token).digest("hex");
  const now = Date.now();
  await db.prepare("INSERT INTO auth_sessions VALUES (?, ?, ?, ?, ?, ?, NULL)")
    .bind(hash, account, now, now, now, now + 86400000).run();
  const secure = origin.startsWith("https:");
  return new Response(null, { status: 303, headers: {
    Location: "/?auth_status=signed_in", "Cache-Control": "no-store",
    "Set-Cookie": (secure ? "__Host-" : "") + "lockelab_session=" + token +
      "; Path=/; HttpOnly; SameSite=Strict" + (secure ? "; Secure" : ""),
  }});
}

try {
  if (!existsSync("../dist/games/index.json")) {
    if (Bun.spawnSync(["bun","run","build:data"], {stdout:"inherit",stderr:"inherit"}).exitCode)
      throw new Error("Could not build game data.");
  }
  // Serve only the compiled app. Keep the Vite source server and its filesystem off the tailnet.
  const frontend = Bun.spawnSync(["bun","x","vite","build","--mode","local-cloud","--outDir",out,"--logLevel","error"], {
    env: {...process.env, LOCKELAB_DISPOSABLE_BUILD:"1", VITE_CLOUD_ENABLED:"true",
      VITE_BACKUPS_ENABLED:"true", VITE_LOCAL_TEST_LOGIN:"true"},
    stdout:"inherit",stderr:"inherit",
  });
  if (frontend.exitCode) throw new Error("Test build failed");
  const paths = new Set(readdirSync(out, {recursive:true}));
  const {outputFiles} = await build({stdin:{resolveDir:process.cwd(), contents:`
    import worker from "./worker/index.ts";
    export default {
      fetch(request, env, ctx) {
        const url = new URL(request.url);
        const origin = request.headers.get("X-Local-Origin");
        if (!env.AUTH_ALLOWED_ORIGINS.split(",").includes(origin)) return new Response(null, {status:403});
        const forwarded = new Request(origin + url.pathname + url.search, request);
        forwarded.headers.delete("X-Local-Origin");
        return worker.fetch(forwarded, env, ctx);
      }
    };`},bundle:true,format:"esm",write:false});
  mf = new Miniflare(convertV4MiniflareOptions({
    host:"127.0.0.1", modules:true, script:outputFiles[0].text, compatibilityDate:"2026-11-30",
    d1Databases:["DB","BACKUPS"], bindings:{
      CLOUD_ENABLED:"true", WRITES_ENABLED:"true", BACKUPS_ENABLED:"true",
      AUTH_ALLOWED_ORIGINS:[...origins.values()].join(","),
      GOOGLE_CLIENT_ID:"local", GOOGLE_CLIENT_SECRET:"local", SESSION_SECRET:secret,
    },
  }));
  const internal = (await mf.ready).origin;
  const db = await mf.getD1Database("DB");
  await migrateLocal(db, await mf.getD1Database("BACKUPS"));
  await db.prepare("INSERT INTO accounts(id) VALUES (?)").bind(account).run();
  server = Bun.serve({
    hostname:"127.0.0.1", port:localPort, maxRequestBodySize: 528384,
    async fetch(req) {
      const origin = origins.get(req.headers.get("host"));
      if (!origin) return new Response(null,{status:403});
      const url = new URL(req.url);
      const path = url.pathname;
      if (path === "/api/local/login") return login(req, origin, db);
      if (path.startsWith("/api/")) {
        if (path.startsWith("/api/auth/") && !["/api/auth/session","/api/auth/logout"].includes(path))
          return new Response(null,{status:404});
        const headers = new Headers();
        for (const [name, value] of req.headers) {
          if (/^(cookie|origin|referer|sec-fetch-site|sec-fetch-mode|content-type|x-lockelab-account|x-backup-[a-z0-9-]+)$/.test(name))
            headers.set(name, value);
        }
        headers.set("X-Local-Origin",origin);
        headers.set("Accept-Encoding","identity");
        const result = await fetch(internal + path + url.search, {
          method:req.method, headers, redirect:"manual",
          body:req.body ? new Uint8Array(await req.arrayBuffer()) : undefined,
        });
        return result;
      }
      const name = path === "/" ? "index.html" : path.slice(1) + (["/privacy", "/terms"].includes(path) ? ".html" : "");
      if (!["GET","HEAD"].includes(req.method) || !paths.has(name)) return new Response(null,{status:404});
      const file = Bun.file(join(out, name));
      if (!await file.exists()) return new Response(null,{status:404});
      // Only Vite's content-hashed code can survive a disposable session.
      const cache = /^assets\/[^/]+-[\w-]{8}\.(js|css)$/.test(name)
        ? "private, max-age=31536000, immutable" : "no-store";
      return new Response(file, {headers:{"Cache-Control":cache,"X-Frame-Options":"DENY"}});
    },
  });
  console.log("Mac",local);
  console.log("Temporary pairing PIN",pin);
  console.log("Shared test account. Export any changes before Ctrl+C discards the local databases.");
  if (phone) {
    console.log("Phone", phone);
    tunnel = Bun.spawn([tailscale,"serve","--https="+port,local], {stdout:"inherit",stderr:"inherit",stdin:"inherit"});
    await tunnel.exited;
    if (!stopping) throw new Error("Tailscale Serve stopped. Restart with bun run dev:cloud --tailscale or omit --tailscale for Mac only.");
  }
} catch (error) {
  await stop();
  throw error;
}
