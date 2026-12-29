import "../../styles/play/loot-panel.css";

import { className, watchTouch } from "../../ui/classes.js";
import { button, closeButton, el, isVisible, setText, setVar } from "../../ui/dom.js";
import { unscale, unscaledRect } from "../../ui/size.js";
import { dodgeOffset } from "../windows.js";
import { isEquipment, unmetNeeds } from "../../panels/social/card/item-rules.js";
import { itemText } from "../../panels/social/card/texts.js";
import { setIcon } from "../../panels/social/card/item-cell.js";
import { itemKindLabel } from "../../panels/social/card/item-card.js";
import { classEmblem } from "../parts.js";
import { lootEndLines, lootText, pickLabel } from "./words.js";
import type { LootPick, LotEnd, LotItem } from "./words.js";
import { LootLots, lotGroup, rollRows } from "./lots.js";
import type { Lot, LotEntry, LotName, RollRow } from "./lots.js";

type ItemInfo = Parameters<typeof isEquipment>[0];
type CharStats = Parameters<typeof unmetNeeds>[1];
type IconRef = Parameters<typeof setIcon>[1];

export interface LinkedItem {
  id: number;
  count: number;
  durability: number;
  intensify: number;
  quality: number;
  options: never[];
  text: string;
  kind: false;
}

export interface LootHost {
  me(): number;
  line(text: string, links: { at: number; length: number; item: LinkedItem }[]): void;
  monster(id: number): string;
  waits?(): boolean;
  sound(id: number): void;
  toast(text: string): void;
  store: {
    nameOf(item: LinkedItem): string;
    iconOf(info: ItemInfo): unknown;
    stats: CharStats | null | undefined;
    tables: {
      item(id: number): (ItemInfo & { durability?: number; grade?: number; needs: { level: number } }) | undefined;
      icon(ref: unknown): IconRef;
    };
  };
  card: {
    toggle(item: LinkedItem, anchor: HTMLElement, keyboard: boolean): void;
    close(): void;
  };
}

export type LootMessage =
  | { t: "hello"; lots: Lot[] }
  | { t: "lot"; lot: Lot }
  | { t: "lotEnd"; end: LotEnd }
  | { t: string };

export type LootSend = { op: "lot"; id: number; pick: LootPick } | { op: "lot"; id: number; to: number };

interface Card {
  el: HTMLElement;
  key: string;
  left: HTMLElement;
  bar: HTMLElement;
  from: number;
  dice: HTMLElement[];
}

const LOOT_SOUND = 17011;
const EDGE = 10;
const PHONE_HEIGHT = 500;
const PLACE_EVERY_MS = 250;
const DICE_EVERY_MS = 70;
const WAIT_MS = 8500;
const PHONE_ROOM = 190;
const PHONE_ROOM_BUSY = 100;
const STRUCK_MS = 6e3;
const MANY_ROLLS = 5;
const PICK_ABOUT = { need: "needAbout", greed: "greedAbout", pass: "passAbout" } as const;

const isNode = <T,>(node: T): node is Extract<T, Node> => node instanceof Node;

function drawDigits(node: HTMLElement, value: number): void {
  const text = String(value);
  if (node.dataset.n === text) return;
  node.dataset.n = text;
  node.replaceChildren(
    ...[...text].map((digit) => {
      const i = el("i", "cl-digit");
      i.style.setProperty("--x", String(Number(digit) % 5));
      i.style.setProperty("--y", String(Math.floor(Number(digit) / 5)));
      return i;
    }),
  );
}

export class Panel {
  host: LootHost;
  send: (msg: LootSend) => void;
  lots = new LootLots();
  stack = el("div", "cl-stack");
  spoken = el("p", "cl-spoken", { attrs: { role: "status" } });
  el = el("div", "lx-ui it-root cl", { hidden: true }, this.stack, this.spoken);
  cards = new Map<number, Card>();
  open = 0;
  chosen = 0;
  looked = 0;
  framed = 0;
  rolled = 0;
  held = 0;
  asks = false;
  fitted = "";
  tip: HTMLElement | null = null;
  hp = 0;
  struck = -6e3;
  waits = false;
  less = matchMedia("(prefers-reduced-motion: reduce)");

  constructor(parent: HTMLElement, host: LootHost, send: (msg: LootSend) => void) {
    this.host = host;
    this.send = send;
    parent.append(this.el);
    watchTouch(
      parent.ownerDocument.defaultView!,
      (touch) => {
        this.el.classList.toggle("is-touch", touch);
        this.looked = 0;
      },
      new AbortController().signal,
    );
    this.el.addEventListener("mousedown", (e) => {
      e.preventDefault();
    });
    this.el.addEventListener("keydown", (e) => {
      if (e.key === "Tab") e.stopPropagation();
    });
  }

  get phone(): boolean {
    return this.el.clientHeight < PHONE_HEIGHT;
  }

  show(on: boolean): void {
    this.el.hidden = !on;
    if (!on) this.untip();
  }

  clear(): void {
    this.lots.clear();
    this.draw(performance.now());
  }

  receive(msg: LootMessage, now: number): void {
    switch (msg.t) {
      case "hello":
        this.lots.only((msg as { lots: Lot[] }).lots, now);
        break;
      case "lot": {
        const { lot } = msg as { lot: Lot };
        const known = this.lots.get(lot.id) !== undefined;
        this.lots.open(lot, now);
        this.cards.get(lot.id)?.el.remove();
        this.cards.delete(lot.id);
        if (known || !this.lots.get(lot.id)) break;
        this.asks = true;
        setText(
          this.spoken,
          `${this.from(lot)}. ${this.name(lot.item)}. ${lootText(lot.mode === "dice" || lot.names.length ? "title" : "leaderBusy")}`,
        );
        break;
      }
      case "lotEnd": {
        const { end } = msg as { end: LotEnd };
        const lines = lootEndLines(end, this.host.me(), this.name(end.item));
        for (const line of lines) {
          this.host.line(line.text, line.at < 0 ? [] : [{ at: line.at, length: line.length, item: this.linked(end.item) }]);
        }
        if (this.lots.get(end.id)) setText(this.spoken, lines.at(-1)!.text);
        this.lots.close(end, now);
        break;
      }
      default:
        return;
    }
    this.draw(now);
  }

  frame(now: number, hp: number): void {
    const dt = now - this.framed;
    this.framed = now;
    if (hp < this.hp) this.struck = now;
    this.hp = hp;
    if (
      this.lots.tidy(
        now,
        (id) => !this.el.classList.contains("is-touch") && this.cards.get(id)?.el.matches(":hover") === true,
      )
    )
      this.draw(now);
    if (!this.cards.size) return;
    if (this.host.waits?.()) this.held ||= now;
    else this.held = 0;
    const wasWaiting = this.el.classList.contains("is-waiting");
    const waiting = this.held > 0 && now < this.held + WAIT_MS && this.phone && !this.lots.hurry(now);
    if (this.el.classList.toggle("is-waiting", waiting) !== wasWaiting) this.looked = 0;
    if (this.asks && !waiting) {
      this.asks = false;
      this.host.sound(LOOT_SOUND);
    }
    const roll = now > this.rolled + DICE_EVERY_MS;
    if (roll) this.rolled = now;
    let redraw = false;
    for (const entry of this.lots.all) {
      const card = this.cards.get(entry.lot.id);
      if (!card) continue;
      if (entry.end && card.el.hidden && this.reads(this.el.parentElement!)) entry.endedAt += dt;
      if (!entry.end) {
        const left = Math.max(0, entry.endsAt - now);
        setText(card.left, itemText("seconds", { n: Math.ceil(left / 1e3) }));
        setVar(card.bar, "--f", (left / card.from).toFixed(3));
      } else if (card.dice.length && now < entry.endedAt + 1e3) {
        if (roll) for (const die of card.dice) drawDigits(die, 1 + Math.floor(Math.random() * 100));
      } else if (card.dice.length) redraw = true;
    }
    if (redraw || (this.waits && !this.fights(this.el.parentElement!))) this.draw(now);
    if (now > this.looked + PLACE_EVERY_MS) {
      this.looked = now;
      this.place();
    }
  }

  name(item: LotItem): string {
    return this.host.store.nameOf(this.linked(item));
  }

  linked(item: LotItem): LinkedItem {
    return {
      id: item.id,
      count: item.count,
      durability: this.host.store.tables.item(item.id)?.durability ?? 0,
      intensify: 0,
      quality: item.quality,
      options: [],
      text: "",
      kind: false,
    };
  }

  from(lot: Lot): string {
    return this.host.monster(lot.monster);
  }

  draw(now: number): void {
    const { all } = this.lots;
    const live = all.filter((entry) => !entry.end);
    if (!live.some((entry) => entry.lot.id === this.open && entry.lot.names.length && !entry.to)) {
      const id = live.find((entry) => entry.lot.names.length && !entry.to)?.lot.id ?? 0;
      this.waits = id > 0 && this.phone && this.fights(this.el.parentElement!);
      this.open = this.waits ? 0 : id;
      this.chosen = 0;
    }
    for (const [id, card] of this.cards) {
      if (!all.some((entry) => entry.lot.id === id)) {
        if (this.tip && card.el.contains(this.tip)) this.untip();
        card.el.remove();
        this.cards.delete(id);
      }
    }
    let prev: HTMLElement | null = null;
    let group = "-";
    for (const entry of all) {
      const { lot } = entry;
      const rolling = entry.end?.by === "dice" && now < entry.endedAt + 1e3 && !this.less.matches;
      const titled = lotGroup(lot) !== group;
      const key = JSON.stringify([
        lot,
        entry.picked,
        entry.to,
        entry.end,
        rolling,
        lot.id === this.open && this.chosen,
        lot.id === this.open,
        titled,
        this.lots.max(lot),
      ]);
      let card = this.cards.get(lot.id);
      if (card?.key !== key) {
        const old = card?.el;
        const focused = old?.contains(document.activeElement) ? (document.activeElement as HTMLElement).dataset.f : undefined;
        if (old && this.tip && old.contains(this.tip)) this.untip();
        card = this.make(entry, key, titled, rolling, card?.from ?? Math.max(1e3, entry.endsAt - now));
        if (old) old.replaceWith(card.el);
        this.cards.set(lot.id, card);
        if (focused) card.el.querySelector<HTMLElement>(`[data-f="${focused}"]`)?.focus({ preventScroll: true });
      }
      if (prev ? prev.nextElementSibling !== card.el : this.stack.firstElementChild !== card.el) {
        if (prev) prev.after(card.el);
        else this.stack.prepend(card.el);
      }
      prev = card.el;
      group = lotGroup(lot);
    }
    this.fitted = "";
    this.place();
  }

  make(entry: LotEntry, key: string, titled: boolean, rolling: boolean, from: number): Card {
    const { lot, end } = entry;
    const { store, card } = this.host;
    const info = store.tables.item(lot.item.id);
    const name = this.name(lot.item);
    const linked = this.linked(lot.item);
    const icon = el("span", "it-icon");
    const cell = el(
      "button",
      "it-cell",
      { type: "button", attrs: { "aria-label": name, "aria-haspopup": "dialog", "data-f": "item" } },
      icon,
      lot.item.count > 1 && el("span", "it-count", {}, String(lot.item.count)),
    );
    cell.dataset.grade = String(info?.grade ?? 0);
    setIcon(icon, info ? store.tables.icon(store.iconOf(info)) : null, name);
    cell.onpointerenter = (e) => {
      if (e.pointerType === "mouse" && this.tip !== cell) {
        this.untip();
        this.tip = cell;
        card.toggle(linked, cell, false);
      }
    };
    cell.onpointerleave = (e) => {
      if (e.pointerType === "mouse") this.untip();
    };
    cell.onclick = (e) => {
      if (this.tip !== cell) card.toggle(linked, cell, e.detail === 0);
    };
    const title = el("strong", "", {}, name);
    const left = el("b", "cl-left", { attrs: { dir: "ltr" } });
    const bar = el("i");
    const dice: HTMLElement[] = [];
    title.dataset.grade = String(info?.grade ?? 0);
    const equipment = info && isEquipment(info);
    const kind = info
      ? [equipment ? itemKindLabel(info) : itemText("material"), info.needs.level > 1 && itemText("level", { level: info.needs.level })]
          .filter(Boolean)
          .join(" \xB7 ")
      : "";
    const unmet: unknown[] = info && store.stats ? unmetNeeds(info, store.stats) : [];
    const missing =
      equipment && lot.mode === "dice" && !lot.can.includes("need") ? lootText(unmet.includes("class") ? "notClass" : "tooHigh") : "";
    const max = this.lots.max(lot);
    const body = end
      ? this.ended(entry, end, rolling, dice)
      : lot.mode === "dice"
        ? this.throws(entry, missing)
        : lot.names.length
          ? this.names(entry)
          : [el("p", "", {}, lootText("leaderBusy"))];
    return {
      el: el(
        "section",
        `lx-panel cl-card${end ? " is-over" : lot.names.length ? " is-leader" : ""}${titled ? " is-titled" : ""}`,
        { attrs: { role: "group", "aria-label": `${this.from(lot)}: ${name}` } },
        titled && el("h2", "lx-plate", {}, (end && this.from(lot)) || lootText("title")),
        el(
          "div",
          "cl-head",
          {},
          cell,
          el(
            "div",
            "",
            {},
            title,
            el("small", "cl-kind", {}, kind),
            max > 1 &&
              el(
                "small",
                "cl-count",
                {},
                el("span", "", {}, lootText("piece", { n: entry.n, max })),
                el("span", "cl-short", { attrs: { dir: "ltr", "aria-hidden": "true" } }, `${entry.n}/${max}`),
              ),
            missing && !end && !entry.picked && el("small", "is-missing", {}, missing),
          ),
          !end && left,
        ),
        ...body,
        !end && el("div", "cr-bar cl-time", { attrs: { "aria-hidden": "true" } }, bar),
      ),
      key,
      left,
      bar,
      from,
      dice,
    };
  }

  throws(entry: LotEntry, missing: string): Node[] {
    if (entry.picked) {
      return [el("p", "", {}, lootText("choice", { pick: pickLabel(entry.picked) }), el("small", "", {}, lootText("wait")))];
    }
    const pickButton = (pick: LootPick): HTMLButtonElement => {
      const b = button(pickLabel(pick), pick === "need" ? "sx-small is-main" : "sx-small", () => {
        if (this.lots.pick(entry.lot.id, pick)) {
          this.send({ op: "lot", id: entry.lot.id, pick });
          this.draw(performance.now());
        }
      });
      b.disabled = pick !== "pass" && !entry.lot.can.includes(pick);
      b.title = pick === "need" && missing ? missing : lootText(PICK_ABOUT[pick]);
      b.dataset.f = pick;
      return b;
    };
    const need = pickButton("need");
    const picks = el("div", "cl-picks", {}, need, pickButton("greed"), pickButton("pass"));
    if (missing) {
      picks.onclick = (e) => {
        const { x, width } = unscaledRect(need);
        const at = unscale(e.clientX);
        if (at >= x && at <= x + width) this.host.toast(missing);
      };
    }
    return [entry.late && el("p", "", {}, lootText("leaderLate")), picks].filter(isNode);
  }

  names(entry: LotEntry): Node[] {
    const { lot, to } = entry;
    const itemName = this.name(lot.item);
    if (to) return [el("p", "", {}, lootText("gave", { name: to.name, item: itemName }))];
    if (lot.id !== this.open) {
      const openButton = button(lootText("title"), "sx-small", () => {
        this.open = lot.id;
        this.chosen = 0;
        this.draw(performance.now());
      });
      openButton.dataset.f = "open";
      return [openButton];
    }
    const chosen = lot.names.find((n) => n.objectId === this.chosen);
    const row = (n: LotName): HTMLButtonElement =>
      el(
        "button",
        n.inside ? "sx-row cl-name" : "sx-row cl-name is-off",
        {
          type: "button",
          onclick: () => {
            this.chosen = n.objectId;
            this.draw(performance.now());
          },
          attrs: { role: "radio", "aria-checked": String(n === chosen), "data-f": `n${n.objectId}` },
        },
        classEmblem(n.classId),
        el("span", "sx-row-name", { dir: "auto" }, n.name),
        el(
          "span",
          n.fits ? "sx-row-meta" : "sx-row-meta is-missing",
          {},
          n.fits ? (n.inside ? className(n.classId) : lootText("away")) : lootText("cannotWear"),
        ),
      );
    const give = button(lootText("give"), "is-main", () => {
      if (chosen && this.lots.give(lot.id, chosen.objectId)) {
        this.send({ op: "lot", id: lot.id, to: chosen.objectId });
        this.draw(performance.now());
      }
    });
    give.disabled = !chosen;
    give.dataset.f = "give";
    return [
      el("div", "cl-names", { attrs: { role: "radiogroup", "aria-label": lootText("title") } }, ...lot.names.map(row)),
      chosen && el("p", "", {}, lootText("ask", { item: itemName, name: chosen.name })),
      give,
    ].filter(isNode);
  }

  ended(entry: LotEntry, end: LotEnd, rolling: boolean, dice: HTMLElement[]): Node[] {
    const { winner } = end;
    const me = this.host.me();
    const mine = winner?.objectId === me;
    const rows = rollRows(end.rolls, winner);
    const top = rows.find((r) => r.won);
    const close = closeButton("cl-close is-corner", itemText("close"), () => {
      this.lots.drop(entry.lot.id);
      this.draw(performance.now());
    });
    close.dataset.f = "close";
    if (!winner) return [close, el("p", "", {}, lootText(end.chest ? "nobody" : "nobodyGround", { item: this.name(entry.lot.item) }))];
    const shown = (r: RollRow): string | HTMLElement => {
      if (!r.values.length) return "";
      if (!rolling) return r.values.join(" \xB7 ");
      const die = el("span", "cl-die", { attrs: { dir: "ltr" } });
      drawDigits(die, 1 + Math.floor(Math.random() * 100));
      dice.push(die);
      return die;
    };
    const list = (list: RollRow[]): HTMLUListElement =>
      el("ul", list.length > MANY_ROLLS ? "cl-rolls is-many" : "cl-rolls", {}, ...list.map(item));
    const item = (r: RollRow): HTMLLIElement =>
      el(
        "li",
        r.objectId === me ? "is-me" : "",
        {},
        classEmblem(r.classId),
        el("span", "", { dir: "auto" }, r.name),
        el("small", r.values.length ? "is-thrown" : "", {}, pickLabel(r.pick)),
        el("b", "", { attrs: { dir: "ltr" } }, shown(r)),
      );
    if (rolling) return [list([...rows].sort((a, b) => a.name.localeCompare(b.name)))];
    const number = el("span", "cl-number", { attrs: { dir: "ltr", "aria-label": String(top?.values.at(-1) ?? "") } });
    if (top?.values.length) drawDigits(number, top.values.at(-1)!);
    const itemName = this.name(entry.lot.item);
    const tie = rows.some((r) => r.values.length > 1);
    return [
      close,
      el(
        "div",
        "cl-won",
        {},
        classEmblem(winner.classId),
        el("div", "", {}, el("strong", "", { dir: "auto" }, winner.name), top && el("small", "", {}, pickLabel(top.pick))),
        number,
      ),
      end.by === "leader"
        ? el("p", "", {}, lootText("gave", { name: winner.name, item: itemName }))
        : mine && el("p", "cl-mine", {}, lootText("youWin", { item: itemName })),
      end.full && el("p", "is-missing", {}, lootText(end.chest ? "kept" : "keptGround", { item: itemName })),
      tie && el("p", "", {}, lootText("tie")),
      rows.length > 1 && list(rows.filter((r) => !r.won || tie)),
    ].filter(isNode);
  }

  untip(): void {
    if (this.tip) {
      this.tip = null;
      this.host.card.close();
    }
  }

  place(): void {
    if (!this.cards.size || this.el.hidden) return;
    const { phone, stack } = this;
    const parent = this.el.parentElement!;
    const rect = unscaledRect(this.el);
    this.el.classList.toggle("is-phone", phone);
    if (phone) {
      stack.style.top = stack.style.translate = "";
      const fighting = this.fights(parent);
      this.fit(fighting || this.reads(parent) ? PHONE_ROOM_BUSY : PHONE_ROOM, true, !fighting);
      return;
    }
    const boxes = (selector: string): DOMRect[] =>
      [...parent.querySelectorAll<HTMLElement>(selector)].filter((node) => node.offsetParent).map((node) => unscaledRect(node));
    const top = Math.max(0, ...boxes(".lw-mini, .lw-tracker").map((b) => b.bottom - rect.top)) + EDGE;
    const bottom = Math.min(rect.height, ...boxes(".it-buttons > *, .lx-actions").map((b) => b.top - rect.top)) - EDGE;
    this.fit(bottom - top, false, false);
    const y = Math.max(EDGE, Math.min(top, bottom - stack.offsetHeight));
    const dx = parseFloat(stack.style.translate) || 0;
    stack.style.top = `${Math.round(y)}px`;
    const { left, right, bottom: stackBottom } = unscaledRect(stack);
    stack.style.translate = `${Math.round(
      dodgeOffset(
        { left: left - dx, right: right - dx, top: y + rect.top, bottom: stackBottom },
        boxes(".lw-window, .sx-window, .it-window, .cr-window"),
        rect.width,
      ),
    )}px 0`;
  }

  fights(root: HTMLElement): boolean {
    const boss = root.querySelector(".dg-boss");
    return performance.now() < this.struck + STRUCK_MS || (!!boss && isVisible(boss));
  }

  reads(root: HTMLElement): boolean {
    const dialog = root.querySelector(".dg-card");
    return this.phone && !!dialog && isVisible(dialog);
  }

  fit(room: number, slim: boolean, rolls: boolean): void {
    const { stack } = this;
    const key = `${Math.round(room)} ${slim} ${rolls}`;
    if (this.fitted === key) return;
    this.fitted = key;
    const cards = this.lots.all.map((entry) => ({
      el: this.cards.get(entry.lot.id)!.el,
      rank: entry.end ? 1 : entry.picked || entry.to || (entry.lot.mode === "leader" && !entry.lot.names.length) ? 0 : 2,
    }));
    for (const card of cards) card.el.hidden = false;
    this.el.classList.toggle("is-slim", slim);
    this.el.classList.toggle("has-rolls", rolls && cards.length === 1);
    if (!slim && stack.offsetHeight > room) this.el.classList.add("is-slim");
    for (const card of cards.reverse().sort((a, b) => a.rank - b.rank).slice(0, -1)) {
      if (stack.offsetHeight <= room) break;
      card.el.hidden = true;
    }
    this.el.classList.toggle("has-more", cards.some((card) => card.el.hidden));
  }
}
