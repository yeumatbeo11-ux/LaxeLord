import type { FxBatch } from '../assets/fx-player/batch.js';
import type { FxView } from './types.js';

const MAX_ICONS = 6;
const SIZE = 7;
const ABOVE = 18;
const BLINK_MS = 5e3;

interface Icon {
  state: number;
  picture: number;
  endMs: number;
}

type HeadOf = (entity: number, out: Float32Array) => boolean;

export class StateIcons {
  pictures: Record<number, number>;
  of = new Map<number, Icon[]>();

  constructor(pictures: Record<number, number>) {
    this.pictures = pictures;
  }

  set(entity: number, state: number, endMs: number): void {
    const picture = this.pictures[state];
    if (!picture) return;
    let icons = this.of.get(entity);
    if (!icons) this.of.set(entity, (icons = []));
    const icon = icons.find((i) => i.state === state);
    if (icon) icon.endMs = endMs;
    else icons.push({ state, picture, endMs });
  }

  remove(entity: number, state: number | null): void {
    const icons = this.of.get(entity);
    if (!icons) return;
    if (state !== null) {
      const index = icons.findIndex((i) => i.state === state);
      if (index >= 0) icons.splice(index, 1);
    }
    if (!(state !== null && icons.length)) this.of.delete(entity);
  }

  clear(): void {
    this.of.clear();
  }

  count(entity: number): number {
    return this.of.get(entity)?.length ?? 0;
  }

  draw(batch: FxBatch, view: FxView, now: number, head: HeadOf, at: Float32Array): void {
    if (!this.of.size) return;
    this.batch = batch;
    this.view = view;
    this.now = now;
    this.head = head;
    this.at = at;
    this.of.forEach(this.row);
  }

  batch!: FxBatch;
  view!: FxView;
  now = 0;
  head!: HeadOf;
  at!: Float32Array;

  row = (icons: Icon[], entity: number): void => {
    const { batch, view, at, now } = this;
    let shown = 0;
    for (let i = 0; i < icons.length; i++) if (icons[i]!.endMs > now) shown++;
    if (!(shown = Math.min(shown, MAX_ICONS)) || !this.head(entity, at)) return;
    let slot = 0;
    for (let i = 0; i < icons.length && slot < shown; i++) {
      const icon = icons[i]!;
      const left = icon.endMs - now;
      if (left <= 0) continue;
      if (!batch.room(4, 6)) return;
      const alpha = left < BLINK_MS ? 0.55 + 0.4 * Math.cos(left / 110) : 0.95;
      const first = batch.vertices;
      const offset = (slot++ - (shown - 1) / 2) * 8;
      for (let v = 0; v < 4; v++) {
        const u = v & 1;
        const t = v >> 1;
        const x = offset + (u - 0.5) * SIZE;
        const y = (0.5 - t) * SIZE;
        batch.vertex(
          at[0]! + view.right[0]! * x + view.up[0]! * y,
          at[1]! + view.right[1]! * x + view.up[1]! * y,
          at[2]! + ABOVE + view.right[2]! * x + view.up[2]! * y,
          u,
          t,
          0,
          0,
          1,
          1,
          1,
          alpha,
          icon.picture,
          0,
          0,
        );
      }
      const index = batch.index;
      let n = batch.indices;
      index[n++] = first;
      index[n++] = first + 1;
      index[n++] = first + 2;
      index[n++] = first + 2;
      index[n++] = first + 1;
      index[n++] = first + 3;
      batch.indices = n;
    }
  };
}
