import { defineConfig, loadEnv, type Plugin } from "vite";
import { createReadStream, existsSync, statSync } from "node:fs";
import { join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import type { IncomingMessage, ServerResponse } from "node:http";

const CACHE = fileURLToPath(new URL("../../gamedata", import.meta.url));
const GAME_PREFIXES = ["/assets", "/data", "/fx", "/fx2"];
const MIME: Record<string, string> = {
  ".glb": "model/gltf-binary",
  ".gltf": "model/gltf+json",
  ".webp": "image/webp",
  ".png": "image/png",
  ".json": "application/json",
  ".bin": "application/octet-stream",
  ".ktx2": "image/ktx2",
  ".ogg": "audio/ogg",
  ".m4a": "audio/mp4",
  ".mp3": "audio/mpeg",
  ".css": "text/css",
  ".js": "text/javascript",
};

// Game server the dev client talks to (/login and /game). LAXE_SERVER may also come from .env.local.
const env = { ...loadEnv("development", fileURLToPath(new URL(".", import.meta.url)), "LAXE_"), ...process.env };
const SERVER = env.LAXE_SERVER ?? "ws://localhost:7100";

function serveGameAssets(): Plugin {
  return {
    name: "serve-game-assets",
    configureServer(server) {
      server.middlewares.use((req: IncomingMessage, res: ServerResponse, next: () => void) => {
        const url = (req.url ?? "").split("?")[0] ?? "";
        if (!GAME_PREFIXES.some((p) => url.startsWith(p))) return next();
        const rel = normalize(decodeURIComponent(url)).replace(/^(\.\.[/\\])+/, "");
        const file = join(CACHE, rel);
        if (!file.startsWith(CACHE)) return next();
        const send = (): void => {
          res.setHeader("Content-Type", MIME[file.slice(file.lastIndexOf("."))] ?? "application/octet-stream");
          createReadStream(file).pipe(res);
        };
        if (existsSync(file) && statSync(file).isFile()) return send();
        res.statusCode = 404;
        res.end();
      });
    },
  };
}

export default defineConfig({
  plugins: [serveGameAssets()],
  build: {
    target: "es2022",
    // /assets belongs to the game data, so the built client goes under /play.
    assetsDir: "play",
    rollupOptions: {
      input: {
        index: fileURLToPath(new URL("./index.html", import.meta.url)),
        play: fileURLToPath(new URL("./play.html", import.meta.url)),
      },
    },
  },
  worker: { format: "es" },
  server: {
    host: true,
    port: 5173,
    proxy: {
      "/login": { target: SERVER, ws: true },
      "/game": { target: SERVER, ws: true },
      // xfwd: this proxy is on the server's own machine, and the spawn editor must know who really asks.
      "/api": { target: SERVER.replace(/^ws/, "http"), xfwd: true },
    },
  },
});
