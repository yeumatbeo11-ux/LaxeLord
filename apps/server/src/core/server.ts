import { createServer, type Server } from "node:http";
import { WebSocketServer } from "ws";
import { ServerMessage } from "@laxelore/protocol/ids.js";
import { Connection, type Path } from "./connection.js";
import type { ServerContext } from "./context.js";
import { GameSession, LoginSession } from "./session.js";
import { keyNotice } from "./wire.js";
import { gameClosed } from "./process.js";
import { serveStatic } from "./static.js";
import { handleRegister } from "./register.js";

const PATHS: Path[] = ["/login", "/game"];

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
    serveStatic(ctx.config, req, res);
  });
  const wss = new WebSocketServer({ noServer: true, maxPayload: 1 << 20 });

  server.on("upgrade", (req, socket, head) => {
    const path = (req.url ?? "").split("?")[0] as Path;
    if (!PATHS.includes(path)) return socket.destroy();
    wss.handleUpgrade(req, socket, head, (ws) => {
      const conn = new Connection(ws, path, req.socket.remoteAddress ?? "?");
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
