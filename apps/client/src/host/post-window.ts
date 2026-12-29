import { button, el, setText } from "../ui/dom.js";
import { andList, currentLanguage, dateTime, number, signed } from "../i18n/i18n.js";
import { renderName } from "../ui/name-tags.js";
import { openReport } from "../app/server/moderation.js";
import { goldText } from "../panels/social/card/texts.js";
import { setIcon } from "../panels/social/card/item-cell.js";
import { itemCard } from "../panels/social/card/item-card.js";
import { createItemWindow, createTabs } from "../panels/items/window.js";
import { tPost, type Letter, type PostItem, type PostStore } from "./post.js";

const DAY_MS = 86400000;

const para = (text: string, className = ""): HTMLParagraphElement => el("p", className, {}, text);
const parseDigits = (text: string): number => Number(text.replaceAll(/\D/g, "")) || 0;
const clip = (text: string, max: number): string => {
  const chars = [...text];
  return chars.length > max ? chars.slice(0, max).join("") : text;
};

export interface PostAsks {
  ask(title: string, text: string, ok: string, run: () => void): void;
  amount(name: string, max: number, label: string, run: (count: number) => void, start: number): void;
  link?: (id: number) => Node | null | undefined;
}

interface ItemTabs {
  el: HTMLDivElement;
  index: number;
  choose(i: number): void;
}

interface Attached {
  slot: number;
  item: number;
  count: number;
}

export class PostWindow {
  store: PostStore;
  asks: PostAsks;
  el: HTMLElement;
  #tabs: ItemTabs;
  #list = el("div", "it-list mk-list is-pick");
  #letter = el("div", "mk-detail post-letter");
  #form: HTMLDivElement;
  #refuse = el(
    "button",
    "post-refuse",
    {
      type: "button",
      title: tPost("refuseHint"),
      attrs: { role: "checkbox" },
      onclick: () => this.store.ask({ op: "refuse", on: !this.store.refuse }),
    },
    el("i", "", { attrs: { "aria-hidden": "true" } }),
    tPost("refuse"),
  );
  #to = this.#line("to", tPost("toHint"));
  #subject = this.#line("subject", "");
  #text = el("textarea", "lx-input post-text", { rows: 4, attrs: { "aria-label": tPost("text") } });
  #gold = el("input", "lx-input mk-number", {
    type: "text",
    inputMode: "numeric",
    placeholder: "0",
    attrs: { "aria-label": tPost("gold"), autocomplete: "off" },
  });
  #slots = el("div", "post-slots");
  #goodsTitle = el("h3", "", {}, "");
  #fee = el("p", "post-fee");
  #send = button(tPost("send"), "it-small is-main", () => this.#confirmSend());
  #attached: Attached[] = [];
  #reading = 0;
  #looking = 0;
  #listKey = "";
  #letterKey = "";
  #slotsKey = "";

  constructor(store: PostStore, asks: PostAsks) {
    this.store = store;
    this.asks = asks;
    this.#tabs = createTabs([tPost("inbox"), tPost("write")], () => {
      this.#listKey = "";
      this.draw();
    }) as unknown as ItemTabs;
    const field = (label: string, input: HTMLElement) => el("label", "mk-field", {}, el("span", "", {}, label), input);
    this.#form = el(
      "div",
      "mk-detail post-form",
      { hidden: true },
      el(
        "div",
        "post-fields",
        {},
        field(tPost("to"), this.#to),
        field(tPost("subject"), this.#subject),
        field(tPost("text"), this.#text),
        this.#goodsTitle,
        this.#slots,
        field(tPost("gold"), this.#gold),
      ),
      el("div", "post-end", {}, this.#fee, this.#send),
    );
    this.el = createItemWindow(
      "post",
      tPost("title"),
      asks as never,
      el("div", "it-top", {}, this.#tabs.el, this.#refuse),
      el("div", "mk-body", {}, this.#list, this.#letter, this.#form),
    ).el;
    for (const input of [this.#to, this.#subject, this.#text, this.#gold]) {
      input.addEventListener("input", () => {
        if (input === this.#text) this.#text.value = clip(this.#text.value, store.rules.maxText);
        this.#drawForm();
      });
      input.addEventListener("keydown", (e) => {
        if ((e as KeyboardEvent).key === "Escape") {
          e.stopPropagation();
          input.blur();
        }
      });
    }
    this.#gold.addEventListener("blur", () => {
      const gold = this.#goldValue;
      this.#gold.value = gold > 0 ? number(gold) : "";
    });
    store.on((e) => {
      if (e.t === "sent") this.#clearForm();
    });
  }

  #line(label: "to" | "subject", placeholder: string): HTMLInputElement {
    return el("input", "lx-input post-line", {
      type: "text",
      placeholder,
      attrs: { "aria-label": tPost(label), autocomplete: "off", spellcheck: "false" },
    });
  }

  get writing(): boolean {
    return this.#tabs.index === 1;
  }

  get #goldValue(): number {
    return Math.min(this.store.rules.maxGold, parseDigits(this.#gold.value));
  }

  write(to?: string, subject?: string, slot?: number): void {
    if (to !== undefined) this.#to.value = to;
    if (subject !== undefined) this.#subject.value = clip(subject, this.store.rules.maxSubject);
    this.#tabs.choose(1);
    if (slot !== undefined) this.#attach(slot);
  }

  inbox(): void {
    this.#tabs.choose(0);
  }

  clear(): void {
    this.#clearForm();
    [this.#reading, this.#looking] = [0, 0];
    this.#tabs.choose(0);
  }

  #clearForm(): void {
    this.#to.value = this.#subject.value = this.#text.value = this.#gold.value = "";
    this.#attached = [];
    this.draw();
  }

  draw(): void {
    const { store } = this;
    if (!store.items.stats) return;
    this.#refuse.setAttribute("aria-checked", String(store.refuse));
    this.#refuse.disabled = store.busy;
    this.#letter.hidden = this.writing;
    this.#form.hidden = !this.writing;
    if (this.writing) {
      this.#drawBag();
      this.#drawForm();
    } else {
      this.#drawInbox();
      this.#drawLetter();
    }
  }

  #fillList(key: string, title: string, none: string, rows: () => HTMLElement[]): void {
    if (key === this.#listKey) return;
    this.#listKey = key;
    const scroll = this.#list.scrollTop;
    const list = rows();
    const focused = this.#list.contains(document.activeElement)
      ? (document.activeElement as HTMLElement).dataset.key
      : undefined;
    this.#list.replaceChildren(
      el("h3", "mk-section", {}, title),
      ...list,
      ...(list.length === 0 ? [para(none, "it-none")] : []),
    );
    this.#list.scrollTop = scroll;
    if (focused !== undefined) list.find((r) => r.dataset.key === focused)?.focus({ preventScroll: true });
  }

  #row(key: number, chosen: boolean, picture: Node, name: Node, price: string, onclick: () => void): HTMLButtonElement {
    const row = el(
      "button",
      `it-row mk-row${chosen ? " is-chosen" : ""}`,
      { type: "button", onclick },
      picture,
      name,
      el("span", "it-price", {}, price),
    );
    row.dataset.key = String(key);
    return row;
  }

  #picture(item: PostItem): HTMLSpanElement {
    const { items } = this.store;
    const info = items.info(item);
    const icon = el("span", "it-icon");
    setIcon(icon, (info ? items.tables.icon(items.iconOf(info)) : null) as never, info?.name);
    const cell = el(
      "span",
      "it-cell it-still",
      {},
      icon,
      el("span", "it-plus", {}, item.intensify > 0 ? signed(item.intensify) : ""),
      el("span", "it-count", {}, item.count > 1 ? String(item.count) : ""),
    );
    cell.dataset.grade = String(info?.grade ?? 0);
    return cell;
  }

  #itemName(item: PostItem, count = item.count): string {
    const name = this.store.items.nameOf(item);
    return count > 1 ? tPost("several", { n: number(count), item: name }) : name;
  }

  #drawInbox(): void {
    const { letters, rules } = this.store;
    const day = (at: number) =>
      new Date(at * 1000).toLocaleDateString(currentLanguage().locale, { month: "short", day: "numeric" });
    if (letters) {
      if (!letters.some((l) => l.id === this.#reading)) this.#reading = this.#looking = 0;
      this.#fillList(
        JSON.stringify([letters, this.#reading]),
        tPost("count", { n: letters.length, all: rules.maxLetters }),
        tPost("empty"),
        () =>
          letters.map((l) => {
            const full = l.things > 0 || l.gold > 0;
            const sign = el("i", `post-sign${l.read ? " is-read" : ""}`, { attrs: { "aria-hidden": "true" } });
            const who = renderName(
              el("small", "post-who", {}),
              l.name ? tPost(l.back ? "returned" : "from", { name: l.name }) : tPost("gone"),
              l.name,
            );
            const row = this.#row(
              l.id,
              l.id === this.#reading,
              sign,
              el(
                "span",
                "it-name",
                {},
                el("span", "", { dir: "auto" }, l.subject),
                who,
                full && el("small", "post-full", {}, tPost("withThings")),
              ),
              day(l.at),
              () => this.#read(l.id),
            );
            if (!l.read) {
              row.classList.add("is-new");
              row.append(el("span", "sg-said", {}, tPost("unread")));
            }
            return row;
          }),
      );
    } else this.#fillList("?", "", "", () => []);
  }

  #read(id: number): void {
    [this.#reading, this.#looking] = [id, 0];
    if (!(this.store.content(id) && this.store.letters?.find((l) => l.id === id)?.read)) this.store.open(id);
    this.draw();
  }

  #drawLetter(): void {
    const { store } = this;
    const letter = store.letters?.find((l) => l.id === this.#reading);
    const content = letter && store.content(letter.id);
    const key = JSON.stringify([letter, content, this.#looking, store.busy]);
    if (key === this.#letterKey) return;
    this.#letterKey = key;
    if (!letter || !content) {
      this.#letter.replaceChildren(para(letter || !store.letters?.length ? "" : tPost("choose"), "it-none"));
      return;
    }
    const full = content.gold > 0 || content.things.length > 0;
    const days = Math.max(1, Math.ceil((letter.ends * 1000 - Date.now()) / DAY_MS));
    const looked = content.things.find((t) => t.id === this.#looking);
    const btn = (label: string, run: () => void, main = false) => {
      const b = button(label, main ? "it-small is-main" : "it-small", run);
      b.disabled = store.busy;
      return b;
    };
    const take = (thing: number, what: string) => {
      const b = btn(tPost("take"), () => store.take(letter.id, thing));
      b.setAttribute("aria-label", `${tPost("take")}: ${what}`);
      return b;
    };
    const scroll = this.#letter.querySelector(".it-text")?.scrollTop ?? 0;
    const text = el(
      "div",
      "it-text",
      {},
      el("h3", "mk-first post-title", { dir: "auto" }, letter.subject),
      renderName(
        para("", "is-quiet"),
        letter.name ? tPost(letter.back ? "returned" : "from", { name: letter.name }) : tPost("gone"),
        letter.name,
      ),
      para(dateTime(new Date(letter.at * 1000)), "is-quiet"),
      content.text !== "" && el("p", "post-words", { dir: "auto" }, content.text),
      full && el("h3", "", {}, tPost("inIt")),
      content.gold > 0 &&
        el(
          "div",
          "post-thing",
          {},
          el("i", "post-gold", { attrs: { "aria-hidden": "true" } }),
          el("span", "it-name is-price", {}, goldText(content.gold)),
          take(-1, goldText(content.gold)),
        ),
      ...content.things.map((t) =>
        el(
          "div",
          "post-thing",
          {},
          el(
            "button",
            "post-look",
            {
              type: "button",
              onclick: () => {
                this.#looking = this.#looking === t.id ? 0 : t.id;
                this.draw();
              },
              attrs: { "aria-expanded": String(t.id === this.#looking) },
            },
            this.#picture(t.item),
            el("span", "it-name", {}, store.items.nameOf(t.item)),
          ),
          take(t.id, this.#itemName(t.item)),
        ),
      ),
      looked &&
        el(
          "div",
          "post-card",
          {},
          ...itemCard(store.items as never, looked.item as never, store.items.info(looked.item) as never),
          this.asks.link?.(looked.item.id),
        ),
      para(
        letter.ends === 0 ? tPost("stays") : tPost(full && !letter.back ? "goesBack" : "goesAway", { n: days }),
        "is-quiet",
      ),
      letter.canReturn &&
        el(
          "div",
          "post-report",
          {},
          btn(tPost("report"), () =>
            openReport(letter.name, "", {
              ask: tPost("reportAsk"),
              send: (reason: string) => store.ask({ op: "report", id: letter.id, reason }),
            }),
          ),
        ),
    );
    this.#letter.replaceChildren(
      text,
      el(
        "div",
        "it-actions",
        {},
        full && btn(tPost("takeAll"), () => store.take(letter.id, 0), true),
        letter.canReturn &&
          btn(tPost("giveBack"), () =>
            this.asks.ask(tPost("giveBack"), tPost("giveBackAsk", { name: letter.name }), tPost("giveBack"), () =>
              store.ask({ op: "return", id: letter.id }),
            ),
          ),
        !letter.back &&
          letter.name !== "" &&
          letter.canReturn &&
          btn(tPost("reply"), () => this.write(letter.name, this.#reply(letter.subject)), !full),
        btn(tPost("delete"), () => this.#delete(letter, full)),
      ),
    );
    text.scrollTop = scroll;
  }

  #reply(subject: string): string {
    return subject.startsWith("RE:") ? subject : `RE: ${subject}`;
  }

  #delete(letter: Letter, full: boolean): void {
    const content = this.store.content(letter.id);
    if (!full || !content)
      this.asks.ask(tPost("delete"), tPost("deleteAsk"), tPost("delete"), () =>
        this.store.ask({ op: "delete", id: letter.id, sure: false }),
      );
    else
      this.asks.ask(
        tPost("delete"),
        tPost("deleteFull", {
          things: this.#things(
            content.things.map((t) => this.#itemName(t.item)),
            content.gold,
          ),
        }),
        tPost("deleteAnyway"),
        () => this.store.ask({ op: "delete", id: letter.id, sure: true }),
      );
  }

  #things(names: string[], gold: number): string {
    return andList([...names, ...(gold > 0 ? [goldText(gold)] : [])]);
  }

  #drawBag(): void {
    const { store } = this;
    const { bag } = store.items;
    this.#attached = this.#attached.filter((a) => {
      const it = bag[a.slot];
      return it && it.id === a.item && it.count >= a.count;
    });
    const rows = bag.flatMap((item, slot) =>
      item && store.mailable(slot)
        ? [{ item, slot, in: this.#attached.find((a) => a.slot === slot)?.count ?? 0 }]
        : [],
    );
    this.#fillList(JSON.stringify(rows), tPost("inBag"), tPost("nothingToSend"), () =>
      rows.map(({ item, slot, in: inside }) =>
        this.#row(
          slot,
          inside > 0,
          this.#picture(item),
          el(
            "span",
            "it-name",
            {},
            store.items.nameOf(item),
            inside > 0 && el("small", "", {}, tPost("attached", { n: number(inside) })),
          ),
          "",
          () => {
            if (inside > 0) this.#detach(slot);
            else this.#attach(slot);
          },
        ),
      ),
    );
  }

  #attach(slot: number): void {
    const { store } = this;
    const item = store.items.bag[slot];
    if (!item || !store.mailable(slot)) return;
    if (this.#attached.length >= store.rules.maxItems && !this.#attached.some((a) => a.slot === slot)) {
      store.items.say("toast", tPost("goods", { n: this.#attached.length, all: store.rules.maxItems }));
      return;
    }
    const put = (count: number) => {
      this.#attached = [...this.#attached.filter((a) => a.slot !== slot), { slot, item: item.id, count }];
      this.draw();
    };
    if (item.count > 1) this.asks.amount(store.items.nameOf(item), item.count, tPost("attach"), put, item.count);
    else put(1);
  }

  #detach(slot: number): void {
    this.#attached = this.#attached.filter((a) => a.slot !== slot);
    this.draw();
  }

  #drawForm(): void {
    const { store } = this;
    const { rules } = store;
    const key = JSON.stringify([this.#attached, rules.maxItems]);
    this.#to.maxLength = 32;
    for (const input of [this.#to, this.#subject, this.#text]) input.dir = input.value ? "auto" : "";
    this.#subject.maxLength = rules.maxSubject;
    this.#text.placeholder = tPost("textHint", { n: rules.maxText });
    if (key !== this.#slotsKey) {
      this.#slotsKey = key;
      setText(this.#goodsTitle, tPost("goods", { n: this.#attached.length, all: rules.maxItems }));
      this.#slots.replaceChildren(
        ...Array.from({ length: rules.maxItems }, (_, i) => {
          const a = this.#attached[i];
          const item = a && store.items.bag[a.slot];
          if (!a || !item) return el("span", "it-cell it-still", { title: tPost("freePlace") });
          const title = tPost("detach", { item: this.#itemName(item, a.count) });
          return el(
            "button",
            "post-slot",
            { type: "button", title, attrs: { "aria-label": title }, onclick: () => this.#detach(a.slot) },
            this.#picture({ ...item, count: a.count }),
          );
        }),
      );
    }
    const fee = store.fee(this.#attached.length);
    const short = this.#goldValue + fee > (store.items.stats?.money ?? 0);
    setText(this.#fee, tPost("fee", { gold: goldText(fee) }) + (short ? `. ${tPost("e_gold")}` : ""));
    this.#fee.title = tPost("feeRule", { fee: goldText(rules.fee), item: goldText(rules.feePerItem) });
    this.#fee.classList.toggle("is-missing", short);
    this.#send.disabled = short || store.busy || this.#to.value.trim() === "" || this.#subject.value.trim() === "";
  }

  #confirmSend(): void {
    const { store } = this;
    const to = this.#to.value.trim();
    const gold = this.#goldValue;
    const attached = this.#attached;
    const send = () => store.send(to, this.#subject.value.trim(), this.#text.value, gold, attached);
    if (gold === 0 && attached.length === 0) {
      send();
      return;
    }
    const names = attached.flatMap((a) => {
      const it = store.items.bag[a.slot];
      return it ? [this.#itemName(it, a.count)] : [];
    });
    this.asks.ask(tPost("send"), tPost("sendAsk", { name: to, things: this.#things(names, gold) }), tPost("send"), send);
  }
}
