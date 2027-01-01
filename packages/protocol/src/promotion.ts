import type { Frame } from "./framing.js";
import { ServerMessage } from "./ids.js";
import type { Reader } from "./reader.js";
import { Writer } from "./writer.js";

/** The levels of the first and the second promotion. */
const PROMOTION_LEVELS = [20, 30] as const;

/** The promoted skills in the fourth row of the skill window. The data lets the first promotion learn them; here they wait for the second. */
const SECOND_PROMOTION_SKILLS: ReadonlySet<number> = new Set([
  ...[206, 208, 209],
  ...[307, 309],
  ...[405, 406, 407, 408, 409],
  ...[506, 507],
  ...[606, 607, 608, 609],
  ...[706, 708, 709],
  ...[807, 808],
  ...[907],
]);

/** 1 to 8, of any promotion: each promotion adds 8 to the class id. */
export const baseClass = (classId: number): number => ((classId - 1) % 8) + 1;

/** The class at that level; never below the one it has. */
export const promotedClass = (classId: number, level: number): number =>
  Math.max(classId, baseClass(classId) + 8 * PROMOTION_LEVELS.filter((l) => level >= l).length);

/** The character level a skill needs, given the one in the data. */
export const skillCharLevel = (baseId: number, charLevel: number): number =>
  SECOND_PROMOTION_SKILLS.has(baseId) ? Math.max(charLevel, PROMOTION_LEVELS[1]) : charLevel;

/** Has no usual header: the class comes first. */
export const encodePromote = (objectId: number, classId: number): Frame => ({
  id: ServerMessage.UpdatePromote,
  body: new Writer(10).u16(4, classId).u32(6, objectId).body,
});

export const decodePromote = (r: Reader): { classId: number; objectId: number } => ({ classId: r.u16(4), objectId: r.u32(6) });
