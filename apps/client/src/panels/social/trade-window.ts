import { button, closeButton, el, setText } from "../../ui/dom.js";
import { formatArgs } from "../../i18n/i18n.js";
import { renderName } from "../../ui/name-tags.js";
import { formatCount, itemIcon, itemName, ListDrawer, smallButton } from "../../hud/parts.js";
import type { TradeItem } from "./decode.js";
import type { LinkedItem } from "./item-links.js";
import type { SocialContext } from "./social-context.js";
import type { TradeSide, TradeState } from "./trade-state.js";

export const toLinkedItem = ({
  itemId,
  count,
  durability,
  intensify,
  quality,
  options = [],
  text = "",
}: TradeItem): LinkedItem => ({ id: itemId, count, durability, intensify, quality, options, text, kind: false });

interface Placed {
  place: string;
  item: LinkedItem;
}

export class TradeWindow {
  ctx: SocialContext;
  el: HTMLElement;
  #title = el("h1", "lx-plate");
  #bag = new ListDrawer(el("div", "sx-grid sx-bag"));
  #mine = new ListDrawer(el("div", "sx-side is-mine"));
  #theirs = new ListDrawer(el("div", "sx-side is-theirs"));
  #money: HTMLInputElement;
  #moneyForm: HTMLFormElement;
  #hint = el("p", "sx-hint", { attrs: { role: "status" } });
  #buttons = new ListDrawer(el("div", "sx-trade-buttons"));
  #ask = el("form", "sx-amount", { hidden: true });
  #trade: TradeState | null = null;
  #pointed = "";
  #placed = new WeakMap<HTMLElement, Placed>();

  constructor(ctx: SocialContext) {
    this.ctx = ctx;
    const { model } = ctx;
    const { text } = model;
    this.#money = el("input", "lx-input", {
      type: "text",
      inputMode: "numeric",
      maxLength: 10,
      autocomplete: "off",
      enterKeyHint: "done",
      attrs: { "aria-label": text.money },
    });
    this.#money.oninput = () => {
      this.#money.value = this.#money.value.replace(/\D/g, "");
    };
    const offer = (): void => {
      const { trade } = model;
      if (trade && !model.offerMoney(Number(this.#money.value || 0))) this.#money.value = String(trade.mine.money);
    };
    this.#money.onchange = offer;
    this.#moneyForm = el("form", "sx-money", {}, el("span", "sx-coin", { attrs: { "aria-hidden": "true" } }), this.#money);
    this.#moneyForm.onsubmit = (event) => {
      event.preventDefault();
      this.#money.blur();
    };
    this.el = el(
      "section",
      "lx-panel sx-window sx-trade",
      { hidden: true, attrs: { role: "dialog", "aria-label": text.trade } },
      this.#title,
      closeButton("sx-close is-corner", text.cancel, () => model.cancelTrade()),
      el(
        "div",
        "sx-trade-columns",
        {},
        el("div", "sx-bag-side", {}, el("h2", "sx-title", {}, text.yourBag), this.#bag.el),
        el("div", "sx-side-box", {}, this.#mine.el, this.#moneyForm),
        this.#theirs.el,
      ),
      this.#hint,
      this.#buttons.el,
      this.#ask,
    );
    this.#ask.onsubmit = (event) => event.preventDefault();
    this.#ask.onkeydown = (event) => {
      if (event.key === "Escape") {
        event.preventDefault();
        this.closeAsk();
      }
    };
  }

  get isOpen(): boolean {
    return !this.el.hidden;
  }

  get asks(): boolean {
    return !this.#ask.hidden;
  }

  closeAsk(): void {
    this.#ask.hidden = true;
  }

  offer(bagSlot: number): boolean {
    const { model, items } = this.ctx;
    const owned = items.bag().find((each) => each.slot === bagSlot);
    if (!owned || !model.trade || model.trade.mine.locked || model.trade.offered(bagSlot)) return false;
    if (owned.count === 1) return model.offerItem(bagSlot, 1, 1);
    const { text } = model;
    const amount = el("input", "lx-input", {
      type: "text",
      inputMode: "numeric",
      value: String(owned.count),
      maxLength: 5,
      autocomplete: "off",
      enterKeyHint: "done",
      attrs: { "aria-label": text.howMany },
    });
    amount.oninput = () => {
      amount.value = amount.value.replace(/\D/g, "");
    };
    const send = (): void => {
      if (model.offerItem(bagSlot, Math.min(Number(amount.value), owned.count), owned.count)) this.closeAsk();
    };
    this.#ask.replaceChildren(
      el("p", "", {}, `${itemName(this.ctx, owned.itemId, owned.intensify)}. ${text.howMany}`),
      el(
        "div",
        "sx-form",
        {},
        amount,
        smallButton(`${text.all} (${owned.count})`, () => {
          amount.value = String(owned.count);
        }),
      ),
      el(
        "div",
        "lx-row",
        {},
        el("button", "lx-btn is-main", { type: "submit" }, text.offer),
        button(text.cancel, "", () => this.closeAsk()),
      ),
    );
    this.#ask.onsubmit = (event) => {
      event.preventDefault();
      send();
    };
    this.#ask.hidden = false;
    amount.focus();
    amount.select();
    return true;
  }

  draw(): void {
    const { model, items } = this.ctx;
    const { trade, text } = model;
    if (trade !== this.#trade) {
      this.#trade = trade;
      this.#pointed = "";
      this.closeAsk();
      this.#money.value = "0";
    }
    this.el.hidden = trade === null;
    if (!trade) {
      items.redrawn?.((node) => (this.#placed.has(node) ? null : node));
      return;
    }
    const { mine, theirs } = trade;
    const bag = items.bag();
    if (mine.locked) this.closeAsk();
    renderName(this.#title, formatArgs(text.tradeWith, trade.partnerName), trade.partnerName);
    this.#bag.draw([bag.map((each) => [each, trade.offered(each.slot)]), mine.locked], () =>
      bag.length === 0
        ? [el("p", "sx-empty", {}, text.emptyBag)]
        : bag.map((each) => {
            const name = itemName(this.ctx, each.itemId, each.intensify);
            const slot = this.#slot(name, each.count, () => this.offer(each.slot), ...itemIcon(this.ctx, each.itemId, each.count));
            if (each.item) this.#place(slot, `bag ${each.slot}`, each.item);
            slot.classList.toggle("is-offered", trade.offered(each.slot));
            slot.disabled = mine.locked || trade.offered(each.slot);
            return slot;
          }),
    );
    this.#mine.draw(this.#sideKey(mine), () => this.#side(mine, text.yourOffer, (slot) => model.takeBack(slot)));
    this.#theirs.draw([trade.partnerName, this.#sideKey(theirs)], () => [
      ...this.#side(theirs, formatArgs(text.theirOffer, trade.partnerName)),
      el(
        "div",
        "sx-money is-shown",
        {},
        el("span", "sx-coin", { attrs: { "aria-hidden": "true" } }),
        el("output", "", { ariaLabel: text.money }, formatCount(theirs.money)),
      ),
    ]);
    items.redrawn?.((node) => this.#refind(node));
    this.#money.disabled = mine.locked;
    this.#money.title = formatArgs(text.youHave, formatCount(model.money));
    if (document.activeElement !== this.#money) this.#money.value = String(mine.money);
    const { step } = trade;
    const partner = trade.partnerName;
    const hint = trade.changedAfterLock
      ? text.offerChanged
      : step === "waitLock"
        ? formatArgs(text.waitLock, partner)
        : step === "confirm"
          ? text.bothLocked
          : step === "waitAccept"
            ? formatArgs(text.waitAccept, partner)
            : this.#pointed || (theirs.locked ? formatArgs(text.theyLocked, partner) : text.offerHint);
    setText(this.#hint, hint);
    this.#hint.classList.toggle("is-warning", trade.changedAfterLock);
    this.#buttons.draw(step, () => [
      step === "offer"
        ? button(text.lock, "is-main", () => {
            this.#money.blur();
            model.lockTrade(true);
          })
        : button(text.unlock, "", () => model.lockTrade(false)),
      step === "offer"
        ? null
        : Object.assign(button(text.confirmTrade, "is-main", () => model.confirmTrade()), { disabled: step !== "confirm" }),
      button(text.cancel, "is-danger", () => model.cancelTrade()),
    ]);
  }

  #sideKey(side: TradeSide): unknown[] {
    return [side.goods, side.money, side.locked, side.accepted];
  }

  #side(side: TradeSide, title: string, takeBack?: (slot: number) => void): HTMLElement[] {
    return [
      el("h2", `sx-lock-bar${side.locked ? " is-locked" : ""}${side.accepted ? " is-accepted" : ""}`, {}, title),
      el(
        "div",
        "sx-grid",
        {},
        ...side.goods.map((good, index) => {
          if (!good) return el("span", "sx-slot is-empty");
          const name = itemName(this.ctx, good.item.itemId, good.item.intensify);
          const slot = this.#slot(
            name,
            good.item.count,
            (event) =>
              this.#show(
                event.currentTarget as HTMLElement,
                name,
                event,
                !side.locked && takeBack ? () => takeBack(index) : undefined,
              ),
            ...itemIcon(this.ctx, good.item.itemId, good.item.count),
          );
          this.#place(slot, `${takeBack ? "mine" : "theirs"} ${index}`, toLinkedItem(good.item));
          if (takeBack && !side.locked) slot.setAttribute("aria-label", formatArgs(this.ctx.model.text.takeBack, name));
          return slot;
        }),
      ),
    ];
  }

  #place(node: HTMLElement, place: string, item: LinkedItem): void {
    const { items } = this.ctx;
    this.#placed.set(node, { place, item });
    if (items.hover) {
      node.dataset.place = place;
      node.removeAttribute("title");
      node.addEventListener("pointerenter", (event) => {
        if (event.pointerType === "mouse") items.hover!(item, node);
      });
      node.addEventListener("pointerleave", (event) => {
        if (event.pointerType === "mouse") items.hover!(null);
      });
    }
  }

  #show(node: HTMLElement, name: string, event: MouseEvent, takeBack?: () => void): void {
    const { items, model } = this.ctx;
    const placed = this.#placed.get(node);
    if (!placed || !items.show || (takeBack && !this.el.closest(".is-touch"))) takeBack?.();
    else {
      items.show(
        placed.item,
        node,
        event.detail === 0,
        takeBack && {
          label: formatArgs(model.text.takeBack, name),
          run: () => {
            takeBack();
            this.ctx.redraw();
          },
        },
      );
    }
  }

  #refind(node: HTMLElement): HTMLElement | null {
    const placed = this.#placed.get(node);
    if (!placed || node.isConnected) return node;
    const found = this.el.querySelector<HTMLElement>(`[data-place="${placed.place}"]`);
    const again = found && this.#placed.get(found);
    return again && JSON.stringify(again.item) === JSON.stringify(placed.item) ? found : null;
  }

  #slot(name: string, count: number, onclick: (event: MouseEvent) => void, ...icon: Node[]): HTMLButtonElement {
    const label = count > 1 ? `${name} x${count}` : name;
    const slot = el(
      "button",
      "sx-slot",
      {
        type: "button",
        title: label,
        onclick: (event: MouseEvent) => {
          this.#pointed = label;
          onclick(event);
          this.ctx.redraw();
        },
        attrs: { "aria-label": label },
      },
      ...icon,
    );
    slot.onpointerenter = (event) => {
      if (event.pointerType === "mouse") {
        this.#pointed = label;
        this.ctx.redraw();
      }
    };
    slot.onpointerleave = (event) => {
      if (event.pointerType === "mouse") {
        this.#pointed = "";
        this.ctx.redraw();
      }
    };
    return slot;
  }
}
