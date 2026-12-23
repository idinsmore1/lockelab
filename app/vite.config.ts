import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import type { Plugin } from "vite";
import { defineConfig } from "vitest/config";
import { VitePWA } from "vite-plugin-pwa";

function gameBundlesBridgePlugin(): Plugin {
  let outDir: string;
  const sourceDir = path.resolve(__dirname, "../dist/games");
  return {
    name: "lockelab-game-bundles-bridge",
    configResolved(config) {
      outDir = path.resolve(config.root, config.build.outDir, "games");
    },
    configureServer(server) {
      server.middlewares.use("/games", (req, res, next) => {
        const cleanUrl = (req.url ?? "").split("?")[0].replace(/^\/+/, "");
        if (cleanUrl === "update/") return next();
        if (!cleanUrl || cleanUrl.includes("..")) return next();
        const filePath = path.join(sourceDir, cleanUrl);
        if (!existsSync(filePath)) {
          res.statusCode = 404;
          res.setHeader("Content-Type", "application/json");
          res.end(JSON.stringify({ error: `Game bundle '${cleanUrl}' not found. Run 'uv run lockelab build --all' first.` }));
          return;
        }
        res.statusCode = 200;
        res.setHeader("Content-Type", "application/json; charset=utf-8");
        res.setHeader("Cache-Control", "no-cache");
        res.end(readFileSync(filePath));
      });
    },
    writeBundle() {
      if (!existsSync(sourceDir)) return;
      mkdirSync(outDir, { recursive: true });
      for (const entry of readdirSync(sourceDir)) {
        if (entry.endsWith(".json")) copyFileSync(path.join(sourceDir, entry), path.join(outDir, entry));
      }
    },
  };
}

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    gameBundlesBridgePlugin(),
    VitePWA({
      disable: process.env.LOCKELAB_DISPOSABLE_BUILD === "1",
      registerType: "prompt",
      // Browsers fetch the manifest without cookies unless told otherwise, so
      // Cloudflare Access on test and dev would redirect it to its login page.
      useCredentials: true,
      includeAssets: ["icons/apple-touch-icon-180x180.png", "icons/pwa-192x192.png"],
      manifest: {
        id: "/",
        name: "LockeLab",
        short_name: "LockeLab",
        description: "Pokémon Nuzlocke run tracker, game Pokédex, damage calculator, and save sync",
        categories: ["games", "utilities"],
        start_url: "/",
        scope: "/",
        display: "standalone",
        theme_color: "#161e2e",
        background_color: "#161e2e",
        icons: [
          { src: "/icons/pwa-192x192.png", sizes: "192x192", type: "image/png", purpose: "any" },
          { src: "/icons/pwa-512x512.png", sizes: "512x512", type: "image/png", purpose: "any" },
          { src: "/icons/pwa-maskable-512x512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
        ],
        shortcuts: [
          {
            name: "Run Tracker",
            short_name: "Run",
            description: "Jump straight to your active Nuzlocke run",
            url: "/?mode=tracker",
            icons: [{ src: "/icons/pwa-192x192.png", sizes: "192x192", type: "image/png" }],
          },
          {
            name: "Roster",
            short_name: "Roster",
            description: "Manage your party, box, and graveyard",
            url: "/?mode=roster",
            icons: [{ src: "/icons/pwa-192x192.png", sizes: "192x192", type: "image/png" }],
          },
          {
            name: "Damage Calculator",
            short_name: "Calc",
            description: "Open the Nuzlocke damage calculator",
            url: "/?mode=calc",
            icons: [{ src: "/icons/pwa-192x192.png", sizes: "192x192", type: "image/png" }],
          },
        ],
      },
      workbox: {
        // Keep recovery reachable even when an old app shell controls navigation.
        globIgnores: ["games/update/**", "update-check.js"],
        globPatterns: ["**/*.{js,css,html,svg,ico,woff2}"],
        maximumFileSizeToCacheInBytes: 3 * 1024 * 1024,
        cleanupOutdatedCaches: true,
        navigateFallback: "/index.html",
        navigateFallbackDenylist: [/^\/(privacy|terms)(\.html)?(\/|\?|$)/, /^\/games\//, /^\/api(\/|$)/],
        runtimeCaching: [
          {
            urlPattern: ({ url }) => url.pathname === "/api" || url.pathname.startsWith("/api/"),
            handler: "NetworkOnly",
          },
          {
            urlPattern: ({ url }) => url.pathname.startsWith("/games/") && !url.pathname.startsWith("/games/update/"),
            handler: "StaleWhileRevalidate",
            options: { cacheName: "lockelab-game-bundles", expiration: { maxEntries: 50, maxAgeSeconds: 60 * 60 * 24 * 30 } },
          },
          {
            urlPattern: /^https:\/\/(raw\.githubusercontent\.com|play\.pokemonshowdown\.com|archives\.bulbagarden\.net)\//i,
            handler: "CacheFirst",
            options: {
              cacheName: "lockelab-external-sprites",
              cacheableResponse: { statuses: [0, 200] },
              expiration: { maxEntries: 300, maxAgeSeconds: 60 * 60 * 24 * 30, purgeOnQuotaError: true },
            },
          },
        ],
      },
    }),
  ],
  build: {
    rollupOptions: {
      input: ["index.html", "privacy.html", "terms.html"],
      output: {
        manualChunks(id) {
          if (id.includes("node_modules/react/") || id.includes("node_modules/react-dom/") || id.includes("node_modules/scheduler/")) {
            return "react-vendor";
          }
          if (id.includes("node_modules/@smogon/calc/")) {
            return "smogon-calc";
          }
        },
      },
    },
  },
  server: {
    port: 5173,
    allowedHosts: [".ts.net"],
    proxy: {
      "/api": {
        target: process.env.LOCKELAB_API_ORIGIN ?? "http://127.0.0.1:8787",
        changeOrigin: false,
      },
    },
  },
  preview: { port: 4173, allowedHosts: [".ts.net"] },
  test: {
    environment: "node",
    include: ["src/**/*.test.ts", "src/**/*.test.tsx", "worker/**/*.test.ts"],
  },
});
