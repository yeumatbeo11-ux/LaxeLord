import type { InputEvent } from "./input.js";
import type { StickView } from "./stick-view.js";

type Role = "press" | "orbit" | "stick" | "none";

interface Pointer {
  id: number;
  role: Role;
  touch: boolean;
  button: number;
  startX: number;
  startY: number;
  x: number;
  y: number;
  at: number;
}

const DRAG_PX = 8;
const STICK_RADIUS = 52;
const STICK_DEAD_PX = 12;
const PINCH_PX = 32;
const TAP_MS = 250;
const STICK_SIDE = 0.4;

export class PointerInput {
  #canvas: HTMLElement;
  #view: StickView;
  #emit: (e: InputEvent) => void;
  #orbiting: (on: boolean) => void;
  #abort = new AbortController();
  #pointers = new Map<number, Pointer>();
  #style: string | null;
  #enabled = true;
  #sticking = false;
  #pinch = 0;
  #both = false;

  constructor(canvas: HTMLElement, view: StickView, emit: (e: InputEvent) => void, orbiting: (on: boolean) => void = () => {}) {
    this.#canvas = canvas;
    this.#view = view;
    this.#emit = emit;
    this.#orbiting = orbiting;
    this.#style = canvas.getAttribute("style");
    for (const [name, value] of [
      ["touch-action", "none"],
      ["user-select", "none"],
      ["-webkit-user-select", "none"],
      ["-webkit-touch-callout", "none"],
    ] as const)
      canvas.style.setProperty(name, value);
    const signal = this.#abort.signal;
    const prevent = (e: Event): void => e.preventDefault();
    canvas.addEventListener("pointerdown", (e) => this.#down(e), { signal });
    canvas.addEventListener("pointermove", (e) => this.#move(e), { signal });
    canvas.addEventListener("pointerup", (e) => this.#up(e, true), { signal });
    canvas.addEventListener("pointercancel", (e) => this.#up(e, false), { signal });
    canvas.addEventListener(
      "lostpointercapture",
      (e) => {
        if (e.pointerType === "mouse" && e.buttons !== 0 && this.#pointers.has(e.pointerId)) this.#capture(e.pointerId);
        else this.#up(e, false);
      },
      { signal },
    );
    canvas.addEventListener("contextmenu", prevent, { signal });
    canvas.addEventListener("wheel", (e) => this.#wheel(e), { signal, passive: false });
    canvas.addEventListener("gesturestart", prevent, { signal, passive: false });
    canvas.addEventListener("touchstart", prevent, { signal, passive: false });
    canvas.ownerDocument.defaultView!.addEventListener("blur", () => this.#reset(), { signal });
  }

  setEnabled(on: boolean): void {
    if (!on) this.#reset();
    this.#enabled = on;
    this.#view.setVisible(on);
  }

  dispose(): void {
    this.#reset();
    this.#abort.abort();
    if (this.#style === null) this.#canvas.removeAttribute("style");
    else this.#canvas.setAttribute("style", this.#style);
  }

  #withRole(role: Role): Pointer[] {
    return [...this.#pointers.values()].filter((p) => p.role === role);
  }

  #down(e: PointerEvent): void {
    const active = this.#canvas.ownerDocument.activeElement;
    if (active instanceof HTMLElement && active !== this.#canvas.ownerDocument.body) active.blur();
    if (!this.#enabled || (e.pointerType === "mouse" && this.#pointers.has(e.pointerId))) return;
    this.#capture(e.pointerId);
    const touch = e.pointerType !== "mouse";
    if (touch) this.#view.touchSeen();
    const role: Role = touch || e.button === 0 ? "press" : e.button === 2 ? "orbit" : "none";
    this.#pointers.set(e.pointerId, {
      id: e.pointerId,
      role,
      touch,
      button: e.button,
      startX: e.clientX,
      startY: e.clientY,
      x: e.clientX,
      y: e.clientY,
      at: e.timeStamp,
    });
    if (role === "orbit") this.#orbiting(true);
    this.#startPinch();
  }

  #buttons(pointer: Pointer, buttons: number): void {
    const both = (buttons & 3) == 3;
    if (both === this.#both) return;
    this.#both = both;
    pointer.role = buttons & 2 ? "orbit" : "none";
    this.#orbiting(pointer.role === "orbit");
    this.#emit({ t: "bothButtons", on: both });
  }

  #capture(id: number): void {
    try {
      this.#canvas.setPointerCapture(id);
    } catch {
    }
  }

  #onStickSide(pointer: Pointer): boolean {
    const rect = this.#canvas.getBoundingClientRect();
    return pointer.touch && pointer.startX - rect.left < rect.width * STICK_SIDE;
  }

  #move(e: PointerEvent): void {
    const pointer = this.#pointers.get(e.pointerId);
    if (!pointer) return;
    if (!pointer.touch) this.#buttons(pointer, e.buttons);
    const lastX = pointer.x;
    const lastY = pointer.y;
    pointer.x = e.clientX;
    pointer.y = e.clientY;
    if (pointer.role === "press" && Math.hypot(pointer.x - pointer.startX, pointer.y - pointer.startY) > DRAG_PX) {
      if (pointer.touch) {
        if (this.#withRole("stick").length === 0 && this.#onStickSide(pointer)) {
          pointer.role = "stick";
          this.#view.start(pointer.startX, pointer.startY);
        } else {
          pointer.role = "orbit";
          this.#startPinch();
        }
      } else pointer.role = "none";
    }
    if (pointer.role === "stick") this.#stick(pointer);
    else if (pointer.role === "orbit") {
      const [a, b] = this.#withRole("orbit").filter((p) => p.touch);
      if (a && b) this.#pinchMove(a, b);
      else if (pointer.x !== lastX || pointer.y !== lastY) this.#emit({ t: "orbit", dx: pointer.x - lastX, dy: pointer.y - lastY });
    }
  }

  #stick(pointer: Pointer): void {
    const dx = pointer.x - pointer.startX;
    const dy = pointer.y - pointer.startY;
    const length = Math.hypot(dx, dy);
    const k = Math.min(1, STICK_RADIUS / Math.max(length, 1));
    this.#view.knob(dx * k, dy * k);
    if (length >= STICK_DEAD_PX) {
      this.#sticking = true;
      this.#emit({ t: "stick", dx: dx / length, dy: dy / length });
    } else this.#stickEnd();
  }

  #stickEnd(): void {
    if (!this.#sticking) return;
    this.#sticking = false;
    this.#emit({ t: "stickEnd" });
  }

  #startPinch(): void {
    const fingers = [...this.#pointers.values()].filter(
      (p) => p.touch && (p.role === "orbit" || (p.role === "press" && !this.#onStickSide(p))),
    );
    if (fingers.length < 2) return;
    for (const p of fingers) p.role = "orbit";
    this.#pinch = Math.hypot(fingers[0]!.x - fingers[1]!.x, fingers[0]!.y - fingers[1]!.y);
  }

  #pinchMove(a: Pointer, b: Pointer): void {
    const distance = Math.hypot(a.x - b.x, a.y - b.y);
    const notches = (distance - this.#pinch) / PINCH_PX;
    this.#pinch = distance;
    if (notches !== 0) this.#emit({ t: "zoom", notches });
  }

  #up(e: PointerEvent, ended: boolean): void {
    const pointer = this.#pointers.get(e.pointerId);
    if (!pointer) return;
    this.#pointers.delete(e.pointerId);
    if (!pointer.touch) {
      this.#buttons(pointer, 0);
      this.#orbiting(false);
    }
    if (pointer.role === "stick") {
      this.#view.end();
      this.#stickEnd();
    } else if (pointer.role === "press" && ended && (!pointer.touch || e.timeStamp - pointer.at <= TAP_MS)) {
      const rect = this.#canvas.getBoundingClientRect();
      this.#emit({ t: "tap", x: e.clientX - rect.left, y: e.clientY - rect.top });
    }
    this.#startPinch();
  }

  #wheel(e: WheelEvent): void {
    e.preventDefault();
    if (!this.#enabled || e.deltaY === 0) return;
    const px =
      e.deltaMode === WheelEvent.DOM_DELTA_PIXEL
        ? e.deltaY
        : e.deltaMode === WheelEvent.DOM_DELTA_LINE
          ? e.deltaY * 33.333333333333336
          : Math.sign(e.deltaY) * 100;
    this.#emit({ t: "zoom", notches: Math.max(-3, Math.min(3, -px / 100)) });
  }

  #reset(): void {
    this.#pointers.clear();
    if (this.#both) {
      this.#both = false;
      this.#emit({ t: "bothButtons", on: false });
    }
    this.#orbiting(false);
    this.#view.end();
    this.#stickEnd();
  }
}
