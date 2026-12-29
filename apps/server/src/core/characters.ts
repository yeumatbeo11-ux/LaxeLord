import { and, asc, eq, sql } from "drizzle-orm";
import type { Item } from "@laxelore/protocol/item-codec.js";
import type { Db } from "../db/client.js";
import { characters, classTemplates } from "./schema.js";
import { characterItems } from "../game/items/schema.js";
import { characterQuests } from "../game/npc/schema.js";
import type { CharacterRow } from "./session.js";
import { EQUIPMENT_SLOTS, type ListedCharacter } from "./wire.js";

export const Container = { bag: 1, equipment: 3, storage: 4 } as const;

export type ClassTemplate = typeof classTemplates.$inferSelect;
export type ItemRow = typeof characterItems.$inferSelect;
export type NewCharacterRow = typeof characters.$inferInsert;
export type NewItemRow = Omit<typeof characterItems.$inferInsert, "characterId">;

export const toItem = (r: ItemRow): Item => ({
  id: r.itemId,
  count: r.count,
  durability: r.durability,
  intensify: r.intensify,
  quality: r.quality,
  options: r.options,
  text: r.text,
});

export function bySlot(rows: ItemRow[], size: number): (Item | null)[] {
  const out: (Item | null)[] = Array(size).fill(null);
  for (const r of rows) if (r.slot >= 0 && r.slot < size) out[r.slot] = toItem(r);
  return out;
}

export async function listCharacters(db: Db, accountId: number): Promise<ListedCharacter[]> {
  const rows = await db.select().from(characters).where(eq(characters.accountId, accountId)).orderBy(asc(characters.slot));
  const equip = rows.length
    ? await db
        .select({ characterId: characterItems.characterId, slot: characterItems.slot, itemId: characterItems.itemId })
        .from(characterItems)
        .innerJoin(characters, eq(characters.id, characterItems.characterId))
        .where(and(eq(characters.accountId, accountId), eq(characterItems.container, Container.equipment)))
    : [];
  return rows.map((c) => {
    const equipment = Array<number>(EQUIPMENT_SLOTS).fill(0);
    for (const e of equip) if (e.characterId === c.id && e.slot < EQUIPMENT_SLOTS) equipment[e.slot] = e.itemId;
    return {
      slot: c.slot,
      tribe: c.tribe,
      classId: c.classId,
      name: c.name,
      level: c.level,
      gender: c.gender,
      face: c.face,
      hairStyle: c.hairStyle,
      hairColor: c.hairColor,
      eye: c.eye,
      bodySize: c.bodySize,
      mapId: c.mapId,
      charId: c.id,
      equipment,
    };
  });
}

export async function nameTaken(db: Db, name: string): Promise<boolean> {
  const [hit] = await db
    .select({ id: characters.id })
    .from(characters)
    .where(sql`lower(${characters.name}) = lower(${name})`)
    .limit(1);
  return hit !== undefined;
}

export async function classTemplate(db: Db, classId: number): Promise<ClassTemplate | undefined> {
  const [row] = await db.select().from(classTemplates).where(eq(classTemplates.classId, classId)).limit(1);
  return row;
}

export async function insertCharacter(db: Db, row: NewCharacterRow, items: NewItemRow[]): Promise<CharacterRow> {
  return db.transaction(async (tx) => {
    const [made] = await tx.insert(characters).values(row).returning();
    if (!made) throw new Error("insert returned nothing");
    if (items.length) await tx.insert(characterItems).values(items.map((i) => ({ ...i, characterId: made.id })));
    return made;
  });
}

export async function deleteCharacter(db: Db, accountId: number, charId: number): Promise<boolean> {
  const gone = await db
    .delete(characters)
    .where(and(eq(characters.id, charId), eq(characters.accountId, accountId)))
    .returning({ id: characters.id });
  return gone.length > 0;
}

export async function loadCharacter(db: Db, accountId: number, charId: number): Promise<CharacterRow | undefined> {
  const [row] = await db
    .select()
    .from(characters)
    .where(and(eq(characters.id, charId), eq(characters.accountId, accountId)))
    .limit(1);
  return row;
}

export async function loadItems(db: Db, charId: number, container: number): Promise<ItemRow[]> {
  return db
    .select()
    .from(characterItems)
    .where(and(eq(characterItems.characterId, charId), eq(characterItems.container, container)));
}

export async function loadQuests(db: Db, charId: number): Promise<{ active: number[]; completed: number[] }> {
  const rows = await db.select().from(characterQuests).where(eq(characterQuests.characterId, charId));
  return {
    active: rows.filter((q) => q.state === 1).map((q) => q.questId),
    completed: rows.filter((q) => q.state === 2).map((q) => q.questId),
  };
}

export async function saveCharacter(db: Db, c: CharacterRow): Promise<void> {
  const { id, accountId: _a, createdAt: _c, ...rest } = c;
  await db
    .update(characters)
    .set({ ...rest, lastSeenAt: new Date() })
    .where(eq(characters.id, id));
}
