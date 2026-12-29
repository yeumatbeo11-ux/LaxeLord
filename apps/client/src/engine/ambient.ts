import type { AmbientPlace, AmbientSet } from "./ambient-storm-forest.js";

export const AMBIENT_MAP = 50002;
const TICK_MS = 500;

export interface AmbientSound {
  more?(base: string, parts: AmbientSet["parts"]): void;
  steady?(id: number, volume: number, a: number, b: number, round: [number, number]): void;
}

export function loudness(
  { x, y, radius, least }: { x: number; y: number; radius: number; least: number },
  at: { x: number; y: number },
): number {
  const d = Math.hypot(at.x - x, at.y - y);
  return d < radius ? least + (1 - d / radius) * (1 - least) : 0;
}

export class Ambient {
  sound: AmbientSound;
  self: () => { x: number; y: number } | undefined;
  #places: AmbientPlace[] = [];
  #map: number | null = null;
  #next = 0;

  constructor(sound: AmbientSound, self: () => { x: number; y: number } | undefined) {
    this.sound = sound;
    this.self = self;
  }

  enter(map: number | null): void {
    this.#map = map;
    this.#places = [];
    if (map === 50002) {
      import("./ambient-storm-forest.js").then(
        ({ default: set }) => {
          this.sound.more?.(`/ui/uisounds/${set.file}`, set.parts);
          if (this.#map === map) this.#places = set.places;
        },
        (error) => console.warn(`no sounds of the map`, error),
      );
    }
  }

  frame(nowMs: number): void {
    if (this.#places.length === 0 || nowMs < this.#next) return;
    this.#next = nowMs + TICK_MS;
    const self = this.self();
    if (self) for (const place of this.#places) this.sound.steady?.(place.id, loudness(place, self), 0, 0, [place.round[0], place.round[1]]);
  }
}
