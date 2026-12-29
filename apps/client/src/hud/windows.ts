import { unscale, unscaledRect, viewportSize } from "../ui/size.js";

export interface Box {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

export interface WindowEntry {
  el: HTMLElement;
  name: string;
  feature: string;
  close(): void;
  back?(): boolean;
  keep?: boolean;
  over?: boolean;
}

interface Drag {
  el: HTMLElement;
  id: number;
  x: number;
  y: number;
  from: { x: number; y: number };
  box: DOMRect;
}

const Z_BASE = 20;
const GAP = 10;
const HANDLE_SELECTOR = "h2.lx-plate, .it-head, .sx-head, .sx-trade > .lx-plate";
const KEEP_X = 90;
const KEEP_Y = 40;
const CLOSE_TRIES = 4;

const overlaps = (a: Box, b: Box): boolean =>
  Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1;

const shifted = (box: Box, dx: number): Box => ({ left: box.left + dx, right: box.right + dx, top: box.top, bottom: box.bottom });

export function dodgeOffset(box: Box, others: Box[], width: number): number {
  return others.some((other) => overlaps(box, other))
    ? (others
        .flatMap((other) => [other.left - GAP - box.right, other.right + GAP - box.left])
        .sort((a, b) => Math.abs(a) - Math.abs(b))
        .find((dx) => {
          const moved = shifted(box, dx);
          return moved.left >= 0 && moved.right <= width && !others.some((other) => overlaps(moved, other));
        }) ?? 0)
    : 0;
}

export class WindowStack {
  options: { small(): boolean; changed(): void };
  #entries = new Map<HTMLElement, WindowEntry>();
  #open: WindowEntry[] = [];
  #moved = new Map<HTMLElement, { x: number; y: number }>();
  #observer: MutationObserver;
  #drag: Drag | null = null;
  #abort = new AbortController();

  constructor(options: { small(): boolean; changed(): void }) {
    this.options = options;
    this.#observer = new MutationObserver(() => this.#sync());
  }

  add(...entries: WindowEntry[]): void {
    for (const entry of entries) {
      this.#entries.set(entry.el, entry);
      this.#observer.observe(entry.el, { attributes: true, attributeFilter: ["hidden"] });
    }
    this.#sync();
  }

  drop(feature: string): void {
    for (const [el, entry] of [...this.#entries]) {
      if (entry.feature === feature) {
        this.#entries.delete(el);
        this.#moved.delete(el);
      }
    }
    this.#observer.disconnect();
    for (const el of this.#entries.keys()) this.#observer.observe(el, { attributes: true, attributeFilter: ["hidden"] });
    this.#sync();
  }

  mount(root: HTMLElement): void {
    this.unmount();
    const { signal } = (this.#abort = new AbortController());
    root.addEventListener("pointerdown", (e) => this.#down(e), { capture: true, signal });
    root.addEventListener("pointermove", (e) => this.#move(e), { signal });
    for (const type of ["pointerup", "pointercancel"] as const) {
      root.addEventListener(
        type,
        (e) => {
          if (e.pointerId === this.#drag?.id) this.#drag = null;
        },
        { signal },
      );
    }
    root.addEventListener(
      "dblclick",
      (e) => {
        const entry = this.#handleOf(e.target);
        if (entry) this.#place(entry.el, null);
      },
      { signal },
    );
    root.addEventListener(
      "resize",
      () => {
        for (const el of [...this.#moved.keys()]) this.#place(el, null);
      },
      { signal },
    );
  }

  unmount(): void {
    this.#abort.abort();
    this.#drag = null;
  }

  isOpen(name: string): boolean {
    this.#sync();
    return this.#open.some((entry) => entry.name === name);
  }

  get count(): number {
    this.#sync();
    return this.#open.length;
  }

  get any(): boolean {
    this.#sync();
    return this.#open.length > 0;
  }

  cancel(): boolean {
    this.#sync();
    const top = this.#open.at(-1);
    if (!top) return false;
    if (!top.back?.()) top.close();
    return true;
  }

  clear(): void {
    this.#sync();
    for (const entry of [...this.#open].reverse()) {
      if (!entry.keep) for (let i = 0; i < CLOSE_TRIES && !entry.el.hidden; i++) entry.close();
    }
  }

  raise(name: string): void {
    const entry = this.#open.find((e) => e.name === name);
    if (entry && entry !== this.#open.at(-1)) {
      this.#open.splice(this.#open.indexOf(entry), 1);
      this.#open.push(entry);
      this.#restack();
    }
  }

  #syncing = false;

  #sync(): void {
    if (this.#syncing) return;
    this.#syncing = true;
    let changed = false;
    for (const entry of [...this.#open]) {
      if (this.#entries.get(entry.el) !== entry || entry.el.hidden) {
        this.#open.splice(this.#open.indexOf(entry), 1);
        changed = true;
      }
    }
    for (const entry of this.#entries.values()) {
      if (entry.el.hidden || this.#open.includes(entry)) continue;
      changed = true;
      this.#open.push(entry);
      if (this.options.small()) {
        this.#place(entry.el, null);
        if (!entry.over) {
          for (const other of [...this.#open]) {
            if (other.feature !== entry.feature && !other.keep) {
              other.close();
              if (other.el.hidden) this.#open.splice(this.#open.indexOf(other), 1);
            }
          }
        }
      } else if (!this.#moved.has(entry.el)) this.#dodge(entry);
    }
    this.#syncing = false;
    if (changed) {
      this.#restack();
      this.options.changed();
    }
  }

  #restack(): void {
    this.#open.forEach((entry, i) => {
      entry.el.style.zIndex = String(Z_BASE + i);
    });
  }

  #dodge(entry: WindowEntry): void {
    entry.el.style.removeProperty("translate");
    const dx = dodgeOffset(
      unscaledRect(entry.el),
      this.#open.filter((e) => e.feature !== entry.feature).map((e) => unscaledRect(e.el)),
      viewportSize().width,
    );
    if (dx !== 0) entry.el.style.translate = `${Math.round(dx)}px 0px`;
  }

  #place(el: HTMLElement, at: { x: number; y: number } | null): void {
    if (at) {
      this.#moved.set(el, at);
      el.style.translate = `${at.x}px ${at.y}px`;
    } else {
      this.#moved.delete(el);
      el.style.removeProperty("translate");
    }
  }

  #entryOf(target: EventTarget | null): WindowEntry | undefined {
    for (let node = target instanceof Element ? target : null; node; node = node.parentElement) {
      const entry = this.#entries.get(node as HTMLElement);
      if (entry) return entry;
    }
    return undefined;
  }

  #handleOf(target: EventTarget | null): WindowEntry | undefined {
    return target instanceof Element && target.closest(HANDLE_SELECTOR) && !target.closest("button, input, select")
      ? this.#entryOf(target)
      : undefined;
  }

  #down(e: PointerEvent): void {
    const entry = this.#entryOf(e.target);
    if (!entry) return;
    this.raise(entry.name);
    if (e.button !== 0 || this.#drag || this.options.small() || !this.#handleOf(e.target)) return;
    const [x = 0, y = 0] = entry.el.style.translate.split(" ").map((v) => parseFloat(v) || 0);
    this.#drag = {
      el: entry.el,
      id: e.pointerId,
      x: unscale(e.clientX),
      y: unscale(e.clientY),
      from: { x, y },
      box: unscaledRect(entry.el),
    };
  }

  #move(e: PointerEvent): void {
    const drag = this.#drag;
    if (!drag || e.pointerId !== drag.id) return;
    const clamp = (v: number, min: number, max: number): number => Math.min(max, Math.max(min, v));
    const { width, height } = viewportSize();
    const dx = clamp(unscale(e.clientX) - drag.x, KEEP_X - drag.box.right, width - KEEP_X - drag.box.left);
    const dy = clamp(unscale(e.clientY) - drag.y, 14 - drag.box.top, height - KEEP_Y - drag.box.top);
    this.#place(drag.el, { x: Math.round(drag.from.x + dx), y: Math.round(drag.from.y + dy) });
  }
}
