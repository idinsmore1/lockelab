import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";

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
  plugins: [react(), tailwindcss(), gameBundlesBridgePlugin()],
  server: {
    port: 5173,
  },
  test: {
    environment: "node",
    include: ["src/**/*.test.ts", "src/**/*.test.tsx"],
  },
});
