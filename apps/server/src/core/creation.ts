import { and, asc, eq } from "drizzle-orm";
import type { TextCodec } from "@laxelore/protocol/text-codec.js";
import type { Db } from "../db/client.js";
import { mapNpcs } from "../game/world/schema.js";
import { questTemplates } from "../game/npc/schema.js";
import { itemTemplates } from "../game/items/schema.js";
import { Container, type ClassTemplate, type NewItemRow } from "./characters.js";

export const CreateError = {
  badChar: 21,
  noName: 22,
  tooLong: 27,
  failed: 624,
  taken: 625,
  full: 626,
} as const;

export const MAX_CHARACTERS = 5;
const MAX_NAME_CHARS = 17;
const MAX_NAME_BYTES = 19;
const SPARE_POINTS = 5;

export function checkName(name: string, enc: TextCodec): number {
  if (name.length === 0) return CreateError.noName;
  const bytes = enc.encode(name);
  if ([...name].length > MAX_NAME_CHARS || bytes.length > MAX_NAME_BYTES) return CreateError.tooLong;
  if (!/^[\p{L}\p{Nd}]+$/u.test(name)) return CreateError.badChar;
  if (enc.decode(bytes) !== name) return CreateError.badChar;
  return 0;
}

export function checkStats(t: ClassTemplate, stats: number[]): boolean {
  if (stats.length !== 5 || t.stats.length !== 5) return false;
  let spent = 0;
  for (let i = 0; i < 5; i++) {
    const extra = stats[i]! - t.stats[i]!;
    if (!Number.isInteger(extra) || extra < 0) return false;
    spent += extra;
  }
  return spent === SPARE_POINTS;
}

export const START_MAP = 40006;
const START_TILE: [number, number] = [354, 449];
const NEXT_TO_TRAINER: [number, number] = [-3, -1];
export const CELL = 25;

export async function startPosition(db: Db, classId: number): Promise<{ mapId: number; x: number; y: number }> {
  const at = (tx: number, ty: number) => ({ mapId: START_MAP, x: tx * CELL + CELL / 2, y: ty * CELL + CELL / 2 });
  const [quest] = await db
    .select({ npc: questTemplates.startNpc })
    .from(questTemplates)
    .where(and(eq(questTemplates.classId, classId), eq(questTemplates.level, 0)))
    .orderBy(asc(questTemplates.id))
    .limit(1);
  if (quest?.npc) {
    const [npc] = await db
      .select({ x: mapNpcs.x, y: mapNpcs.y })
      .from(mapNpcs)
      .where(and(eq(mapNpcs.mapId, START_MAP), eq(mapNpcs.npcId, quest.npc)))
      .limit(1);
    if (npc) return at(Math.round(npc.x) + NEXT_TO_TRAINER[0], Math.round(npc.y) + NEXT_TO_TRAINER[1]);
  }
  return at(...START_TILE);
}

const HP_POTION = 5111001;
const MP_POTION = 5112001;
const POTIONS = 10;
const KNOWN_DURABILITY: Record<number, number> = { 1112000: 25, 2111001: 50, 2113001: 28 };
export const KNOWN_WEIGHT: Record<number, number> = { [HP_POTION]: 2, [MP_POTION]: 2 };

export const quickRaw = (kind: "item" | "skill", slot: number, id: number): number =>
  ((kind === "skill" ? 2 : 1) * 2 ** 30 + ((slot & 63) << 24) + (id & 0xffffff)) >>> 0;

export interface StartKit {
  items: NewItemRow[];
  skills: number[];
  quickBar: number[];
}

export async function startKit(db: Db, t: ClassTemplate): Promise<StartKit> {
  const ids = t.startEquip.filter((id) => id !== 0);
  const known = new Map<number, number | null>();
  for (const id of ids) {
    const [row] = await db.select({ d: itemTemplates.durability }).from(itemTemplates).where(eq(itemTemplates.id, id)).limit(1);
    known.set(id, row?.d ?? null);
  }
  const items: NewItemRow[] = t.startEquip.flatMap((itemId, slot) =>
    itemId === 0
      ? []
      : [{ container: Container.equipment, slot, itemId, count: 1, durability: known.get(itemId) ?? KNOWN_DURABILITY[itemId] ?? 0 }],
  );
  items.push(
    { container: Container.bag, slot: 0, itemId: HP_POTION, count: POTIONS },
    { container: Container.bag, slot: 1, itemId: MP_POTION, count: POTIONS },
  );
  const skills = t.startSkill ? [t.startSkill] : [];
  const quickBar = Array<number>(40).fill(0);
  if (t.startSkill) quickBar[1] = quickRaw("skill", 1, t.startSkill);
  quickBar[2] = quickRaw("item", 2, HP_POTION);
  quickBar[3] = quickRaw("item", 3, MP_POTION);
  return { items, skills, quickBar };
}
