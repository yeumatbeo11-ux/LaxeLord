import { isTextField } from "./keyboard.js";

const EDGE_TURN_SPEED = (0.0078125 * Math.PI * 60) / 1e3;
const EDGE_TURN_FADE_MS = (256 / 60) * 1e3;
const EDGE_TURN_RAMP_MS = 150;
const EDGE_PX = 8;

export class EdgeTurn {
  canvas: HTMLCanvasElement;
  may: () => boolean;
  #side = 0;
  #heldMs = 0;
  #stopped = false;
  #x = 0;
  #y = 0;
  #fromY = 0;

  constructor(canvas: HTMLCanvasElement, may: () => boolean) {
    this.canvas = canvas;
    this.may = may;
    for (const type of ["pointermove", "pointerdown"] as const) {
      canvas.addEventListener(type, (e) => {
        if (e.pointerType === "mouse") this.#moved(e);
      });
    }
    canvas.addEventListener("pointerleave", (e) => {
      if (e.pointerType === "mouse") this.#side = 0;
    });
  }

  turn(ms: number): number {
    if (this.#side === 0 || this.#stopped) return 0;
    const doc = this.canvas.ownerDocument;
    if (
      !(
        this.may() &&
        doc.hasFocus() &&
        !isTextField(doc.activeElement) &&
        this.#sideOf(this.#x) === this.#side &&
        doc.elementFromPoint(this.#x, this.#y) === this.canvas
      )
    )
      this.#stopped = true;
    this.#heldMs += ms;
    if (this.#heldMs <= 0) return 0;
    const strength = Math.min(1, this.#heldMs / EDGE_TURN_RAMP_MS, 2 - this.#heldMs / EDGE_TURN_FADE_MS);
    if (strength <= 0) this.#stopped = true;
    return this.#stopped ? 0 : this.#side * EDGE_TURN_SPEED * strength * ms;
  }

  #sideOf(x: number): number {
    const rect = this.canvas.getBoundingClientRect();
    return x < rect.left + EDGE_PX ? -1 : +(x >= rect.right - EDGE_PX);
  }

  #restart(): void {
    this.#heldMs = -250;
    this.#fromY = this.#y;
  }

  #moved(e: PointerEvent): void {
    this.#x = e.clientX;
    this.#y = e.clientY;
    const side = this.#sideOf(e.clientX);
    if (side !== this.#side) {
      this.#side = side;
      this.#stopped = false;
      this.#restart();
    }
    if (this.#heldMs < 0 && Math.abs(this.#y - this.#fromY) > 40) this.#restart();
    if (e.buttons !== 0) this.#stopped = true;
  }
}
