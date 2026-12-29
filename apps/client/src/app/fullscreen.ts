import { el } from "../ui/dom.js";
import { switchRow } from "../ui/settings-widgets.js";
import { settingsText } from "../i18n/texts/settings.js";
import { text } from "./messages.js";
import { installButton, type Install } from "./install.js";

const FULLSCREEN_KEY = "laxe.fullscreen";
const FULLSCREEN_ESC_KEY = "laxe.fullscreen.esc";
const ESC_AFTER_LEAVE_MS = 500;
const PHONE_SIDE = 900;

export const isInstalled = (win: Window = window): boolean =>
  ["standalone", "fullscreen", "minimal-ui"].some((m) => win.matchMedia(`(display-mode: ${m})`).matches) ||
  (win.navigator as Navigator & { standalone?: boolean }).standalone === true;

export const safeStorage = (): Storage | null => {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
};

interface KeyboardLock {
  lock?(keys: string[]): Promise<void>;
  unlock?(): void;
}

export interface FullscreenOptions {
  touch: boolean;
  installed: boolean;
  win?: Window;
  doc?: Document;
  screen?: Screen;
  store?: Storage | null;
  tell?: (what: "esc" | "browser") => void;
}

export class Fullscreen {
  private readonly doc: Document;
  private readonly screen: Screen;
  private readonly store: Storage | null;
  private readonly win: Window | null;
  private readonly tell: (what: "esc" | "browser") => void;
  private readonly whole: MediaQueryList | null;
  private readonly heard = new Set<() => void>();
  private wanted: boolean;
  private left = false;
  private leftAtMs = -Infinity;
  private locked = false;
  readonly possible: boolean;

  constructor({ touch, installed, win = window, doc = document, screen = window.screen, store = safeStorage(), tell = () => undefined }: FullscreenOptions) {
    this.doc = doc;
    this.screen = screen;
    this.store = store;
    this.win = win ?? null;
    this.tell = tell;
    this.whole = win?.matchMedia?.("(display-mode: fullscreen)") ?? null;
    this.possible = !(touch && installed) && doc.fullscreenEnabled === true && typeof doc.documentElement.requestFullscreen === "function";
    this.wanted = touch;
    try {
      const saved = store?.getItem(FULLSCREEN_KEY);
      if (saved === "on" || saved === "off") this.wanted = saved === "on";
    } catch {
    }
    const changed = (): void => {
      for (const f of this.heard) f();
    };
    doc.addEventListener("fullscreenchange", () => {
      this.left = !this.on && !this.doc.hidden;
      if (!this.on) this.leftAtMs = performance.now();
      this.holdEsc();
      changed();
    });
    doc.addEventListener("visibilitychange", () => {
      if (doc.hidden && performance.now() - this.leftAtMs < 1000) this.left = false;
    });
    this.whole?.addEventListener("change", changed);
    win?.addEventListener(
      "keydown",
      (e) => {
        if (e.key === "Escape" && (this.on ? !this.locked : performance.now() - this.leftAtMs < ESC_AFTER_LEAVE_MS)) {
          e.preventDefault();
          e.stopImmediatePropagation();
        }
      },
      { capture: true },
    );
  }

  get on(): boolean {
    return this.doc.fullscreenElement !== null;
  }
  get byBrowser(): boolean {
    return !this.on && this.whole?.matches === true;
  }

  onChange(f: () => void): void {
    this.heard.add(f);
  }

  entering(): void {
    if (this.wanted && !this.left && !this.byBrowser) this.request();
  }

  toggle(): void {
    if (!this.possible) return;
    if (this.byBrowser) {
      this.tell("browser");
      return;
    }
    this.wanted = !this.on;
    try {
      this.store?.setItem(FULLSCREEN_KEY, this.wanted ? "on" : "off");
    } catch {
    }
    if (this.wanted) this.request();
    else this.doc.exitFullscreen().catch(() => undefined);
  }

  private holdEsc(): void {
    const keyboard = (this.win?.navigator as (Navigator & { keyboard?: KeyboardLock }) | undefined)?.keyboard;
    this.locked = false;
    if (!this.on) {
      keyboard?.unlock?.();
      return;
    }
    keyboard
      ?.lock?.(["Escape"])
      .then(() => {
        if (!this.on) return;
        this.locked = true;
        try {
          if (this.store?.getItem(FULLSCREEN_ESC_KEY)) return;
          this.store?.setItem(FULLSCREEN_ESC_KEY, "told");
        } catch {
        }
        this.tell("esc");
      })
      .catch(() => undefined);
  }

  private request(): void {
    if (!this.possible || this.on) return;
    this.doc.documentElement
      .requestFullscreen({ navigationUI: "hide" })
      .then(() => {
        const orientation = this.screen.orientation as ScreenOrientation & { lock?: (o: string) => Promise<void> };
        if (Math.min(this.screen.width, this.screen.height) < PHONE_SIDE) return orientation?.lock?.("landscape");
      })
      .catch(() => undefined);
  }
}

export const fullscreenTitle = (f: Fullscreen): string =>
  f.on ? text.fullscreenOn : f.byBrowser ? text.fullscreenBrowser : text.fullscreenOff;

export function fullscreenRows(f: Fullscreen, install: Install): HTMLElement[] {
  const rows: HTMLElement[] = [installButton(install)];
  if (f.possible) {
    const { el: row, draw } = switchRow(settingsText("fullscreen"), () => f.on || f.byBrowser, () => f.toggle());
    f.onChange(draw);
    rows.unshift(row);
  }
  return rows;
}

export function cornerButton(f: Fullscreen): HTMLButtonElement | null {
  if (!f.possible) return null;
  const b = el("button", "lx-icon app-corner", { type: "button", onclick: () => f.toggle() });
  const draw = (): void => {
    b.title = fullscreenTitle(f);
    b.setAttribute("aria-label", fullscreenTitle(f));
    b.classList.toggle("is-on", f.on || f.byBrowser);
  };
  f.onChange(draw);
  draw();
  return b;
}
