import { isBoss } from "../monsters/index.js";

/** In cells. All numbers of this file are NEW, not original data. */
const RADIUS = 8;
const BOSS_RADIUS = 12;
/** A player this many levels above the monster is left alone. */
export const TOO_STRONG = 8;
/** How much of the present target's damage another player has to have done to be turned on. */
export const TURN_AT = 1.3;
export const LOOK_EVERY = 500;
export const TURN_EVERY = 2000;

/** Besides the bosses: those of level 10 and up whose name begins with Dark, Evil, Hell or Soul-eating. */
const FIRST_STRIKERS = new Set([
  10061, 10063, 10072, 10073, 10076, 10077, 10081, 10083, 10091, 10093, 10111, 10113, 10121, 10123, 10131, 10133, 10141, 10143, 10154, 10155,
  10156, 10157, 10164, 10165, 10166, 10167, 10345, 10380, 10381, 10382, 10383, 10384, 10385,
]);

/** From how many cells away it attacks first; 0 for one that only fights back. */
export const aggroCells = (templateId: number): number => (isBoss(templateId) ? BOSS_RADIUS : FIRST_STRIKERS.has(templateId) ? RADIUS : 0);
