import { cursorFrames, FRAME_MS, type CursorKind } from "./cursors.js";

const LOOK_MS = 50;

export interface OutlinePick {
  t: string;
  id?: number | null;
}

export class Hover {
  canvas: HTMLCanvasElement;
  id: number | null = null;
  at: { x: number; y: number } | null = null;
  looked = -1 / 0;
  shown = "";
  off = new AbortController();
  frames = new Map<CursorKind, string[]>();

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    const { signal } = this.off;
    const leave = () => {
      this.at = null;
    };
    const move = (event: PointerEvent) => {
      if (event.pointerType !== "mouse" || event.buttons) {
        leave();
        return;
      }
      const box = canvas.getBoundingClientRect();
      this.at = { x: event.clientX - box.left, y: event.clientY - box.top };
    };
    canvas.addEventListener("pointermove", move, { signal });
    canvas.addEventListener("pointerup", move, { signal });
    for (const type of ["pointerleave", "pointercancel"]) canvas.addEventListener(type, leave, { signal });
  }

  update(nowMs: number, pick: (x: number, y: number) => OutlinePick): number | null {
    if (!this.at) return (this.id = null);
    if (nowMs - this.looked < LOOK_MS && nowMs >= this.looked) return this.id;
    this.looked = nowMs;
    const hit = pick(this.at.x, this.at.y);
    return (this.id = hit.t === "entity" || hit.t === "thing" ? (hit.id as number) : null);
  }

  picture(kind: CursorKind | null, nowMs: number): void {
    let cursor = "";
    if (kind) {
      let frames = this.frames.get(kind);
      if (!frames) this.frames.set(kind, (frames = cursorFrames(kind)));
      cursor = frames[Math.floor(nowMs / FRAME_MS) % frames.length] ?? "";
    }
    if (cursor !== this.shown) this.canvas.style.cursor = this.shown = cursor;
  }

  clear(): void {
    this.at = this.id = null;
    this.picture(null, 0);
  }

  dispose(): void {
    this.clear();
    this.off.abort();
  }
}
