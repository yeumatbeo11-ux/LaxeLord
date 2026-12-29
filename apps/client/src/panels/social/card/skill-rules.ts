import { baseClass, classBit, jobMaskOf } from "./item-rules.js";
import type { ItemTables } from "./item-tables.js";
import type { CharStats, SkillInfo, SkillLevel, SkillProblem } from "./types.js";

export const learnedLevel = (learned: number[], baseId: number): number => {
  const code = learned.find((c) => Math.floor(c / 10) === baseId);
  return code === undefined ? 0 : (code % 10) + 1;
};

export const shownSkillLevel = (learned: number[], skill: SkillInfo): number =>
  skill.gauge ? 1 : learnedLevel(learned, skill.baseId);

export function nextSkillLevel(
  skill: SkillInfo,
  learned: number[],
  stats: CharStats,
): { next: SkillLevel | null; problems: SkillProblem[] } {
  if (skill.gauge) return { next: null, problems: ["maxLevel"] };
  const have = learnedLevel(learned, skill.baseId);
  const next = skill.levels.find((level) => level.level === have + 1) ?? null;
  const problems: SkillProblem[] = [];
  if (!next) return { next, problems: ["maxLevel"] };
  if ((next.jobMask & jobMaskOf(stats.classId)) === 0) problems.push("class");
  if (stats.level < next.charLevel) problems.push("level");
  if (next.before.some((code) => learnedLevel(learned, Math.floor(code / 10)) < (code % 10) + 1)) problems.push("before");
  if (stats.skillPoints < next.points) problems.push("points");
  if (have === 0 && learned.length >= 36) problems.push("bookFull");
  return { next, problems };
}

export const canLearnAnySkill = (tables: ItemTables, learned: number[], stats: CharStats): boolean =>
  stats.skillPoints > 0 &&
  ([1, 2] as const).some((page) =>
    skillGrid(tables, stats.classId, page, learned)
      .flat()
      .some((skill) => skill && nextSkillLevel(skill, learned, stats).problems.length === 0),
  );

export const isAdvancedSkill = (baseId: number): boolean => [3, 6, 7].includes(Math.floor(baseId / 100));

export const hasAdvancedSkill = (learned: number[]): boolean =>
  learned.some((code) => isAdvancedSkill(Math.floor(code / 10)));

export const GRID_WIDTH = 5;
export const GAUGE_SKILLS = [2001, 2002, 2005, 0, 0];

export function skillGrid(
  tables: ItemTables,
  classId: number,
  page: 1 | 2,
  learned: number[],
): (SkillInfo | null)[][] {
  const base = baseClass(classId);
  const mask = (jobMaskOf(classId) | classBit(base) | classBit(base + 8)) >>> 0;
  const left = new Map(
    [...tables.skills.values()]
      .filter(
        (skill) =>
          skill.passive === (page === 1) &&
          (!isAdvancedSkill(skill.baseId) || hasAdvancedSkill(learned)) &&
          ((skill.levels[0]?.jobMask ?? 0) & mask) !== 0,
      )
      .map((skill) => [skill.baseId, skill]),
  );
  const rows: (SkillInfo | null)[][] = [];
  for (const layoutRow of tables.skillLayout(base, page) ?? []) {
    const row = layoutRow.map((id) => left.get(id) ?? null);
    if (row.some(Boolean)) {
      rows.push(row);
      for (const skill of row) if (skill) left.delete(skill.baseId);
    }
  }
  const rest = [...left.values()].sort(
    (a, b) => (a.levels[0]?.charLevel ?? 0) - (b.levels[0]?.charLevel ?? 0) || a.baseId - b.baseId,
  );
  for (let i = 0; i < rest.length; i += GRID_WIDTH) {
    rows.push(Array.from({ length: GRID_WIDTH }, (_, j) => rest[i + j] ?? null));
  }
  if (page === 2) rows.push(GAUGE_SKILLS.map((id) => tables.skills.get(id) ?? null));
  return rows;
}
