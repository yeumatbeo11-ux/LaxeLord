import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { Db } from "../../db/client.js";
import { skillEffects } from "./schema.js";

type LevelRow = [number, number, number, number, number, number, number[], number, number[][]];
type SkillRow = [number, string, string, number, number, LevelRow[]];

export async function seedCombat(db: Db, cacheDir: string): Promise<Record<string, number>> {
  const file = join(cacheDir, "data", "items", "skills.json");
  if (!existsSync(file)) return {};
  const { skills } = JSON.parse(readFileSync(file, "utf8")) as { skills: SkillRow[] };
  const rows = skills.flatMap(([baseId, , , , , levels]) =>
    levels.map(([step, , hp, , , , , , effects]) => ({ code: baseId * 10 + step, costHp: hp, effects })),
  );
  await db.delete(skillEffects);
  for (let i = 0; i < rows.length; i += 500) await db.insert(skillEffects).values(rows.slice(i, i + 500));
  return { skill_effects: rows.length };
}
