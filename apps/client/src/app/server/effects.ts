export const SITTING_EFFECT = 19991;
export const MEAL_EFFECT = 19992;
export const PACE_EFFECT = 19993;
export const TOGETHER_EFFECT = 19994;
export const AUTO_ATTACK_EFFECT = 19995;
export const PROTECTED_EFFECT = 19990;
export const SAFE_TEXT_EFFECT = 11090;

export interface Effect {
  id: number;
  p0: number;
  p1: number;
  p2: number;
  remainingMs: number | null;
}

export interface ShownEffect {
  effect: Effect;
  endMs: number;
  words?: string;
  act?: () => void;
}

export const virtualEffect = (id: number, words: string, act?: () => void): ShownEffect => ({
  effect: { id, p0: 0, p1: 0, p2: 0, remainingMs: null },
  endMs: Infinity,
  words,
  ...(act && { act }),
});

export type EffectEvent =
  | { t: "despawn"; id: number }
  | { t: "mapChange" }
  | { t: "effect"; id: number; op: "cleared" }
  | { t: "effect"; id: number; op: "removed"; effect: Effect }
  | { t: "effect"; id: number; op: string; effect: Effect };

const NONE: ShownEffect[] = [];

export class EffectBook {
  #byEntity = new Map<number, Map<number, ShownEffect>>();

  event(e: { t: string } & Partial<{ id: number; op: string; effect: Effect }>, nowMs: number, selfId: number | null): void {
    if (e.t === "despawn") {
      if (e.id !== selfId) this.#byEntity.delete(e.id!);
      return;
    }
    if (e.t === "mapChange") {
      for (const id of this.#byEntity.keys()) if (id !== selfId) this.#byEntity.delete(id);
      return;
    }
    if (e.t !== "effect") return;
    if (e.op === "cleared") {
      this.#byEntity.delete(e.id!);
      return;
    }
    let effects = this.#byEntity.get(e.id!);
    if (e.op === "removed") effects?.delete(e.effect!.id);
    else {
      if (!effects) this.#byEntity.set(e.id!, (effects = new Map()));
      effects.set(e.effect!.id, {
        effect: e.effect!,
        endMs: e.effect!.remainingMs === null ? Infinity : nowMs + e.effect!.remainingMs,
      });
    }
  }

  list(id: number | null, nowMs: number): ShownEffect[] {
    const effects = id === null ? undefined : this.#byEntity.get(id);
    if (!effects?.size) return NONE;
    for (const [key, shown] of effects) if (shown.endMs + 2e3 < nowMs) effects.delete(key);
    return [...effects.values()];
  }

  clear(): void {
    this.#byEntity.clear();
  }
}

export function effectSecondsLeft({ endMs }: { endMs: number }, nowMs: number): number | null {
  if (endMs === Infinity) return null;
  const seconds = Math.max(0, Math.ceil((endMs - nowMs) / 1e3));
  return seconds < 999999 ? seconds : null;
}
