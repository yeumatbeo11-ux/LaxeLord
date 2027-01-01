import { isBoss } from "../monsters/index.js";

/** In cells. All numbers of this file are NEW, not original data. */
const SIGHT = 5;
const FIERCE_SIGHT = 8;
const BOSS_SIGHT = 12;
/** How much of the present target's damage another player has to have done to be turned on. */
export const TURN_AT = 1.3;
export const LOOK_EVERY = 500;
export const TURN_EVERY = 2000;

/** The scarecrows never fight. */
export const PASSIVE = new Set([10001, 10002]);

/** They see farther: those of level 10 and up whose name begins with Dark, Evil, Hell or Soul-eating. */
const FIERCE = new Set([
  10061, 10063, 10072, 10073, 10076, 10077, 10081, 10083, 10091, 10093, 10111, 10113, 10121, 10123, 10131, 10133, 10141, 10143, 10154, 10155,
  10156, 10157, 10164, 10165, 10166, 10167, 10345, 10380, 10381, 10382, 10383, 10384, 10385,
]);

/** From how many cells away it attacks first; 0 for one that never does. */
export const aggroCells = (templateId: number): number =>
  PASSIVE.has(templateId) ? 0 : isBoss(templateId) ? BOSS_SIGHT : FIERCE.has(templateId) ? FIERCE_SIGHT : SIGHT;
