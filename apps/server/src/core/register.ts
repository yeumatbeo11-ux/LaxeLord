import type { IncomingMessage, ServerResponse } from "node:http";
import { sql } from "drizzle-orm";
import { nameProblem, passwordProblems } from "@laxelore/protocol/account-rules.js";
import type { ServerContext } from "./context.js";
import { accounts } from "./schema.js";
import { hashPassword } from "./password.js";

const MAX_BODY = 4096;
const WINDOW_MS = 10 * 60_000;
const PER_WINDOW = 5;
const recent = new Map<string, number[]>();

export function reply(res: ServerResponse, status: number, body: object): void {
  res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" });
  res.end(JSON.stringify(body));
}

function limited(ip: string): boolean {
  const now = Date.now();
  const times = (recent.get(ip) ?? []).filter((t) => now - t < WINDOW_MS);
  recent.set(ip, times);
  return times.length >= PER_WINDOW;
}

export function readBody(req: IncomingMessage, max = MAX_BODY): Promise<string | null> {
  return new Promise((resolve) => {
    let size = 0;
    const parts: Buffer[] = [];
    req.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size > max) {
        resolve(null);
        req.destroy();
      } else parts.push(chunk);
    });
    req.on("end", () => resolve(Buffer.concat(parts).toString("utf8")));
    req.on("error", () => resolve(null));
  });
}

export async function handleRegister(ctx: ServerContext, req: IncomingMessage, res: ServerResponse): Promise<void> {
  if (req.method !== "POST") return reply(res, 405, { ok: false, error: "failed" });
  const ip = req.socket.remoteAddress ?? "?";
  if (limited(ip)) return reply(res, 429, { ok: false, error: "rate_limited" });
  const raw = await readBody(req);
  let body: { name?: unknown; password?: unknown } = {};
  try {
    body = raw ? JSON.parse(raw) : {};
  } catch {
    return reply(res, 400, { ok: false, error: "failed" });
  }
  const name = typeof body.name == "string" ? body.name.trim() : "";
  const password = typeof body.password == "string" ? body.password : "";
  const problem = nameProblem(name) ?? passwordProblems(password, name)[0];
  if (problem) return reply(res, 400, { ok: false, error: problem });
  const [taken] = await ctx.db
    .select({ id: accounts.id })
    .from(accounts)
    .where(sql`lower(${accounts.name}) = lower(${name})`)
    .limit(1);
  if (taken) return reply(res, 409, { ok: false, error: "name_taken" });
  recent.get(ip)!.push(Date.now());
  await ctx.db.insert(accounts).values({ name, passwordHash: await hashPassword(password) });
  reply(res, 200, { ok: true });
}
