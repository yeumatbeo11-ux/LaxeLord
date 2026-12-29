import { closeButton, el } from "../../ui/dom.js";
import { formatArgs } from "../../i18n/i18n.js";
import { nameParts } from "../../ui/name-tags.js";
import { cryptText } from "../../props/crypt/texts.js";
import { splitCryptTag } from "../../game/seek.js";
import { visibleDeath } from "../../hud/parts.js";
import { itemLinkText } from "../items/item-link.js";
import { firstToDrop, isCombatKind, showsInBubble, tabShowsGroup, type ChatGroup, type ChatKind } from "./chat-filters.js";
import { ChatHistory } from "./chat-history.js";
import { CHAT_TABS, lineInTab, shownLinks, shownText, tabOfKind, type ChatLine, type ChatTab } from "./chat-lines.js";
import { ChatSettings } from "./chat-settings.js";
import type { LinkedItem } from "./item-links.js";
import { LinkInput } from "./link-input.js";
import { splitLinkedText } from "./link-text.js";
import type { ChatLink, SocialStore } from "./social-store.js";
import { chatlogText } from "./texts.js";
import { translateAsk, translateNote, translationSign } from "./translation.js";

const FRESH_MS = 9000;
const LEFT_WARN = 20;

export const commandPrefix = (text: string): string => /^\/(?:w|whisper)\s+\S+\s+|^\/\S+\s+/i.exec(text)?.[0] ?? "";

export interface ChatBoxContext {
  model: SocialStore;
  openMenu(name: string): void;
  translation?: { agreed(): boolean; ask(id: number): void };
  items: {
    show?(item: LinkedItem, anchor: HTMLElement, focus: boolean): void;
    linked?(item: LinkedItem): { grade: number };
  };
}

export class ChatBox {
  ctx: ChatBoxContext;
  el: HTMLElement;
  toggle: HTMLButtonElement;
  #log: HTMLDivElement;
  #input: HTMLInputElement;
  #field: LinkInput<ChatLink>;
  #left = el("small", "sx-left", { hidden: true, attrs: { "aria-hidden": "true" } });
  #worldOff: HTMLParagraphElement;
  #tabs = new Map<ChatTab, HTMLButtonElement>();
  #news = new Set<string>();
  #settings: ChatSettings;
  #drawnTab: string | null = null;
  #history = new ChatHistory<ChatLink>();

  constructor(ctx: ChatBoxContext) {
    this.ctx = ctx;
    const { model } = ctx;
    const { text } = model;
    const names: Record<string, string> = {
      all: text.tabAll,
      world: text.tabWorld,
      party: text.party,
      guild: text.guild,
      whisper: text.whisper,
      trade: text.trade,
      shout: text.tabShout,
      combat: chatlogText("combat"),
    };
    this.#settings = new ChatSettings({
      tab: () => model.chatTab,
      name: (group) => names[group]!,
      world: () => model.world !== null,
      changed: () => this.#restyle(),
      closed: () => {
        if (!this.el.closest(".is-touch")) this.#input.focus();
      },
    });
    for (const tab of CHAT_TABS) {
      this.#tabs.set(
        tab,
        el(
          "button",
          `sx-chat-tab is-${tab}`,
          {
            type: "button",
            onclick: () => {
              model.setChatTab(tab);
              if (this.#settings.el.hidden) this.#input.focus();
            },
            attrs: { role: "tab" },
          },
          names[tab],
        ),
      );
    }
    this.#log = el("div", "lx-chat-log", { attrs: { role: "log", "aria-label": text.chat, tabindex: "-1" } });
    this.#input = el("input", "lx-input", {
      type: "text",
      dir: "auto",
      autocomplete: "off",
      enterKeyHint: "send",
      attrs: { "aria-label": text.chat },
    });
    this.#field = new LinkInput<ChatLink>(this.#input);
    this.#worldOff = el(
      "p",
      "sx-world-off",
      { hidden: true },
      el("span", "", {}, text.worldOff),
      el("button", "lx-btn sx-small", { type: "button", onclick: () => model.readWorld(true) }, text.worldTurnOn),
    );
    this.toggle = el("button", "lx-icon lx-chat-toggle", {
      type: "button",
      title: text.chat,
      onclick: () => (this.isOpen ? this.close() : this.open()),
      attrs: { "aria-label": text.chat, "aria-expanded": "false" },
    });
    const closer = closeButton("lx-chat-close", text.closeChat, () => this.close());
    const form = el(
      "form",
      "lx-chat-form",
      {},
      this.#input,
      this.#left,
      el("button", "lx-chat-send", { type: "submit" }, text.send),
      closer,
    );
    this.el = el(
      "section",
      "lx-chat sx-chat",
      { attrs: { "aria-label": text.chat } },
      el("div", "sx-chat-tabs", { attrs: { role: "tablist" } }, ...this.#tabs.values(), this.#settings.wrench),
      this.#log,
      this.#settings.el,
      this.#worldOff,
      form,
    );
    const trim = (): void => {
      const { template, links } = this.#field;
      const prefix = commandPrefix(template);
      const cut = prefix + model.cutFree(template.slice(prefix.length));
      if (cut !== template) this.#field.set(cut, links);
      this.#countLeft();
    };
    this.#input.oninput = (event) => {
      if ((event as InputEvent).isComposing) this.#countLeft();
      else trim();
    };
    this.#input.addEventListener("compositionend", trim);
    this.#input.onkeydown = (event) => {
      if (event.key === "Escape") this.back();
      if (
        (event.key !== "ArrowUp" && event.key !== "ArrowDown") ||
        event.isComposing ||
        event.shiftKey ||
        event.ctrlKey ||
        event.altKey ||
        event.metaKey
      ) {
        return;
      }
      event.preventDefault();
      const { template, links } = this.#field;
      const draft = this.#history.turn(event.key === "ArrowUp" ? 1 : -1, { text: template, links });
      if (draft) {
        this.#field.set(draft.text, draft.links);
        trim();
        this.#history.shown = this.#field.template;
      }
    };
    form.onsubmit = (event) => {
      event.preventDefault();
      trim();
      const { template, links } = this.#field;
      if (model.submit(template, links)) {
        this.#history.sent({ text: template, links });
        this.#field.set("");
        this.#countLeft();
        this.close();
      }
    };
  }

  giveBack(text: string, links: ChatLink[] = []): void {
    if (this.#input.value === "") {
      this.#field.set(text, links);
      this.#countLeft();
    }
  }

  #countLeft(): void {
    const { template } = this.#field;
    const left = Math.max(0, this.ctx.model.left(template.slice(commandPrefix(template).length)));
    this.#left.hidden = template === "" || left >= LEFT_WARN;
    this.#left.textContent = this.#left.hidden ? "" : String(left);
  }

  link(item: ChatLink): void {
    const { model } = this.ctx;
    const { template, links } = this.#field;
    if (links.length >= model.mostLinks || model.cutFree(`${template} -`) !== `${template} -`) {
      model.addLine("system", itemLinkText("atMost", { n: model.mostLinks }));
    } else {
      if (this.isOpen) this.#input.focus();
      else this.open();
      this.#field.insert(item);
      this.#countLeft();
    }
  }

  prepare(text: string): void {
    const { model } = this.ctx;
    model.setChatTab(model.world ? "world" : "all");
    this.#field.set(model.cutFree(text));
    this.#countLeft();
    this.open();
  }

  get isOpen(): boolean {
    return this.el.classList.contains("is-open");
  }

  get typing(): boolean {
    return this.isOpen && (this.#input.value !== "" || this.#input === document.activeElement);
  }

  get hasKeys(): boolean {
    return this.isOpen && (this.#input === document.activeElement || this.el.closest(".is-touch") !== null);
  }

  open(): void {
    this.#setOpen(true);
    this.draw();
    this.#input.focus();
  }

  back(): void {
    if (!this.#settings.close()) this.close();
  }

  close(): void {
    const was = this.isOpen;
    this.#settings.close();
    this.#input.blur();
    this.#setOpen(false);
    if (was) (visibleDeath() as HTMLElement | null)?.focus();
  }

  #setOpen(open: boolean): void {
    this.el.classList.toggle("is-open", open);
    this.toggle.setAttribute("aria-expanded", String(open));
    this.#log.scrollTop = this.#log.scrollHeight;
    if (open) this.#seen();
  }

  #seen(): void {
    for (const tab of this.#news) {
      if (tab === this.#drawnTab || (this.#drawnTab && tab !== "all" && tabShowsGroup(this.#drawnTab, tab as ChatGroup))) this.#news.delete(tab);
    }
    this.#markNews();
  }

  #markNews(): void {
    for (const [tab, button] of this.#tabs) button.classList.toggle("has-news", this.#news.has(tab));
    this.toggle.classList.toggle("has-news", this.#news.has("whisper"));
  }

  add(line: ChatLine): void {
    const { model } = this.ctx;
    if (model.lines.length === 1) this.#log.replaceChildren();
    const tab = tabOfKind(line.kind);
    const seen = this.isOpen && lineInTab(line.kind, model.chatTab);
    if (tab && !seen && line.kind !== "whisperTo") {
      this.#news.add(tab);
      this.#markNews();
    }
    if (this.#drawnTab !== null) this.#append(line);
  }

  #append(line: ChatLine): void {
    const follow = !this.isOpen || this.#atBottom;
    const p = el("p", `is-${line.kind} is-fresh`, { dir: "auto" });
    p.dataset.line = String(line.id);
    this.#fill(p, line);
    this.#style(p, line.kind);
    setTimeout(() => p.classList.remove("is-fresh"), FRESH_MS);
    this.#log.append(p);
    firstToDrop(this.#log.children, p as Element, (child) => child.classList.contains("is-combat"))?.remove();
    if (follow) this.#log.scrollTop = this.#log.scrollHeight;
  }

  #style(p: HTMLElement, kind: ChatKind): void {
    const { chatTab } = this.ctx.model;
    p.classList.toggle("is-other-tab", !lineInTab(kind, chatTab));
    p.classList.toggle("is-quiet", !showsInBubble(kind, chatTab));
    p.classList.toggle("is-combat", isCombatKind(kind));
  }

  #restyle(): void {
    const kinds = new Map(this.ctx.model.lines.map((line) => [String(line.id), line.kind]));
    for (const p of this.#log.querySelectorAll<HTMLElement>("[data-line]")) {
      const kind = kinds.get(p.dataset.line!);
      if (kind) this.#style(p, kind);
    }
    this.#log.scrollTop = this.#log.scrollHeight;
  }

  get #atBottom(): boolean {
    return this.#log.scrollHeight - this.#log.scrollTop - this.#log.clientHeight < 24;
  }

  #fill(p: HTMLElement, line: ChatLine): void {
    const { model, openMenu, translation } = this.ctx;
    const { tr } = line;
    const shown = shownText(line);
    p.hidden = shown === null;
    p.replaceChildren(
      ...[
        line.kind === "world" && el("span", "sx-mark", { dir: "auto" }, `[${model.text.tabWorld}]`),
        line.kind === "world" && " ",
        line.sender && this.#sender(line, () => openMenu(line.sender)),
        line.sender && " ",
        ...this.#words(line, shown ?? ""),
        tr && tr.text !== null && tr.lines[0] === line && translationSign(tr.from, !tr.original, () => model.turn(line)),
        tr?.ask === "can" &&
          translation &&
          translateAsk(translation.agreed, () => {
            if (model.asks(line)) translation.ask(tr.id);
          }),
        (tr?.ask === "busy" || tr?.ask === "none") && translateNote(tr.ask),
      ].filter((part): part is Node | string => !!part),
    );
  }

  #words(line: ChatLine, text: string): (Node | string)[] {
    const { items } = this.ctx;
    return splitLinkedText(text, shownLinks(line)).flatMap((part) => {
      if (typeof part == "string") return line.sender ? splitCryptTag(part).map((piece) => piece ?? this.#cryptTag(line)) : part;
      const link: HTMLButtonElement = el(
        "button",
        "il-link",
        {
          type: "button",
          dir: "auto",
          attrs: { "aria-haspopup": "dialog" },
          onclick: (event: MouseEvent) => {
            if (this.el.closest(".is-touch")) this.#input.blur();
            items.show?.(part.item, link, event.detail === 0);
          },
        },
        part.name,
      );
      link.dataset.grade = String(items.linked?.(part.item).grade ?? 0);
      return link;
    });
  }

  #cryptTag(line: ChatLine): HTMLElement {
    const { me } = this.ctx.model;
    const tag = `[${cryptText("ui.title")}]`;
    return line.sender === me?.name
      ? el("b", "", { dir: "auto" }, tag)
      : el("button", "il-link", { type: "button", dir: "auto", onclick: () => this.ctx.openMenu(line.sender) }, tag);
  }

  reword(line: ChatLine): void {
    const p = this.#log.querySelector<HTMLElement>(`[data-line="${line.id}"]`);
    const bottom = this.#atBottom;
    if (p) {
      this.#fill(p, line);
      if (bottom || !this.isOpen) this.#log.scrollTop = this.#log.scrollHeight;
    }
  }

  #sender(line: ChatLine, onclick: () => void): HTMLElement {
    const { text, me } = this.ctx.model;
    const words = `${line.kind === "whisperTo" ? formatArgs(text.to, line.sender) : line.sender}:`;
    const node = line.sender === me?.name ? el("b", "", { dir: "auto" }) : el("button", "sx-sender", { type: "button", dir: "auto", onclick });
    Object.assign(node.dataset, { who: line.sender, words });
    node.append(...nameParts(words, line.sender));
    return node;
  }

  retag(): void {
    for (const node of this.#log.querySelectorAll<HTMLElement>("[data-who]")) {
      node.replaceChildren(...nameParts(node.dataset.words!, node.dataset.who!));
    }
  }

  draw(): void {
    const { model } = this.ctx;
    const { text, chatTab } = model;
    if (model.lines.length === 0 && this.#log.childElementCount > 0) this.#log.replaceChildren();
    if (chatTab !== this.#drawnTab) {
      const first = this.#drawnTab === null;
      this.#drawnTab = chatTab;
      if (first) for (const line of model.lines) this.#append(line);
      else this.#restyle();
      for (const [tab, button] of this.#tabs) button.setAttribute("aria-selected", String(tab === chatTab));
      if (this.isOpen) this.#seen();
    }
    this.#settings.draw();
    this.#tabs.get("world")!.hidden = !model.world;
    this.#worldOff.hidden = chatTab !== "world" || model.world?.on !== false;
    const hint = {
      all: model.world?.on ? text.chatHintWorld : text.chatHint,
      world: text.worldHint,
      party: text.partyHint,
      guild: text.guildHint,
      trade: text.tradeHint,
      shout: text.shoutHint,
      combat: text.chatHint,
      whisper: model.whisperTo ? formatArgs(text.whisperToHint, model.whisperTo) : text.whisperHint,
    }[chatTab as ChatTab];
    if (this.#input.placeholder !== hint) this.#input.placeholder = hint;
  }
}
