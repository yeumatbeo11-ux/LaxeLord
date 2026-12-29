import { number } from "../i18n/i18n.js";
import { el, setText, setVar } from "../ui/dom.js";
import { nameTagsVersion } from "../ui/name-tags.js";

export interface PartsIcon {
  url: string;
  x: number;
  y: number;
  size: number;
}

export interface PartsGame {
  items: { describe(itemId: number): { icon?: PartsIcon | null; name?: string } | null | undefined };
  model: { text: { unknownItem: string } };
}

export const visibleDeath = (): Element | null => document.querySelector(".lx-hud > .is-death:not([hidden])");

export const smallButton = (label: string, onclick: () => void, extra = ""): HTMLButtonElement =>
  el("button", `lx-btn sx-small ${extra}`.trim(), { type: "button", onclick }, label);

const emblemIndex = (classId: number): number => (classId > 0 ? ((classId - 1) % 8) + 1 : 0);

export function classEmblem(classId: number): HTMLSpanElement {
  const span = el("span", "sx-emblem", { attrs: { "aria-hidden": "true" } });
  setEmblem(span, classId);
  return span;
}

export function setEmblem(node: HTMLElement, classId: number): void {
  const index = emblemIndex(classId);
  node.classList.toggle("is-unknown", index === 0);
  setVar(node, "--class", String(Math.max(0, index - 1)));
}

export const formatCount = (n: number): string => number(n);

export class ListDrawer {
  el: HTMLElement;
  #key: string | undefined;

  constructor(node: HTMLElement) {
    this.el = node;
  }

  draw(key: unknown, make: () => (Node | null)[]): void {
    const next = `${nameTagsVersion()} ${JSON.stringify(key)}`;
    if (next === this.#key) return;
    this.#key = next;
    const scroll = this.el.scrollTop;
    this.el.replaceChildren(...make().filter((node): node is Node => node !== null));
    this.el.scrollTop = scroll;
  }
}

export function nameForm(
  placeholder: string,
  label: string,
  maxLength: number,
  submit: (value: string) => boolean,
): HTMLFormElement {
  const input = el("input", "lx-input", {
    type: "text",
    placeholder,
    maxLength,
    autocomplete: "off",
    spellcheck: false,
    enterKeyHint: "done",
    attrs: { "aria-label": placeholder },
  });
  const form = el("form", "sx-form", {}, input, el("button", "lx-btn sx-small", { type: "submit" }, label));
  form.onsubmit = (e) => {
    e.preventDefault();
    if (submit(input.value)) {
      input.value = "";
      input.blur();
    }
  };
  return form;
}

export function itemIcon(game: PartsGame, itemId: number, count: number): HTMLElement[] {
  const icon = game.items.describe(itemId)?.icon;
  const span = el("span", "sx-item-icon");
  if (icon) {
    Object.assign(span.style, {
      backgroundImage: `url("${icon.url}")`,
      backgroundPosition: `${-icon.x}px ${-icon.y}px`,
      width: `${icon.size}px`,
      height: `${icon.size}px`,
    });
    setVar(span, "--size", String(icon.size));
  } else {
    span.className = "sx-item-letter";
    setText(span, itemName(game, itemId).slice(0, 2));
  }
  return [span, ...(count > 1 ? [el("b", "sx-count", {}, String(count))] : [])];
}

export function itemName(game: PartsGame, itemId: number, plus = 0): string {
  const name = game.items.describe(itemId)?.name ?? game.model.text.unknownItem.replace("{0}", String(itemId));
  return plus > 0 ? `${name} +${plus}` : name;
}
