import { watchTouch } from "./classes.js";
import { namespace } from "../i18n/i18n.js";
import { el } from "./dom.js";
import { UI_TEXTS } from "./texts.js";
import { Figures } from "./figures.js";
import { fitsBytes } from "./text-fit.js";
import { characterCreateScreen } from "./screens/character-create.js";
import { Hud, type HudState } from "./hud.js";
import { loginScreen } from "./screens/login.js";
import { characterSelectScreen } from "./screens/character-select.js";
import { loadingScreen, unavailableScreen } from "./screens/loading.js";
import type { AccountUi } from "./account/account.js";
import type { Quality } from "../assets/asset-store.js";
import type { CharCreateState, CharSelectState, ClassBase, LoadingState, LoginState, Screen, UiContext, UiEvent } from "./context.js";

const TOAST_MS = 2600;
const NOTICE_MS = 6e3;
const MAX_TOASTS = 3;

const uiText = namespace("ui", UI_TEXTS).text;

export interface UiOptions {
  strings?: Partial<Record<keyof typeof UI_TEXTS, string>>;
  fits?: (text: string, max: number) => boolean;
  quality?: Quality;
  classInfo?: (classId: number) => ClassBase | undefined;
  install?: () => HTMLElement;
}

export interface ScreenStates {
  login: LoginState;
  charSelect: CharSelectState;
  charCreate: CharCreateState;
  loading: LoadingState;
  unavailable: unknown;
  play: unknown;
}
export type ScreenName = keyof ScreenStates;

export interface Ui {
  mount(parent: HTMLElement): void;
  unmount(): void;
  show<K extends ScreenName>(name: K, state?: ScreenStates[K]): void;
  hud(state: HudState): void;
  chatLine(kind: string, from: string, text: string): void;
  toast(text: string, gone?: () => boolean): void;
  loadingProgress(fraction: number, label: string): void;
  on(listener: (e: UiEvent) => void): () => boolean;
  openChat(): void;
  openMenu(): void;
  cancel(): boolean;
}

export function createUi(options: UiOptions = {}): Ui {
  const listeners = new Set<(e: UiEvent) => void>();
  const context: UiContext = {
    text: { ...uiText, ...options.strings },
    fits: options.fits ?? fitsBytes,
    ...(options.classInfo && { classInfo: options.classInfo }),
    ...(options.install && { install: options.install }),
    figures: new Figures(options.quality),
    openAccount: async (name) => {
      const { createAccount } = await import("./account/account.js");
      if (current !== "login" || !root.parentElement) return;
      if (!account) {
        account = createAccount({
          on(e) {
            if (e.t !== "done") return;
            screens.login.el.querySelector<HTMLInputElement>("[name=account]")!.value = e.name;
            screens.login.el.querySelector<HTMLInputElement>("[name=password]")!.focus();
          },
        });
        account.mount(root.parentElement);
      }
      account.open(name);
    },
    emit: (e) => {
      for (const listener of [...listeners]) listener(e);
    },
  };
  let account: AccountUi | null = null;
  const hud = new Hud(context);
  const loading = loadingScreen(context);
  const screens: { [K in Exclude<ScreenName, "play">]: Screen<ScreenStates[K]> } = {
    login: loginScreen(context),
    charSelect: characterSelectScreen(context),
    charCreate: characterCreateScreen(context),
    loading,
    unavailable: unavailableScreen(context),
  };
  const notices = el("div", "lx-notices", { attrs: { role: "status" } });
  const toasts = el("div", "lx-toasts", { attrs: { role: "status" } });
  const rotate = el(
    "div",
    "lx-rotate",
    { attrs: { role: "alert" } },
    el("div", "lx-phone", { attrs: { "aria-hidden": "true" } }),
    el("strong", "", {}, context.text.rotateTitle),
    el("p", "", {}, context.text.rotate),
  );
  const stage = el("div", "lx-stage");
  const root = el("div", "lx-ui", {}, hud.el, stage, notices, toasts, rotate);
  let current: ScreenName | null = null;
  let screen: Screen<never> | null = null;
  let touch = new AbortController();
  const pop = (box: HTMLElement, text: string, ms: number, gone?: () => boolean): void => {
    [...box.children].find((c) => c.textContent === text)?.remove();
    const line = el("p", "", {}, text);
    for (box.append(line); box.childElementCount > MAX_TOASTS; ) box.firstElementChild!.remove();
    setTimeout(() => line.remove(), ms);
    if (gone) {
      const timer = setInterval(() => {
        if (gone()) line.remove();
        if (!line.isConnected) clearInterval(timer);
      }, 100);
    }
  };
  return {
    mount(parent) {
      this.unmount();
      touch = new AbortController();
      const win = parent.ownerDocument.defaultView!;
      watchTouch(win, (on) => root.classList.toggle("is-touch", on), touch.signal);
      parent.append(root);
    },
    unmount() {
      touch.abort();
      account?.unmount();
      account = null;
      screen?.close?.();
      context.figures.free();
      root.remove();
    },
    show(name, state) {
      const changed = name !== current;
      current = name;
      if (changed && (name === "login" || name === "charSelect")) {
        hud.reset();
        hud.chat.clear();
      }
      hud.el.hidden = name !== "play";
      root.classList.toggle("is-playing", name === "play");
      if (changed) screen?.close?.();
      if (name !== "charSelect" && name !== "charCreate") context.figures.free();
      if (name === "play") {
        stage.replaceChildren();
        screen = null;
        return;
      }
      if (changed && name === "charCreate") screens.charCreate = characterCreateScreen(context);
      screen = screens[name as Exclude<ScreenName, "play">] as Screen<never>;
      if (changed) stage.replaceChildren(screen.el);
      if (changed && name === "login") screen.el.querySelector<HTMLInputElement>("[type=password]")!.value = "";
      (screen as Screen<unknown>).update(state);
    },
    hud: (state) => hud.update(state),
    chatLine(kind, from, text) {
      hud.chat.add(kind, from, text);
      if (kind === "notice") pop(notices, text, NOTICE_MS);
    },
    toast: (text, gone) => pop(toasts, text, TOAST_MS, gone),
    loadingProgress: (fraction, label) => loading.progress(fraction, label),
    on(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    openChat() {
      if (current === "play" && !hud.menuOpen) hud.chat.open();
    },
    openMenu() {
      if (current === "play" && !hud.dead) hud.openMenu();
    },
    cancel() {
      if (account?.cancel()) return true;
      if (hud.chat.isOpen) hud.chat.close();
      else if (hud.menuOpen) hud.back();
      else return false;
      return true;
    },
  };
}
