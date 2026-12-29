import { keyCode, keyBindings } from "./bindings.js";
import type { InputEvent } from "./input.js";

const blocked = new WeakSet<KeyboardEvent>();
const FUNCTION_KEY = /^F(?:[1-9]|10|12)$/;

export const handledElsewhere = (event: KeyboardEvent): boolean => event.defaultPrevented && !blocked.has(event);

export function blockFunctionKeys(win: Window, when: () => boolean): void {
  win.addEventListener(
    "keydown",
    (e) => {
      if (!FUNCTION_KEY.test(e.code) || e.defaultPrevented || e.ctrlKey || e.altKey || e.metaKey || !when()) return;
      e.preventDefault();
      blocked.add(e);
    },
    { capture: true },
  );
}

const MOVES: Record<string, [number, number]> = {
  forward: [0, -1],
  back: [0, 1],
  stepLeft: [-1, 0],
  stepRight: [1, 0],
  turnLeft: [-1, 0],
  turnRight: [1, 0],
};

const ACTIONS: Record<string, InputEvent> = {
  nextTarget: { t: "nextTarget" },
  previousTarget: { t: "nextTarget", back: true },
  cancel: { t: "cancel" },
  chat: { t: "chatOpen" },
  jump: { t: "jump" },
  autoRun: { t: "autoRun" },
  autoAttack: { t: "autoAttack" },
  use: { t: "interact", held: true },
};

const actionAt = (code: string): string | undefined => keyBindings.at(code);

const BUTTON_INPUTS = new Set(["button", "checkbox", "color", "file", "image", "radio", "range", "reset", "submit"]);

export function isTextField(el: EventTarget | null): boolean {
  if (!(el instanceof Element)) return false;
  if (el instanceof HTMLInputElement) return !BUTTON_INPUTS.has(el.type);
  return el.matches('textarea, select, [contenteditable]:not([contenteditable="false"])');
}

function quickIndex(action: string | undefined): number | undefined {
  const digit = /^quick(\d)$/.exec(action ?? "")?.[1];
  return digit === undefined ? undefined : (Number(digit) + 9) % 10;
}

export class KeyboardInput {
  #held = new Set<string>();
  #using = false;
  #enabled = true;
  #autoRun = false;
  #looking = false;
  #dx = 0;
  #dy = 0;
  #turn = 0;
  #abort = new AbortController();
  #emit: (e: InputEvent) => void;

  constructor(doc: Document, emit: (e: InputEvent) => void) {
    this.#emit = emit;
    const win = doc.defaultView!;
    const signal = this.#abort.signal;
    win.addEventListener("keydown", (e) => this.#down(e), { signal });
    win.addEventListener("keyup", (e) => this.#up(e.code), { signal });
    win.addEventListener("blur", () => this.#release(), { signal });
    signal.addEventListener("abort", keyBindings.onChange(() => this.#release()));
    doc.addEventListener(
      "visibilitychange",
      () => {
        if (doc.hidden) {
          this.#release();
          this.#stopAutoRun();
        }
      },
      { signal },
    );
    win.addEventListener(
      "click",
      (e) => {
        const target = e.detail > 0 && e.target instanceof Element ? e.target.closest<HTMLElement>("button, a[href], summary") : null;
        if (target) {
          setTimeout(() => {
            if (this.#enabled && doc.activeElement === target) target.blur();
          });
        }
      },
      { signal, capture: true },
    );
    doc.addEventListener(
      "focusin",
      (e) => {
        if (isTextField(e.target)) {
          this.#release();
          this.#stopAutoRun();
        }
      },
      { signal },
    );
  }

  setEnabled(on: boolean): void {
    if (!on) this.#release();
    this.#enabled = on;
  }

  look(on: boolean): void {
    this.#looking = on;
    this.#move();
  }

  dispose(): void {
    this.#release();
    this.#abort.abort();
  }

  #down(e: KeyboardEvent): void {
    if (
      !this.#enabled ||
      handledElsewhere(e) ||
      e.isComposing ||
      e.ctrlKey ||
      e.altKey ||
      e.metaKey ||
      isTextField(e.target) ||
      (e.target instanceof Element &&
        e.target.closest("button, a[href], summary") !== null &&
        (e.code === "Space" || e.code === "Enter" || e.code === "NumpadEnter"))
    )
      return;
    const action = actionAt(keyCode(e));
    if (action && action in MOVES) {
      e.preventDefault();
      if (!this.#held.has(e.code)) {
        this.#held.add(e.code);
        this.#move();
      }
      return;
    }
    const index = quickIndex(action);
    const event: InputEvent | undefined = index === undefined ? (action ? ACTIONS[action] : undefined) : { t: "quickSlot", index };
    if (!event) return;
    e.preventDefault();
    if (e.repeat) return;
    if (event.t === "interact") this.#using = true;
    if (event.t === "autoRun") this.#autoRun = true;
    this.#emit({ ...event });
  }

  #up(code: string): void {
    if (actionAt(code) === "use") this.#stopUsing();
    if (this.#held.delete(code)) this.#move();
  }

  #stopUsing(): void {
    if (!this.#using) return;
    this.#using = false;
    this.#emit({ t: "interact", held: false });
  }

  #stopAutoRun(): void {
    if (!this.#autoRun) return;
    this.#autoRun = false;
    this.#emit({ t: "autoRun", on: false });
  }

  #release(): void {
    this.#stopUsing();
    if (this.#held.size === 0) return;
    this.#held.clear();
    this.#move();
  }

  #move(): void {
    let side = 0;
    let forth = 0;
    let turn = 0;
    for (const code of this.#held) {
      const action = actionAt(code)!;
      const [x, y] = MOVES[action]!;
      if (!this.#looking && (action === "turnLeft" || action === "turnRight")) turn += x;
      else side += x;
      forth += y;
    }
    const dx = Math.sign(side);
    const dy = Math.sign(forth);
    const sign = Math.sign(turn);
    const length = Math.hypot(dx, dy);
    if (sign !== this.#turn) this.#emit({ t: "turn", side: (this.#turn = sign) });
    if (dx !== this.#dx || dy !== this.#dy) {
      [this.#dx, this.#dy] = [dx, dy];
      this.#emit(length === 0 ? { t: "stickEnd" } : { t: "stick", dx: dx / length, dy: dy / length });
    }
  }
}
