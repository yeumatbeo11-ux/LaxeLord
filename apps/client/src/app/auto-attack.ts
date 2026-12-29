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
