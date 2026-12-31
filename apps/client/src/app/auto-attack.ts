/** How often auto attack looks again when nothing told it to. */
export const LOOK_EVERY_MS = 250;
/** A monster that could not be reached is left alone this long. */
export const PASS_OVER_MS = 10_000;

export interface AutoAttackView {
  /** The player's character is free: not walking, swinging, casting, sitting, stunned or talking. */
  idle: boolean;
  target: { kind: string; alive: boolean } | undefined;
  /** The target may be fought: a monster, or the duel opponent the player chose. */
  enemy: boolean;
  passedOver: boolean;
}

/** "wait" leaves everything as it is; a player or NPC the player selected is never replaced. */
export function autoAttackStep({ idle, target, enemy, passedOver }: AutoAttackView): "wait" | "attack" | "next" {
  if (!idle) return "wait";
  if (!target || (target.kind === "monster" && (!target.alive || passedOver))) return "next";
  return enemy && target.alive ? "attack" : "wait";
}

/** After the server refused a skill, auto attack leaves it alone this long. */
export const CAST_AGAIN_MS = 3_000;
/** The same for a buff: no other target will make it work. */
export const BUFF_AGAIN_MS = 15_000;

/** Purification and Recovery by their base id, and the effects each takes away: CURES of the server's combat/status.ts. */
export const CURES: Readonly<Record<number, readonly number[]>> = {
  905: [16040, 16050, 16060, 16090, 16100],
  906: [16030, 16070, 16080, 16110],
};

export interface MarkedSkill {
  /** The skill's kind of target in the game data; only skills against enemies are cast. */
  target: string | undefined;
  cooling: boolean;
  affordable: boolean;
  /** The selected enemy is in the skill's range and the weapon in hand fits. */
  reaches: boolean;
  refused: boolean;
}

/** The place of the first marked skill that goes off now; null stands for one the character does not have, -1 for none. */
export function autoSkillSlot(marked: readonly (MarkedSkill | null)[]): number {
  return marked.findIndex(
    (s) => s !== null && (s.target === "enemy" || s.target === "area") && !s.cooling && s.affordable && s.reaches && !s.refused,
  );
}
