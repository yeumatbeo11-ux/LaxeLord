import { currentLanguage, namespace } from "../i18n/i18n.js";
import { button, el } from "../ui/dom.js";
import { GRAPHICS_TEXTS } from "../i18n/texts/graphics.js";
import { settingsGroup } from "../ui/settings-widgets.js";
import { settingsText } from "../i18n/texts/settings.js";
import { HOST_TEXTS, hostText } from "../i18n/texts/host.js";
import { quickBarSettings } from "../panels/items/quick-bars.js";
import { quickBarText } from "../input/key-labels.js";
import { WorldWindow } from "../hud/world/window.js";
import { createKeysPanel, keyTexts, looseActions, thumbIcon, walkLabel } from "./keys.js";
import { restLabel } from "./rest.js";

const tSettings = settingsText;
const tGraphics = namespace("graphics", GRAPHICS_TEXTS as unknown as Record<string, string>);
const tHost = namespace("host", HOST_TEXTS as unknown as Record<string, string>);
type PageName = "graphics" | "sound" | "controls" | "interface" | "social";
const PAGES: [PageName, () => string][] = [
  ["graphics", () => tGraphics("graphics")],
  ["sound", () => tSettings("sound")],
  ["controls", () => tHost("controls")],
  ["interface", () => tSettings("interface")],
  ["social", () => tSettings("social")],
];
const PAGE_KEY = "laxe.settings";
const storage = (): Storage | null => {
  try {
    return localStorage;
  } catch {
    return null;
  }
};

export type SettingsPages = Partial<Record<PageName, Node[]>>;

export class SettingsWindow {
  store: Storage | null;
  button = button(tSettings("title"), "st-open", () => this.open());
  #window = new WorldWindow("st", tSettings("title"), () => this.close());
  #pages = new Map<PageName, { tab: HTMLButtonElement; page: HTMLDivElement }>();
  #chosen: PageName = "graphics";
  #menu: HTMLElement | null = null;
  #label = "";
  constructor(pages: SettingsPages, store: Storage | null = storage()) {
    this.store = store;
    try {
      const saved = store?.getItem(PAGE_KEY);
      this.#chosen = PAGES.find(([name]) => name === saved)?.[0] ?? "graphics";
    } catch {}
    const watch = new MutationObserver(() => this.#draw());
    for (const [name, title] of PAGES) {
      const page = el(
        "div",
        "st-page st-rows",
        { id: `st-page-${name}`, attrs: { role: "tabpanel", "aria-labelledby": `st-tab-${name}` } },
        ...(pages[name] ?? []),
      );
      const tab = el(
        "button",
        "",
        { type: "button", id: `st-tab-${name}`, onclick: () => this.#choose(name), attrs: { role: "tab", "aria-controls": page.id } },
        title(),
      );
      this.#pages.set(name, { tab, page });
      watch.observe(page, { subtree: true, childList: true, attributes: true, attributeFilter: ["hidden"] });
    }
    const all = [...this.#pages.values()];
    const tabs = el(
      "div",
      "lw-tabs",
      { attrs: { role: "tablist", "aria-label": tSettings("title") } },
      ...all.map((p) => p.tab),
    );
    tabs.addEventListener("keydown", (e) => this.#key(e));
    this.#window.body.append(tabs, ...all.map((p) => p.page));
    this.el.addEventListener("keydown", (e) => {
      if (/^(Arrow|Page|Home|End)/.test(e.key)) e.stopPropagation();
    });
    this.#draw();
  }
  get el(): HTMLElement {
    return this.#window.el;
  }
  mount(menu: HTMLElement): void {
    this.#menu = menu;
    const shade = menu.parentElement!;
    this.#label = shade.getAttribute("aria-label") ?? "";
    shade.append(this.el);
    new MutationObserver(() => {
      if (shade.hidden) this.#show(false);
    }).observe(shade, { attributes: true, attributeFilter: ["hidden"] });
  }
  open(): void {
    this.#show(true);
    this.#draw();
    this.#pages.get(this.#current())!.tab.focus();
  }
  close(): void {
    this.#show(false);
    this.button.focus();
  }
  #show(on: boolean): void {
    this.el.hidden = !on;
    if (this.#menu) {
      this.#menu.hidden = on;
      this.#menu.parentElement!.setAttribute("aria-label", on ? tSettings("title") : this.#label);
    }
  }
  #choose(name: PageName): void {
    this.#chosen = name;
    try {
      this.store?.setItem(PAGE_KEY, name);
    } catch {}
    this.#draw();
  }
  #has(name: PageName): boolean {
    return [...this.#pages.get(name)!.page.children].some((child) => !(child as HTMLElement).hidden);
  }
  #current(): PageName {
    return this.#has(this.#chosen) ? this.#chosen : (PAGES.find(([name]) => this.#has(name))?.[0] ?? this.#chosen);
  }
  #draw(): void {
    const current = this.#current();
    for (const [name, { tab, page }] of this.#pages) {
      const chosen = name === current;
      const has = this.#has(name);
      if (tab.hidden === has) tab.hidden = !has;
      if (page.hidden === chosen) page.hidden = !chosen;
      tab.setAttribute("aria-selected", String(chosen));
      tab.tabIndex = chosen ? 0 : -1;
      if (chosen && this.#window.isOpen) tab.scrollIntoView?.({ block: "nearest", inline: "center" });
    }
  }
  #key(e: KeyboardEvent): void {
    const names = PAGES.map(([name]) => name).filter((name) => this.#has(name));
    const at = names.indexOf(this.#current());
    const dir = currentLanguage().dir === "rtl" ? -1 : 1;
    const to =
      e.key === "ArrowRight"
        ? at + dir
        : e.key === "ArrowLeft"
          ? at - dir
          : e.key === "Home"
            ? 0
            : e.key === "End"
              ? names.length - 1
              : null;
    if (to === null) return;
    e.preventDefault();
    const name = names.at(to % names.length)!;
    this.#choose(name);
    this.#pages.get(name)!.tab.focus();
  }
}

const tKeysPanel = namespace("keys", keyTexts);
const PANEL_ACTIONS = [
  "bag",
  "character",
  "skills",
  "craft",
  "stall",
  "log",
  "map",
  "clearMap",
  "party",
  "friends",
  "guild",
  "help",
  "picture",
  "bare",
  "emotes",
  "rest",
  "pace",
  "weapons",
  "mark",
  ...looseActions,
];
type Line = [string | Node | (string | Node)[], string];
const lines = (pairs: Line[]): HTMLDListElement =>
  el(
    "dl",
    "hs-lines is-wide",
    {},
    ...pairs.map(([keys, does]) =>
      el(
        "div",
        "",
        {},
        el("dt", "", {}, ...[keys].flat().map((k) => (typeof k == "string" ? el("b", "", {}, k) : k))),
        el("dd", "", {}, does),
      ),
    ),
  );
const mouseGroup = (): HTMLElement =>
  settingsGroup(
    "only-mouse",
    tKeysPanel("mouse"),
    lines([
      [hostText("click"), hostText("clickDoes")],
      [hostText("rightDrag"), hostText("turnCamera")],
      [hostText("bothButtons"), hostText("bothDoes")],
      [hostText("wheel"), hostText("zoom")],
      [hostText("esc"), hostText("escDoes")],
    ]),
    el("p", "hs-note is-wide", {}, `${tKeysPanel("turning")} ${tKeysPanel("always")}`),
  );
const touchMoving = (): Line[] => [
  [hostText("leftThumb"), hostText("leftThumbDoes")],
  [hostText("tap"), hostText("clickDoes")],
  [thumbIcon("jump"), hostText("jump")],
  [[thumbIcon("emotes"), walkLabel()], hostText("pace")],
];
const touchFighting = (): Line[] => [
  [thumbIcon("attack"), hostText("attack")],
  [thumbIcon("next"), hostText("nextTarget")],
  [thumbIcon("use"), hostText("handDoes")],
  [thumbIcon("bars"), quickBarText("numberButtonDoes")],
  [[thumbIcon("emotes"), restLabel()], hostText("rest")],
];
const touchChat = (): Line[] => [[thumbIcon("emotes"), hostText("emoteButtonDoes")]];

export function controlsPage(camera: Node[] = []): HTMLElement[] {
  const cameraGroup = settingsGroup(
    "",
    tKeysPanel("camera"),
    ...camera,
    el(
      "div",
      "only-touch is-wide",
      {},
      lines([
        [hostText("dragRight"), hostText("turnCamera")],
        [hostText("twoFingers"), hostText("zoom")],
      ]),
    ),
  );
  const touchGroup = (title: string, pairs: Line[]): HTMLElement => settingsGroup("only-touch", title, lines(pairs));
  return [
    el(
      "div",
      "hs-controls is-wide",
      {},
      createKeysPanel(
        PANEL_ACTIONS,
        undefined,
        [touchGroup(tKeysPanel("moving"), touchMoving()), cameraGroup],
        [touchGroup(tKeysPanel("fighting"), touchFighting()), touchGroup(hostText("chat"), touchChat())],
      ),
      quickBarSettings(),
      mouseGroup(),
    ),
  ];
}
