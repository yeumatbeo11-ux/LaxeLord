import { closeButton, el } from "../../ui/dom.js";
import { itemText } from "../social/card/texts.js";

export const PAGE_SIZE = 20;

export interface ItemWindowControl {
  close(name: string): void;
  open(name: string): void;
  amount(title: string, max: number, label: string, done: (n: number) => void, start?: number, note?: (n: number) => string): void;
  ask(title: string, body: string | Node[], label: string, yes: () => void): void;
  link(itemId: number): HTMLButtonElement | null;
  sort(place: string): void;
}

export function createItemWindow(
  name: string,
  title: string,
  windows: Pick<ItemWindowControl, "close">,
  ...body: Node[]
): { el: HTMLElement; title: HTMLHeadingElement } {
  const heading = el("h2", "", { title }, title);
  const close = closeButton("it-close", itemText("close"), () => windows.close(name));
  return {
    el: el(
      "section",
      `it-window lx-panel is-${name}`,
      { attrs: { role: "dialog", "aria-label": title } },
      el("header", "it-head", {}, el("span", "it-emblem", { attrs: { "aria-hidden": "true" } }), heading, close),
      el("div", "it-body", {}, ...body),
    ),
    title: heading,
  };
}

export interface ItemTabs {
  el: HTMLDivElement;
  choose(i: number): void;
  add(label: string | Node): HTMLButtonElement;
  readonly index: number;
}

export function createTabs(labels: (string | Node)[], onChoose: (index: number) => void): ItemTabs {
  let index = 0;
  const tab = (label: string | Node, i: number): HTMLButtonElement =>
    el(
      "button",
      "it-tab",
      { type: "button", onclick: () => choose(i), attrs: { role: "tab", "aria-selected": String(i === 0) } },
      label,
    );
  const tabs = labels.map(tab);
  const list = el("div", "it-tabs", { attrs: { role: "tablist" } }, ...tabs);
  const choose = (i: number): void => {
    index = i;
    tabs.forEach((other, n) => other.setAttribute("aria-selected", String(n === i)));
    onChoose(i);
  };
  return {
    el: list,
    choose,
    add: (label) => {
      const added = tab(label, tabs.length);
      tabs.push(added);
      list.append(added);
      return added;
    },
    get index() {
      return index;
    },
  };
}

export const createTabButton = (label: string, onclick: () => void, className = ""): HTMLButtonElement =>
  el(
    "button",
    `it-tab ${className}`.trim(),
    { type: "button", onclick, attrs: { role: "tab", "aria-selected": "false" } },
    label,
  );
