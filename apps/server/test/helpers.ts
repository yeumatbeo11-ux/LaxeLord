import { sql } from "drizzle-orm";
import { WebSocket, type ClientOptions } from "ws";
import { FrameDecoder, encodeFrame, type Frame } from "@laxelore/protocol/framing.js";
import { startApp, type App } from "../src/app.js";
import { openDatabase, type Db } from "../src/db/client.js";
import { seedAccount, seedGameData } from "../src/db/seed-data.js";
import { loadConfig, type Config } from "../src/config.js";
import { customMonsters } from "../src/game/monsters/index.js";

export const ACCOUNT = "test";
export const PASSWORD = "laxelore";

export interface TestServer {
  app: App;
  base: string;
  stop(): Promise<void>;
}

export async function startTestServer(config: Partial<Config> = {}): Promise<TestServer> {
  process.env.LOG_UNHANDLED = "0";
  // The tests know the original world; custom-monsters.json changes with every monster the owner adds.
  customMonsters.clear();
  const database = await openDatabase({ dataDir: config.dataDir ?? "memory" });
  await database.migrate();
  await seedGameData(database.db, loadConfig().cacheDir);
  await seedAccount(database.db, ACCOUNT, PASSWORD);
  // Drop rate 1: the tests roll against the rates of the data files.
  const app = await startApp({ database, config: { dropRate: 1, port: 0, host: "127.0.0.1", databaseUrl: undefined, worldBossMinutes: 0, spawnFile: undefined, spawnEditorToken: undefined, ...config } });
  const server: TestServer = {
    app,
    base: `ws://127.0.0.1:${app.port}`,
    async stop() {
      // Not `app`: a test may have restarted it.
      await server.app.stop();
      await database.close();
    },
  };
  return server;
}

/** Every such write to the table fails inside the DB while `work` runs. */
export async function whileFailing(db: Db, write: "insert" | "update" | "delete", table: string, work: () => Promise<void>): Promise<void> {
  await db.execute(sql`create or replace function test_fail() returns trigger language plpgsql as $$ begin raise exception 'simulated failure'; end $$`);
  await db.execute(sql.raw(`create trigger test_fail before ${write} on ${table} for each row execute function test_fail()`));
  try {
    await work();
  } finally {
    await db.execute(sql.raw(`drop trigger test_fail on ${table}`));
  }
}

export class RawClient {
  private readonly ws: WebSocket;
  private readonly decoder = new FrameDecoder();
  private readonly queue: Frame[] = [];
  private waiter: (() => void) | undefined;
  closed = false;
  closeCode = 0;

  private constructor(ws: WebSocket) {
    this.ws = ws;
    ws.on("message", (data: Buffer) => {
      this.queue.push(...this.decoder.push(new Uint8Array(data)));
      this.waiter?.();
    });
    ws.on("close", (code) => {
      this.closed = true;
      this.closeCode = code;
      this.waiter?.();
    });
  }

  static open(url: string, options?: ClientOptions): Promise<RawClient> {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(url, options);
      ws.once("open", () => resolve(new RawClient(ws)));
      ws.once("error", reject);
    });
  }

  send(id: number, body: Uint8Array): void {
    this.sendBytes(encodeFrame(id, body));
  }

  sendBytes(bytes: Uint8Array): void {
    this.ws.send(bytes);
  }

  async next(timeoutMs = 3000): Promise<Frame> {
    const end = Date.now() + timeoutMs;
    while (!this.queue.length) {
      if (this.closed) throw new Error("connection closed");
      const left = end - Date.now();
      if (left <= 0) throw new Error("no frame in time");
      await new Promise<void>((resolve) => {
        const t = setTimeout(resolve, left);
        this.waiter = () => {
          clearTimeout(t);
          resolve();
        };
      });
      this.waiter = undefined;
    }
    return this.queue.shift()!;
  }

  close(): void {
    this.ws.close();
  }
}
