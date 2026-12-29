import type { QuickSlot } from "@laxelore/protocol/wire.js";
import { button, el, setText } from "../../ui/dom.js";
import { quickBarLayout } from "../../ui/quick-bar-layout.js";
import { attackIcon } from "../social/card/item-card.js";
import { setIcon } from "../social/card/item-cell.js";
import { itemText } from "../social/card/texts.js";
import { barChoice } from "./quick-bars.js";
import type { ItemStore } from "./store.js";

export interface AttackSlot {
  on?: boolean;
  slot: number;
  put(slot: number): void;
  takeOff(): void;
  giveWay(slot?: number): void;
}

export class ItemDialogs {
  el = el("div", "lx-shade it-shade", { hidden: true });

  constructor() {
    this.el.addEventListener("click", (event) => {
      if (event.target === this.el) this.close();
    });
  }

  get open(): boolean {
    return !this.el.hidden;
  }

  close(): void {
    this.el.hidden = true;
    this.el.replaceChildren();
  }

  #show(title: string, ...body: Node[]): void {
    this.el.replaceChildren(
      el(
        "div",
        "lx-panel lx-dialog it-dialog",
        { attrs: { role: "dialog", "aria-modal": "true", "aria-label": title } },
        el("div", "lx-plate", {}, title),
        ...body,
      ),
    );
    this.el.hidden = false;
  }

  ask(title: string, body: string | Node[], label: string, yes: () => void): void {
    const ok = button(label, "is-main", () => {
      this.close();
      yes();
    });
    this.#show(
      title,
      ...(typeof body == "string" ? [el("p", "", {}, body)] : body),
      el("div", "lx-row", {}, ok, button(itemText("cancel"), "", () => this.close())),
    );
    ok.focus({ preventScroll: true });
  }

  amount(title: string, max: number, label: string, done: (n: number) => void, start = 1, note?: (n: number) => string): void {
    const input = el("input", "lx-input it-number", {
      type: "text",
      inputMode: "numeric",
      value: String(start),
      attrs: { "aria-label": itemText("amount"), autocomplete: "off" },
    });
    const hint = el("p", "it-note");
    const value = (): number => Math.min(max, Math.max(0, Math.floor(Number(input.value.replaceAll(/\D/g, "")) || 0)));
    const set = (n: number): void => {
      input.value = String(Math.min(max, Math.max(1, n)));
      check();
    };
    const step = (className: string, label: string, by: number): HTMLButtonElement =>
      el("button", `lx-step ${className}`, { type: "button", onclick: () => set(value() + by), attrs: { "aria-label": label } });
    const ok = button(label, "is-main", () => {
      const n = value();
      this.close();
      if (n > 0) done(n);
    });
    const check = (): void => {
      ok.disabled = value() < 1;
      setText(hint, note?.(value()) ?? itemText("atMost", { n: max }));
    };
    input.addEventListener("input", check);
    input.addEventListener("blur", () => {
      input.value &&= String(value());
    });
    input.addEventListener("keydown", (event) => {
      if (event.key === "Enter" && !ok.disabled) ok.click();
      if (event.key === "Escape") {
        event.stopPropagation();
        this.close();
      }
    });
    this.#show(
      title,
      el(
        "div",
        "it-amount",
        {},
        step("is-minus", itemText("less"), -1),
        input,
        step("is-plus", itemText("more"), 1),
        button(itemText("all"), "it-small", () => set(max)),
      ),
      hint,
      el("div", "lx-row", {}, ok, button(itemText("cancel"), "", () => this.close())),
    );
    check();
    if (!matchMedia("(pointer: coarse)").matches) {
      input.focus({ preventScroll: true });
      input.select();
    }
  }

  quick(
    store: ItemStore,
    what: QuickSlot | "attack",
    name: string,
    attack: AttackSlot | null = null,
    page = quickBarLayout.page,
  ): void {
    const first = page * 10;
    const onPage = (i: number): boolean => i >= first && i < first + 10;
    const attackAt = attack?.slot ?? null;
    const same = (entry: QuickSlot, i: number): boolean =>
      what === "attack"
        ? i === attackAt
        : entry.type === what.type &&
          (entry.type === "skill" ? Math.floor(entry.id / 10) === Math.floor(what.id / 10) : entry.id === what.id);
    const now = store.quick.findIndex((entry, i) => onPage(i) && same(entry, i));
    const put = (slot: number): void => {
      quickBarLayout.show(page);
      if (what === "attack") attack?.put(slot);
      else if ((now >= 0 ? store.swapQuick(now, slot) : store.setQuick(slot, what)) && slot === attackAt)
        attack?.giveWay(now >= 0 ? now : void 0);
    };
    const takeOff = (): void => {
      if (what === "attack") attack?.takeOff();
      else store.setQuick(now, { type: "empty", id: 0 });
    };
    const places = store.quick.slice(first, first + 10).map((entry, n) => {
      const slot = first + n;
      const icon = slot === attackAt ? attackIcon() : el("span", "it-icon");
      const info = entry.type === "item" ? store.tables.item(entry.id) : void 0;
      const skill = entry.type === "skill" ? store.tables.skill(entry.id) : void 0;
      const label = slot === attackAt ? itemText("defaultAttack") : (info?.name ?? skill?.name);
      if (slot !== attackAt)
        setIcon(icon, info ? store.tables.icon(store.iconOf(info)) : skill ? store.tables.icon(skill.icon) : null, label);
      const cell = el(
        "button",
        `it-cell ${slot === now ? "is-chosen" : ""}`.trim(),
        {
          type: "button",
          onclick: () => {
            this.close();
            put(slot);
          },
        },
        icon,
        el("kbd", "", {}, String((slot + 1) % 10)),
      );
      cell.setAttribute(
        "aria-label",
        label ? itemText("place", { n: n + 1, name: label }) : itemText("placeFree", { n: n + 1 }),
      );
      return cell;
    });
    this.#show(
      itemText("quickBar"),
      el("p", "", {}, itemText(now >= 0 ? "whereMove" : "whereGo", { name })),
      barChoice(page, (other) => {
        this.quick(store, what, name, attack, other);
        this.el.querySelector<HTMLElement>(".qb-choice .is-chosen")?.focus({ preventScroll: true });
      }),
      el("div", "it-places", {}, ...places),
      el(
        "div",
        "lx-row",
        {},
        ...(now >= 0
          ? [
              button(itemText("takeOffBar"), "", () => {
                this.close();
                takeOff();
              }),
            ]
          : []),
        button(itemText("cancel"), "", () => this.close()),
      ),
    );
  }
}
