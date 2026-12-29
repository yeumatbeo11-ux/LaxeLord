import { createReadStream, statSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { extname, join, normalize, sep } from "node:path";
import type { Config } from "../config.js";

// The built client (apps/client/dist) and the game data folder, on the same port as the game.
const GAME_PREFIXES = ["/assets/", "/data/", "/fx/", "/fx2/"];
const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript",
  ".css": "text/css",
  ".json": "application/json",
  ".webp": "image/webp",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".glb": "model/gltf-binary",
  ".bin": "application/octet-stream",
  ".mesh": "application/octet-stream",
  ".ogg": "audio/ogg",
  ".m4a": "audio/mp4",
  ".mp3": "audio/mpeg",
  ".mp4": "video/mp4",
  ".woff2": "font/woff2",
  ".webmanifest": "application/manifest+json",
};

function inside(root: string, path: string): string | null {
  const file = normalize(join(root, path));
  return file === root || file.startsWith(root + sep) ? file : null;
}

function isFile(file: string): boolean {
  try {
    return statSync(file).isFile();
  } catch {
    return false;
  }
}

export function serveStatic(config: Config, req: IncomingMessage, res: ServerResponse): void {
  if (req.method !== "GET" && req.method !== "HEAD") {
    res.writeHead(405).end();
    return;
  }
  let path: string;
  try {
    path = decodeURIComponent((req.url ?? "/").split("?")[0]!);
  } catch {
    res.writeHead(400).end();
    return;
  }
  if (path === "/") path = "/index.html";
  const game = GAME_PREFIXES.some((p) => path.startsWith(p));
  const file = inside(game ? config.cacheDir : config.clientDir, path);
  if (!file || !isFile(file)) {
    res.writeHead(404).end();
    return;
  }
  const hashed = path.startsWith("/play/") || /-[A-Za-z0-9_-]{8}\.[a-z0-9]+$/.test(path);
  res.writeHead(200, {
    "content-type": TYPES[extname(file).toLowerCase()] ?? "application/octet-stream",
    "cache-control": hashed ? "public, max-age=31536000, immutable" : "public, max-age=3600",
  });
  if (req.method === "HEAD") res.end();
  else createReadStream(file).pipe(res);
}
