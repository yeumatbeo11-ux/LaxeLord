import type { Vector3 } from "three";
import { namespace } from "../../i18n/i18n.js";
import { fairTexts } from "../../data/fair-texts.js";
import type { Rgb } from "../types.js";
import type { Sprites } from "./sprites.js";

const fair = namespace(`fair`, fairTexts);

const DAMAGE_MS = 1100;
const MAX_DAMAGE = 48;
const WORD_ABOVE = 40;
const WORD_OWN = -76;

export type DamageKind = "hit" | "crit" | "miss" | "block";

const DAMAGE_COLORS: Record<DamageKind | "own", Rgb> = {
  hit: { r: 1, g: 0.97, b: 0.86 },
  crit: { r: 1, g: 0.72, b: 0.12 },
  miss: { r: 0.78, g: 0.84, b: 0.9 },
  block: { r: 0.6, g: 0.8, b: 1 },
  own: { r: 1, g: 0.25, b: 0.16 },
};

function damageCurve(t: number): { rise: number; scale: number; alpha: number } {
  return {
    rise: 14 + 58 * (1 - (1 - t) ** 3),
    scale: t < 0.12 ? 1.7 - (0.7 * t) / 0.12 : 1,
    alpha: t < 0.7 ? 1 : Math.max(0, (1 - t) / 0.3),
  };
}

interface Shown {
  at: Vector3;
  text: string;
  x: number;
  size: number;
  color: Rgb;
  born: number;
  word?: number;
}

export class DamageNumbers {
  list: Shown[] = [];
  turn = 0;

  add(hit: { kind: DamageKind; value: number }, at: Vector3, own: boolean, nowMs: number): void {
    if (this.list.length >= MAX_DAMAGE) this.list.shift();
    const crit = hit.kind === `crit`;
    this.list.push({
      at: at.clone(),
      text: hit.kind === `miss` ? `MISS` : hit.kind === `block` ? `BLOCK` : String(Math.max(0, Math.round(hit.value))),
      x: [0, -52, 52][this.turn++ % 3]!,
      size: crit ? 44 : hit.kind === `hit` ? 31 : 27,
      color: own && hit.kind !== `miss` && hit.kind !== `block` ? DAMAGE_COLORS.own : DAMAGE_COLORS[hit.kind],
      born: nowMs,
    });
  }

  resisted(immune: boolean, at: Vector3, own: boolean, nowMs: number): void {
    if (this.list.length >= MAX_DAMAGE) this.list.shift();
    this.list.push({
      at: at.clone(),
      text: fair(immune ? `immune` : `resisted`),
      x: 0,
      size: 24,
      color: DAMAGE_COLORS.block,
      born: nowMs,
      word: own ? WORD_OWN : WORD_ABOVE,
    });
  }

  draw(sprites: Sprites, nowMs: number): void {
    while (this.list[0] && nowMs - this.list[0].born >= DAMAGE_MS) this.list.shift();
    for (const shown of this.list) {
      const curve = damageCurve(Math.max(0, nowMs - shown.born) / DAMAGE_MS);
      if (shown.word === undefined) sprites.big(shown.at, shown.text, shown.x, curve.rise, shown.size * curve.scale, shown.color, curve.alpha);
      else
        sprites.label(
          shown.at,
          true,
          shown.text,
          shown.word > 0 ? curve.rise + shown.word : curve.rise / 3 + shown.word,
          shown.size,
          shown.color,
          curve.alpha,
        );
    }
  }

  clear(): void {
    this.list.length = 0;
  }
}
