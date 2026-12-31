import { createServer, type Server } from "node:http";
import { WebSocketServer } from "ws";
import { ServerMessage } from "@laxelore/protocol/ids.js";
import { Connection, MAX_MISSED_PINGS, type Path } from "./connection.js";
import type { ServerContext } from "./context.js";
import { GameSession, LoginSession } from "./session.js";
import { keyNotice } from "./wire.js";
import { gameClosed } from "./process.js";
import { serveStatic } from "./static.js";
import { handleRegister } from "./register.js";
import { customMonsterLooks } from "../game/monsters/index.js";
import { SPAWN_EDITOR_PATH, customMaps, handleSpawnEditor, mapAdditions, withOverrides, worldOf } from "../game/world/index.js";

const PATHS: Path[] = ["/login", "/game"];
/** A client that does not answer the close is cut off after this, so that its character leaves the world. */
const CLOSE_TIMEOUT_MS = 5_000;
const REFUSAL_LOG_MS = 60_000;

export interface Running {
  server: Server;
  port: number;
  connections: Set<Connection>;
  close(): Promise<void>;
}

export function listen(ctx: ServerContext, port: number, host: string): Promise<Running> {
  const connections = new Set<Connection>();
  const games = new Set<GameSession>();
  const server = createServer((req, res) => {
    if (req.url === "/health") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ ok: true, online: ctx.online.size }));
      return;
    }
    if (req.url === "/api/register") {
      handleRegister(ctx, req, res).catch((error: unknown) => {
        console.error("register", error);
        if (!res.headersSent) res.writeHead(500, { "content-type": "application/json" }).end('{"ok":false,"error":"unavailable"}');
      });
      return;
    }
    if (req.url === "/api/custom-monsters") {
      res.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" }).end(JSON.stringify(customMonsterLooks()));
      return;
    }
    if (req.url === "/api/custom-maps") {
      res.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" }).end(JSON.stringify(customMaps));
      return;
    }
    if (req.url === "/api/map-additions") {
      res.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" }).end(JSON.stringify(withOverrides(mapAdditions, worldOf(ctx).spawnOverrides)));
      return;
    }
    const { spawnEditorToken, spawnFile } = ctx.config;
    if (spawnEditorToken && spawnFile && req.url?.startsWith(SPAWN_EDITOR_PATH)) {
      handleSpawnEditor(ctx, spawnFile, spawnEditorToken, req, res).catch((error: unknown) => {
        console.error("spawn editor", error);
        if (!res.headersSent) res.writeHead(500, { "content-type": "application/json" }).end(JSON.stringify({ error: `Not done: ${String(error)}` }));
      });
      return;
    }
    serveStatic(ctx.config, req, res);
  });
  const wss = new WebSocketServer({
    noServer: true,
    maxPayload: 1 << 20,
    // Spread, because @types/ws does not know this option yet.
    ...{ closeTimeout: CLOSE_TIMEOUT_MS },
  });
  const heartbeat = setInterval(() => {
    for (const c of connections) c.heartbeat();
  }, ctx.config.idleMs / MAX_MISSED_PINGS);
  let refusalLoggedAt = -Infinity;

  server.on("upgrade", (req, socket, head) => {
    const path = (req.url ?? "").split("?")[0] as Path;
    if (!PATHS.includes(path)) return socket.destroy();
    const remote = req.socket.remoteAddress ?? "?";
    let sameIp = 0;
    for (const c of connections) if (c.remote === remote) sameIp++;
    if (sameIp >= ctx.config.maxConnectionsPerIp) {
      if (performance.now() - refusalLoggedAt > REFUSAL_LOG_MS) {
        refusalLoggedAt = performance.now();
        console.warn(`[server] ${remote} refused: it has ${sameIp} connections (MAX_CONNECTIONS_PER_IP)`);
      }
      return socket.destroy();
    }
    wss.handleUpgrade(req, socket, head, (ws) => {
      const conn = new Connection(ws, path, remote, ctx.config);
      connections.add(conn);
      if (path === "/login") {
        const s = new LoginSession(conn);
        conn.listen(
          (f) => ctx.registry.dispatchLogin(s, f),
          () => void connections.delete(conn),
        );
        conn.send(keyNotice(ServerMessage.KeyNotice));
      } else {
        const s = new GameSession(conn);
        games.add(s);
        conn.listen(
          (f) => ctx.registry.dispatchGame(s, f),
          async () => {
            connections.delete(conn);
            games.delete(s);
            await gameClosed(ctx, s);
          },
        );
        conn.send(keyNotice(ServerMessage.KeyNoticeGame));
      }
    });
  });

  return new Promise((resolve) => {
    server.listen(port, host, () => {
      const addr = server.address();
      resolve({
        server,
        port: typeof addr === "object" && addr ? addr.port : port,
        connections,
        async close() {
          clearInterval(heartbeat);
          for (const c of connections) c.close(1001, "server stopping");
          await Promise.all([...connections].map((c) => c.idle()));
          await Promise.all([...games].map((s) => gameClosed(ctx, s)));
          wss.close();
          await new Promise<void>((r) => server.close(() => r()));
        },
      });
    });
  });
}
