import type { Frame } from "@laxelore/protocol/framing.js";
import type { Reader } from "@laxelore/protocol/reader.js";
import type { GameSession } from "../../core/session.js";
import type { NpcService, Op } from "./service.js";
import { skillBook } from "./wire.js";

export const SkillError = { maxLevel: 204, class: 24, level: 70, before: 201, points: 205, bookFull: 73 } as const;
const BOOK_SIZE = 36;

const classBit = (classId: number): number => (classId >= 1 && classId <= 32 ? 2 ** (classId - 1) : 0);

function jobMaskOf(classId: number): number {
  let mask = 0;
  for (let id = classId; id >= 1; id -= 8) mask += classBit(id);
  return mask;
}

const learnedLevel = (learned: number[], baseId: number): number => {
  const code = learned.find((c) => Math.floor(c / 10) === baseId);
  return code === undefined ? 0 : (code % 10) + 1;
};

const overlaps = (a: number, b: number): boolean => (a & b) !== 0;

export const learn = (n: NpcService, s: GameSession, r: Reader): Promise<Frame[]> => n.transact(s, async (op) => learnSkill(op, r));

function learnSkill({ c, data }: Op, r: Reader): Frame[] {
  const code = r.u16(28);
  const teacher = r.u32(24);
  const rule = data.skills.get(code);
  const refuse = (e: number): Frame[] => [skillBook(c.id, c.skills, c.skillPoints, e)];
  const info = data.npcs.get(teacher);
  if (!info || !info.services.includes("skills")) return refuse(SkillError.class);
  if (!rule || rule.gauge) return refuse(SkillError.maxLevel);
  const have = learnedLevel(c.skills, rule.baseId);
  if (rule.level !== have + 1) return refuse(SkillError.maxLevel);
  if (!overlaps(rule.jobMask, jobMaskOf(c.classId))) return refuse(SkillError.class);
  if (c.level < rule.charLevel) return refuse(SkillError.level);
  if (rule.before.some((b) => learnedLevel(c.skills, Math.floor(b / 10)) < (b % 10) + 1)) return refuse(SkillError.before);
  if (c.skillPoints < rule.points) return refuse(SkillError.points);
  if (have === 0 && c.skills.length >= BOOK_SIZE) return refuse(SkillError.bookFull);
  const at = c.skills.findIndex((k) => Math.floor(k / 10) === rule.baseId);
  c.skills = at >= 0 ? c.skills.map((k, i) => (i === at ? code : k)) : [...c.skills, code];
  c.skillPoints -= rule.points;
  return [skillBook(c.id, c.skills, c.skillPoints)];
}
