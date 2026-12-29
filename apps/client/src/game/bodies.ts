const REMAINS = new Map<number, number>([
  [51102100, 51027120],
  [51102110, 51027120],
  [51102120, 51027120],
  [51102300, 51102310],
  [51202200, 51131120],
]);

const DEATH_MS = new Map<number, number>(
  (
    [
      [1300, [51100800, 51100810]],
      [1333, [51101100, 51101110]],
      [2e3, [51101500, 51101510, 51101520, 51101530, 51101540, 51101550, 51101560, 51101570]],
      [2333, [51100100, 51100110, 51100200, 51100210]],
      [2833, [51101300, 51101310]],
      [3e3, [51100500, 51100510, 51100700, 51100710, 51100720, 51100730, 51101400, 51101410, 51102100, 51102110, 51102120]],
    ] as [number, number[]][]
  ).flatMap(([ms, models]) => models.map((m): [number, number] => [m, ms])),
);

export const deathMs = (modelId?: number): number => DEATH_MS.get(modelId ?? 0) ?? 0;

export const BODY_SWAP_MS = 1e3;
export const BODY_KEEP_MS = 3e3;
const REVERSE_FROM_MS = 2e3;
const BLEND_MS = 900;

export interface BodyEntity {
  kind: string;
  templateId: number;
  dead: boolean;
  anim?: string;
  animSeq?: number;
  animRate?: number;
  animStartMs: number;
}

const fallen = (e: { dead: boolean; anim?: string; animSeq?: number }): boolean =>
  e.dead || (e.anim === "skill" && e.animSeq === 16);

export function bodySwapBlend(e: { animRate?: number; animStartMs: number }, nowMs: number): number {
  const rate = e.animRate ?? 1;
  const elapsed = Math.max(0, nowMs - e.animStartMs) * rate;
  const t = Math.min(1, Math.max(0, rate < 0 ? REVERSE_FROM_MS + elapsed : elapsed) / BLEND_MS);
  return t * t * (3 - 2 * t);
}

export interface ActorAssets {
  actor(spec: { kind: "monster"; modelId: number }): Promise<{ release(): void } | null>;
}

export class Remains {
  readonly assets: ActorAssets;
  readonly monster: (templateId: number) => { modelId: number };
  private readonly kept = new Map<number, Promise<{ release(): void } | null>>();

  constructor(assets: ActorAssets, monster: (templateId: number) => { modelId: number }) {
    this.assets = assets;
    this.monster = monster;
  }

  of(e: BodyEntity): number {
    return e.kind === "monster" && fallen(e) ? this.after(e.templateId) : 0;
  }

  expect(e: BodyEntity): void {
    const remains = e.kind === "monster" ? this.after(e.templateId) : 0;
    const model = remains && fallen(e) ? (e.dead ? 0 : this.monster(e.templateId).modelId) : remains;
    if (model !== 0 && !this.kept.has(model)) {
      this.kept.set(model, this.assets.actor({ kind: "monster", modelId: model }).catch(() => null));
    }
  }

  forget(): void {
    for (const p of this.kept.values()) p.then((a) => a?.release());
    this.kept.clear();
  }

  private after(templateId: number): number {
    return REMAINS.get((this.monster(templateId) as { modelId: number } | undefined)?.modelId ?? 0) ?? 0;
  }
}
