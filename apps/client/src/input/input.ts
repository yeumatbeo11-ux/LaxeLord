import { KeyboardInput } from "./keyboard.js";
import { PointerInput } from "./pointer-input.js";
import { StickView } from "./stick-view.js";

export type InputEvent =
  | { t: "stick"; dx: number; dy: number }
  | { t: "stickEnd" }
  | { t: "turn"; side: number }
  | { t: "orbit"; dx: number; dy: number }
  | { t: "zoom"; notches: number }
  | { t: "tap"; x: number; y: number }
  | { t: "bothButtons"; on: boolean }
  | { t: "nextTarget"; back?: boolean }
  | { t: "cancel" }
  | { t: "chatOpen" }
  | { t: "jump" }
  | { t: "autoRun"; on?: boolean }
  | { t: "autoAttack" }
  | { t: "interact"; held: boolean }
  | { t: "quickSlot"; index: number };

export interface Input {
  attach(canvas: HTMLCanvasElement, overlay: HTMLElement): void;
  detach(): void;
  on(listener: (e: InputEvent) => void): () => void;
  setEnabled(on: boolean): void;
}

export function createInput(): Input {
  const listeners = new Set<(e: InputEvent) => void>();
  const emit = (e: InputEvent): void => {
    for (const listener of [...listeners]) listener(e);
  };
  let enabled = true;
  let parts: { view: StickView; keyboard: KeyboardInput; pointers: PointerInput } | null = null;
  return {
    attach(canvas, overlay) {
      this.detach();
      const view = new StickView(overlay);
      const keyboard = new KeyboardInput(canvas.ownerDocument, emit);
      parts = { view, keyboard, pointers: new PointerInput(canvas, view, emit, (on) => keyboard.look(on)) };
      parts.pointers.setEnabled(enabled);
      parts.keyboard.setEnabled(enabled);
    },
    detach() {
      parts?.pointers.dispose();
      parts?.keyboard.dispose();
      parts?.view.dispose();
      parts = null;
    },
    on(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    setEnabled(on) {
      enabled = on;
      parts?.pointers.setEnabled(on);
      parts?.keyboard.setEnabled(on);
    },
  };
}
