import { button, closeButton, el } from "../../ui/dom.js";
import { unscaledRect } from "../../ui/size.js";
import { watchTouch } from "../../ui/classes.js";
import { itemCard } from "./card/item-card.js";
import type { ItemView } from "./card/types.js";
import { itemLinkText } from "../items/item-link.js";
import type { LinkedItem } from "./item-links.js";

export const CARD_GAP = 6;

export class ItemLinkCard {
  store: ItemView;
  #text = el("div", "it-text");
  #actions = el("div", "it-actions");
  #close = closeButton("il-close", itemLinkText("close"), () => this.close());
  #card = el(
    "aside",
    "it-card lx-panel il-card",
    { hidden: true, tabIndex: -1, attrs: { role: "dialog", "aria-label": itemLinkText("card") } },
    this.#close,
    this.#text,
    this.#actions,
  );
  #tip = el("aside", "it-card it-tip lx-panel il-tip", { hidden: true, attrs: { role: "tooltip" } });
  el = el("div", "lx-ui it-root il-layer", {}, this.#card, this.#tip);
  #anchor: HTMLElement | null = null;
  #hovered: HTMLElement | null = null;
  #focusBack: HTMLElement | null = null;

  constructor(store: ItemView) {
    this.store = store;
  }

  mount(root: HTMLElement): void {
    const win = root.ownerDocument.defaultView!;
    root.append(this.el);
    watchTouch(
      win,
      (touch) => {
        this.el.classList.toggle("is-touch", touch);
      },
      new AbortController().signal,
    );
    win.addEventListener(
      "pointerdown",
      (event) => {
        if (event.target instanceof Node && !this.#card.contains(event.target) && !this.#anchor?.contains(event.target)) this.close();
      },
      { capture: true },
    );
    win.addEventListener("pointerover", (event) => {
      if (this.#hovered && !(event.target instanceof Node && this.#hovered.contains(event.target))) this.hover(null);
    });
    win.addEventListener(
      "keydown",
      (event) => {
        if (event.key === "Escape" && this.close()) {
          event.preventDefault();
          event.stopImmediatePropagation();
        }
      },
      { capture: true },
    );
    win.addEventListener("resize", () => {
      if (this.#anchor?.isConnected) this.#place(this.#anchor);
      else this.close();
    });
    this.#card.addEventListener("mousedown", (event) => {
      if (!this.#focusBack) event.preventDefault();
    });
  }

  toggle(item: LinkedItem, anchor: HTMLElement, focus: boolean, action?: { label: string; run(): void }): void {
    if (this.#anchor === anchor && this.close()) return;
    this.close();
    this.hover(null);
    this.#text.replaceChildren(...this.#lines(item), ...(item.kind ? [el("p", "is-quiet", {}, itemLinkText("justKind"))] : []));
    this.#actions.replaceChildren(
      ...(action
        ? [
            button(action.label, "it-small", () => {
              this.close();
              action.run();
            }),
          ]
        : []),
    );
    this.#anchor = anchor;
    this.#card.hidden = false;
    this.#place(anchor);
    this.#text.scrollTop = 0;
    if (focus) {
      this.#focusBack = anchor;
      this.#close.focus();
    }
  }

  hover(item: LinkedItem | null, anchor: HTMLElement | null = null): void {
    this.#hovered = item && anchor !== this.#anchor ? anchor : null;
    this.#tip.hidden = !this.#hovered;
    if (item && this.#hovered) {
      this.#tip.replaceChildren(el("div", "it-text", {}, ...this.#lines(item)));
      this.#place(this.#hovered, this.#tip);
    }
  }

  redrawn(find: (el: HTMLElement) => HTMLElement | null): void {
    if (this.#anchor) {
      const anchor = find(this.#anchor);
      if (anchor) {
        this.#anchor = anchor;
        this.#focusBack &&= anchor;
      } else this.close();
    }
    if (this.#hovered) {
      this.#hovered = find(this.#hovered);
      this.#tip.hidden = !this.#hovered;
    }
  }

  #lines(item: LinkedItem): HTMLElement[] {
    return itemCard(this.store, item, this.store.info(item));
  }

  close(): boolean {
    if (this.#card.hidden) return false;
    this.#card.hidden = true;
    const back = this.#focusBack;
    [this.#anchor, this.#focusBack] = [null, null];
    if (back?.isConnected) back.focus();
    return true;
  }

  #place(anchor: HTMLElement, card: HTMLElement = this.#card): void {
    const layer = unscaledRect(this.el);
    const link = unscaledRect(anchor);
    const chat = unscaledRect(anchor.closest(".lx-chat") ?? anchor);
    const { offsetWidth: width, offsetHeight: height } = card;
    const right = chat.right + CARD_GAP + width <= layer.right - CARD_GAP;
    const left = !right && chat.left - CARD_GAP - width >= layer.left + CARD_GAP;
    const beside = right || left;
    const x = right ? chat.right + CARD_GAP : left ? chat.left - CARD_GAP - width : link.left;
    const y = beside
      ? link.top - height / 2
      : link.top - CARD_GAP - height >= layer.top + CARD_GAP
        ? link.top - CARD_GAP - height
        : link.bottom + CARD_GAP;
    const clamp = (value: number, size: number, own: number): number => Math.max(CARD_GAP, Math.min(value, size - own - CARD_GAP));
    card.style.left = `${clamp(x - layer.left, layer.width, width)}px`;
    card.style.top = `${clamp(y - layer.top, layer.height, height)}px`;
  }
}
