import { and, asc, count, eq, gte, lt, min, sql } from "drizzle-orm";
import type { Db } from "../../db/client.js";
import { cryptRecords } from "./schema.js";

const WEEK_MS = 7 * 86_400_000;
const LISTED = 10;
/** As RESULT_SIZES of the client's host/crypt-protocol.ts. */
const SIZES = ["duo", "party", "raid"] as const;
export type Size = (typeof SIZES)[number];
export const sizeOf = (players: number): Size => (players <= 5 ? "duo" : players === 6 ? "party" : "raid");

const { size: sizeColumn, ms: msColumn, at, names } = cryptRecords;

async function best(db: Db, since: Date): Promise<Record<string, object[]>> {
  const lists = SIZES.map(async (size) => {
    const rows = await db.select().from(cryptRecords).where(and(eq(sizeColumn, size), gte(at, since))).orderBy(asc(msColumn)).limit(LISTED);
    return [size, rows.map((r) => ({ ms: r.ms, names: r.names, utc: r.at.getTime() }))] as const;
  });
  return Object.fromEntries(await Promise.all(lists));
}

export const records = async (db: Db): Promise<{ week: object; all: object }> => ({ week: await best(db, new Date(Date.now() - WEEK_MS)), all: await best(db, new Date(0)) });

export interface Finish {
  size: Size;
  rank: number;
  serverFirst: boolean;
  /** Of each who was there, from before this run; undefined for the first time. */
  before: Map<string, number | undefined>;
}

export async function addRecord(db: Db, ms: number, players: string[]): Promise<Finish> {
  const size = sizeOf(players.length);
  const before = new Map<string, number | undefined>();
  for (const name of players) {
    const [mine] = await db.select({ ms: min(msColumn) }).from(cryptRecords).where(sql`${name} = any(${names})`);
    before.set(name, mine?.ms ?? undefined);
  }
  const [any] = await db.select({ n: count() }).from(cryptRecords);
  const week = and(eq(sizeColumn, size), gte(at, new Date(Date.now() - WEEK_MS)), lt(msColumn, ms));
  const [faster] = await db.select({ n: count() }).from(cryptRecords).where(week);
  await db.insert(cryptRecords).values({ size, ms, names: players });
  return { size, rank: faster!.n + 1, serverFirst: any!.n === 0, before };
}
