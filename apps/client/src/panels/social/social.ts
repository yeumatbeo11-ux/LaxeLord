import { el } from "../../ui/dom.js";
import { onInvites } from "../../app/server/invites.js";
import { openReport } from "../../app/server/moderation.js";
import { onNameTags } from "../../ui/name-tags.js";
import { watchTouch } from "../../ui/classes.js";
import { visibleDeath } from "../../hud/parts.js";
import type { Frame } from "@laxelore/protocol/framing.js";
import type { TextCodec } from "@laxelore/protocol/text-codec.js";
import { ChatBox } from "./chat-box.js";
import type { ChatKind } from "./chat-filters.js";
import { CommunityPanel, type CommunityTab } from "./community-panel.js";
import { PartyBars } from "./party-bars.js";
import { PlayerCard } from "./player-card.js";
import type { SocialContext, SocialItems, SocialTranslation } from "./social-context.js";
import { SocialCards } from "./social-cards.js";
import { SocialDialog } from "./social-dialog.js";
import { SocialStore, type ChatLink, type SocialStoreEvent, type SocialTexts } from "./social-store.js";
import { TradeWindow } from "./trade-window.js";

export const TICK_MS = 500;

export const PANEL_KEYS: Record<string, CommunityTab> = { KeyP: "party", KeyJ: "friends", KeyG: "guild" };

export const isTypingTarget = (target: EventTarget | null): boolean =>
  target instanceof Element &&
  target.matches("input:not([type=button], [type=checkbox], [type=radio]), textarea, select, [contenteditable]");

export type SocialOutEvent =
  | Exclude<SocialStoreEvent, { t: "change" | "line" | "giveBack" | "report" }>
  | { t: "selectTarget"; objectId: number }
  | { t: "follow"; objectId: number };

export interface SocialDuel {
  clock: HTMLElement;
  limit(): number | null;
  soon(): void;
}

export interface SocialOptions {
  send(message: Frame): void;
  on(event: SocialOutEvent): void;
  items: SocialItems;
  refuses?(kind: string): boolean;
  encoding?: TextCodec;
  openText?(): boolean;
  chatChars?(): number | undefined;
  ignore?: RegExp;
  strings?: Partial<SocialTexts>;
  mapName?(mapId: number): string | undefined;
  duel?: SocialDuel;
  translation?: SocialTranslation;
  keys?: boolean;
}

export interface Social {
  model: SocialStore;
  el: HTMLElement;
  mount(root: HTMLElement): void;
  unmount(): void;
  show(on: boolean): void;
  receive(message: Frame): boolean;
  selectPlayer(objectId: number | null): void;
  take(objectId: number): void;
  toggle(tab: CommunityTab): void;
  windows: { community: HTMLElement; trade: HTMLElement };
  readonly modal: boolean;
  readonly onTop: boolean;
  readonly asks: boolean;
  closeChat(): void;
  openChat(): void;
  prepare(text: string): void;
  readonly takesLinks: boolean;
  link(item: ChatLink): void;
  cancel(): boolean;
  addLine(kind: ChatKind, text: string, sender?: string): void;
  itemsChanged(): void;
  offerItem(bagSlot: number): boolean;
}

export function createSocial(options: SocialOptions): Social {
  let queued = false;
  let ticker: ReturnType<typeof setInterval> | undefined;
  let mounted = new AbortController();
  let selected: number | null = null;
  let taken: number | null = null;
  const model: SocialStore = new SocialStore({
    send: options.send,
    ...(options.refuses && { refuses: options.refuses }),
    ...(options.encoding && { encoding: options.encoding }),
    ...(options.openText && { openText: options.openText }),
    ...(options.chatChars && { chatChars: options.chatChars }),
    itemName: (item) => options.items.linked?.(item).name ?? String(item.id),
    ...(options.ignore && { ignore: options.ignore }),
    ...(options.strings && { strings: options.strings }),
    on(event) {
      if (event.t === "change") redraw();
      else if (event.t === "line") chat.add(event.line);
      else if (event.t === "giveBack") chat.giveBack(event.text, event.links);
      else if (event.t === "report") openReport(event.name, event.reason);
      else {
        if (event.t === "wording") chat.reword(event.line);
        options.on(event);
      }
    },
  });
  const ctx: SocialContext = {
    model,
    items: options.items,
    mapName: (mapId) => options.mapName?.(mapId) ?? model.text.unknownArea.replace("{0}", String(mapId)),
    selectTarget(objectId) {
      if (objectId !== selected) taken = objectId;
      options.on({ t: "selectTarget", objectId });
    },
    follow: (objectId) => options.on({ t: "follow", objectId }),
    openMenu: (name) => {
      if (visibleDeath()) {
        model.whisper(name);
        chat.open();
      } else card.open(name);
    },
    openChat: () => chat.open(),
    confirm: (text, label, run) => dialog.confirm(text, label, run),
    dialog: { open: (title, ...body) => dialog.open(title, ...body), close: () => dialog.close() },
    redraw: () => redraw(),
    duelLimit: () => options.duel?.limit() ?? null,
    toast: (text) => options.on({ t: "toast", text }),
    ...(options.translation && { translation: options.translation }),
  };
  const chat = new ChatBox(ctx);
  const bars = new PartyBars(ctx);
  const community = new CommunityPanel(ctx);
  const card = new PlayerCard(ctx);
  const cards = new SocialCards(ctx);
  const trade = new TradeWindow(ctx);
  const dialog = new SocialDialog(ctx);
  const toggle = el("button", "lx-icon sx-toggle", {
    type: "button",
    title: `${model.text.community} (P, J, G)`,
    onclick: () => (community.isOpen ? community.close() : community.show(community.tab)),
    attrs: { "aria-label": model.text.community },
  });
  const root = el(
    "div",
    "lx-ui sx",
    { hidden: true },
    bars.el,
    chat.el,
    chat.toggle,
    toggle,
    el("div", "sx-top", {}, cards.prompt.el, cards.asking.el, ...(options.duel ? [options.duel.clock] : []), cards.duel.el, card.el),
    community.el,
    trade.el,
    dialog.el,
  );
  root.addEventListener("mousedown", (event) => {
    if (event.target instanceof Element && event.target.closest("button")) event.preventDefault();
  });

  function redraw(): void {
    if (queued || root.hidden) return;
    queued = true;
    queueMicrotask(() => {
      queued = false;
      for (const part of [bars, chat, community, card, cards, trade, dialog]) part.draw();
      root.classList.toggle("is-trading", trade.isOpen);
      if (model.duelSetup !== null || model.asking?.kind === "duel" || model.prompt?.kind === "duel") options.duel?.soon();
    });
  }

  function onKey(event: KeyboardEvent): void {
    const tab = PANEL_KEYS[event.code];
    if (
      !tab ||
      options.keys === false ||
      root.hidden ||
      event.defaultPrevented ||
      event.repeat ||
      event.ctrlKey ||
      event.altKey ||
      event.metaKey ||
      event.isComposing ||
      isTypingTarget(event.target) ||
      dialog.isOpen ||
      trade.isOpen
    ) {
      return;
    }
    event.preventDefault();
    community.toggle(tab);
  }

  const social: Social = {
    model,
    el: root,
    mount(parent) {
      social.unmount();
      mounted = new AbortController();
      const { signal } = mounted;
      const win = parent.ownerDocument.defaultView!;
      watchTouch(win, (touch) => root.classList.toggle("is-touch", touch), signal);
      win.addEventListener("keydown", onKey, { signal });
      ticker = setInterval(() => model.tick(), TICK_MS);
      signal.addEventListener(
        "abort",
        onNameTags(() => {
          chat.retag();
          redraw();
        }),
        { once: true },
      );
      signal.addEventListener("abort", onInvites(() => redraw()), { once: true });
      parent.append(root);
    },
    unmount() {
      mounted.abort();
      clearInterval(ticker);
      root.remove();
    },
    show(on) {
      if (root.hidden === !on) return;
      root.hidden = !on;
      if (on) redraw();
      else {
        chat.close();
        community.close();
        card.close();
        dialog.close();
      }
    },
    receive: (message) => model.receive(message),
    selectPlayer(objectId) {
      if (objectId === selected && objectId !== null) return;
      selected = objectId;
      const ours = objectId !== null && objectId === taken;
      taken = null;
      const player = objectId === null ? undefined : model.players.get(objectId);
      if (player && !ours && objectId !== model.me?.objectId && objectId !== model.duel?.opponentId) card.open(player.name);
      else card.close();
    },
    take: (objectId) => ctx.selectTarget(objectId),
    toggle: (tab) => community.toggle(tab),
    windows: { community: community.el, trade: trade.el },
    get modal() {
      return dialog.isOpen || trade.asks || chat.hasKeys;
    },
    get onTop() {
      return dialog.isOpen || trade.asks || chat.isOpen;
    },
    get asks() {
      return dialog.isOpen || trade.asks || chat.typing;
    },
    closeChat: () => chat.close(),
    openChat: () => {
      if (!root.hidden) chat.open();
    },
    prepare: (text) => {
      if (!root.hidden) chat.prepare(text);
    },
    get takesLinks() {
      return model.mostLinks > 0;
    },
    link: (item) => {
      if (!root.hidden) chat.link(item);
    },
    cancel() {
      if (dialog.isOpen) dialog.close();
      else if (trade.asks) trade.closeAsk();
      else if (chat.isOpen) chat.back();
      else if (model.trade) model.cancelTrade();
      else if (model.asking) model.cancelAsking();
      else if (community.isOpen) community.close();
      else if (card.isOpen) card.close();
      else return false;
      return true;
    },
    addLine: (kind, text, sender) => model.addLine(kind, text, sender),
    itemsChanged: () => redraw(),
    offerItem(bagSlot) {
      return model.trade ? (trade.offer(bagSlot), true) : false;
    },
  };
  return social;
}
