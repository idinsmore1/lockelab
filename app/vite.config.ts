import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";
import { VitePWA } from "vite-plugin-pwa";

/**
 * Zero-duplication bridge between Python's compiled `../dist/games/` output and Vite:
 * - In `bun run dev`: serves `../dist/games/<file>` at `/games/<file>`.
 * - In `bun run build`: copies `../dist/games/*` into `app/dist/games/`.
 */
function gameBundlesBridgePlugin(): Plugin {
  const sourceDir = path.resolve(__dirname, "../dist/games");

  return {
    name: "lockelab-game-bundles-bridge",
    configureServer(server) {
      server.middlewares.use("/games", (req, res, next) => {
        const cleanUrl = (req.url ?? "").split("?")[0].replace(/^\/+/, "");
        if (!cleanUrl || cleanUrl.includes("..")) {
          next();
          return;
        }
        const filePath = path.join(sourceDir, cleanUrl);
        if (!existsSync(filePath)) {
          res.statusCode = 404;
          res.setHeader("Content-Type", "application/json");
          res.end(
            JSON.stringify({
              error: `Game bundle '${cleanUrl}' not found. Run 'uv run lockelab build --all' first.`,
            }),
          );
          return;
        }
        res.statusCode = 200;
        res.setHeader("Content-Type", "application/json; charset=utf-8");
        res.setHeader("Cache-Control", "no-cache");
        res.end(readFileSync(filePath));
      });
    },
    closeBundle() {
      if (!existsSync(sourceDir)) {
        return;
      }
      const outDir = path.resolve(__dirname, "dist/games");
      mkdirSync(outDir, { recursive: true });
      for (const entry of readdirSync(sourceDir)) {
        if (entry.endsWith(".json")) {
          copyFileSync(path.join(sourceDir, entry), path.join(outDir, entry));
        }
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
      registerType: "prompt",
      includeAssets: ["icons/apple-touch-icon-180x180.png"],
      manifest: {
        name: "LockeLab",
        short_name: "LockeLab",
        description: "Pokémon Nuzlocke run tracker, game Pokédex, and damage calculator",
        start_url: "/",
        scope: "/",
        display: "standalone",
        theme_color: "#161e2e",
        background_color: "#161e2e",
        icons: [
          {
            src: "/icons/pwa-192x192.png",
            sizes: "192x192",
            type: "image/png",
            purpose: "any",
          },
          {
            src: "/icons/pwa-512x512.png",
            sizes: "512x512",
            type: "image/png",
            purpose: "any",
          },
          {
            src: "/icons/pwa-maskable-512x512.png",
            sizes: "512x512",
            type: "image/png",
            purpose: "maskable",
          },
        ],
      },
      workbox: {
        globPatterns: ["**/*.{js,css,html,svg,ico,woff2}"],
        maximumFileSizeToCacheInBytes: 3 * 1024 * 1024,
        cleanupOutdatedCaches: true,
        navigateFallback: "/index.html",
        navigateFallbackDenylist: [/^\/games\//],
        runtimeCaching: [
          {
            urlPattern: ({ url }) => url.pathname.startsWith("/games/"),
            handler: "StaleWhileRevalidate",
            options: {
              cacheName: "lockelab-game-bundles",
              expiration: {
                maxEntries: 50,
                maxAgeSeconds: 60 * 60 * 24 * 30,
              },
            },
          },
          {
            urlPattern:
              /^https:\/\/(raw\.githubusercontent\.com|play\.pokemonshowdown\.com|archives\.bulbagarden\.net)\//i,
            handler: "CacheFirst",
            options: {
              cacheName: "lockelab-external-sprites",
              cacheableResponse: {
                statuses: [0, 200],
              },
              expiration: {
                maxEntries: 300,
                maxAgeSeconds: 60 * 60 * 24 * 30,
                purgeOnQuotaError: true,
              },
            },
          },
        ],
      },
    }),
  ],
  server: {
    port: 5173,
  },
  test: {
    environment: "node",
    include: ["src/**/*.test.ts", "src/**/*.test.tsx"],
  },
});
