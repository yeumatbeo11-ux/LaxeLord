import type { Frame } from "@laxelore/protocol/framing.js";
import { el, setText } from "../ui/dom.js";
import { namespace, number } from "../i18n/i18n.js";
import { ItemMessage } from "@laxelore/protocol/item-codec.js";
import { decodeJsonMessage, encodeJsonMessage } from "@laxelore/protocol/json-codec.js";
import { isShopItem } from "../app/market.js";
import { PostWindow } from "./post-window.js";

const POST_TEXTS = {
  title: "Post",
  place: "Post desk",
  inbox: "Inbox",
  write: "Write",
  to: "Recipient",
  toHint: "Name of a character",
  subject: "Title",
  text: "Letter",
  textHint: "At most {n} characters",
  goods: "Attached items ({n} of {all})",
  freePlace: "Free place",
  gold: "Attached gold",
  fee: "Fee {gold}",
  feeRule: "{fee}, and {item} for each item.",
  send: "Send",
  inBag: "In your bag",
  attach: "Attach",
  attached: "attached: {n}",
  detach: "Take {item} out of the letter",
  nothingToSend: "There is nothing in your bag that can be sent.",
  putIn: "Put in letter",
  sendAsk: "{name} gets {things}. Send it?",
  sent: "Your letter to {name} is on its way.",
  empty: "You have no letters.",
  count: "Letters ({n} of {all})",
  choose: "Choose a letter.",
  from: "From {name}",
  returned: "Came back from {name}",
  gone: "Somebody who is no longer here",
  unread: "New",
  withThings: "something is in it",
  inIt: "In this letter",
  take: "Take",
  takeAll: "Take all",
  goesBack: "Goes back to the sender. Days left: {n}",
  goesAway: "Is thrown away. Days left: {n}",
  stays: "Stays here until you take out what is in it.",
  reply: "Reply",
  giveBack: "Return",
  giveBackAsk: "The letter goes back to {name} with everything that is in it.",
  delete: "Delete",
  deleteAsk: "Delete this letter?",
  deleteFull: "Something is still in this letter: {things}. If you delete it, that is lost for good.",
  deleteAnyway: "Delete it all",
  report: "Report",
  reported: "Your report has been sent. Thank you.",
  reportAsk: "What is wrong with this letter? The letter is sent along to the game masters.",
  refuse: "Take no letters",
  refuseHint: "Nobody can write to you while this is on. Letters that come back to you still arrive.",
  waiting: "Unread letters: {n}",
  arrived: "A new letter has arrived for you.",
  cameBack: "A letter has come back to you.",
  where: "The post desk is in {map}, at {x}, {y}.",
  fetch: "{name} has your letters, in {map} at {x}, {y}.",
  waitingAt: "Unread letters: {n}. {name} has them, in {map} at {x}, {y}.",
  greet: "Want to write to somebody? I carry letters, items and gold, also to people who are away.",
  greetLetter: "There you are, <USERNAME>! I have a letter for you.",
  open: "Open your post",
  several: "{n} x {item}",
  e_busy: "Not so fast. Try again in a moment.",
  e_failed: "That did not work. Nothing was changed.",
  e_far: "Go closer to the post desk.",
  e_dead: "You cannot do that now.",
  e_trading: "Finish your trade first.",
  e_duel: "Not during a duel.",
  e_muted: "You are muted and cannot write letters.",
  e_level: "You need level {minLevel} to write letters.",
  e_to: "Who is the letter for?",
  e_subject: "Give your letter a title.",
  e_noone: "There is no character with that name.",
  e_self: "You cannot write to yourself.",
  e_items: "One of the items is no longer there. Look again.",
  e_gold: "You do not have enough gold.",
  e_changed: "The fee has just changed. Look again.",
  e_refuses: "This player takes no letters from you now.",
  e_often: "You have sent many letters. Try again later.",
  e_boxfull: "The inbox of this player is full.",
  e_toomany: "This player has not yet read or cleared your earlier letters.",
  e_nottradable: "This item cannot be sent.",
  e_count: "That number does not work.",
  e_gone: "This letter is no longer there.",
  e_part: "Not everything fits. The rest stays in the letter.",
  e_empty: "Nothing is in this letter.",
  e_purse: "You cannot carry more gold.",
  e_heavy: "You cannot carry that much weight. It stays in the letter.",
  e_bagfull: "Your bag is full. It stays in the letter.",
  e_notempty: "Something is still in this letter.",
  e_noreturn: "This letter cannot go back.",
  e_noreport: "This letter cannot be reported.",
  e_reason: "Tell what is wrong with it.",
  e_reported: "You have reported this letter already.",
  e_reports: "You have reported a lot. Try again later.",
};

type PostKey = keyof typeof POST_TEXTS;

export const tPost = namespace("post", POST_TEXTS);

const errorKey = (error: string): PostKey => (`e_${error}` in POST_TEXTS ? (`e_${error}` as PostKey) : "e_failed");

const ANSWER_WAIT_MS = 6000;

export interface PostRules {
  fee: number;
  feePerItem: number;
  maxItems: number;
  maxText: number;
  maxSubject: number;
  maxGold: number;
  maxLetters: number;
  minLevel: number;
  days: number;
  range: number;
}

const DEFAULT_RULES: PostRules = {
  fee: 0,
  feePerItem: 0,
  maxItems: 5,
  maxText: 200,
  maxSubject: 30,
  maxGold: 1e9,
  maxLetters: 50,
  minLevel: 1,
  days: 30,
  range: 6,
};

export interface PostPlace {
  map: number;
  at: number[];
  radius: number;
  height: number;
  model: string;
  closed?: [number, number][];
  who?: { npc: number; at: number[]; angle: number; look?: number };
}

export interface Letter {
  id: number;
  name: string;
  subject: string;
  back: boolean;
  read: boolean;
  things: number;
  gold: number;
  at: number;
  ends: number;
  canReturn: boolean;
}

export interface PostItem {
  id: number;
  count: number;
  intensify: number;
}

export interface LetterContent {
  id: number;
  text: string;
  gold: number;
  things: { id: number; item: PostItem }[];
}

type PostNews =
  | ({ t: "post"; places: PostPlace[]; unread: number } & PostRules)
  | { t: "box"; refuse: boolean; unread: number; letters: Letter[] }
  | ({ t: "letter" } & LetterContent)
  | { t: "news"; unread: number; back: boolean }
  | { t: "answer"; op: string; error: string };

export type PostEvent =
  | { t: "places" }
  | { t: "change" }
  | { t: "sent" }
  | { t: "say"; text: string; unread?: number };

export interface PostItemsStore {
  charId: number;
  bag: (PostItem | null)[];
  stats: { money: number } | null | undefined;
  tables: { icon(icon: unknown): unknown; npcs: Map<number, unknown> };
  now(): number;
  info(item: PostItem | null): { name: string; grade?: number } | undefined;
  iconOf(info: unknown): unknown;
  nameOf(item: PostItem): string;
  say(kind: string, text: string): void;
  request(frame: Frame): void;
  position(): { x: number; y: number } | null | undefined;
}

export class PostStore {
  items: PostItemsStore;
  ready = false;
  rules: PostRules = DEFAULT_RULES;
  places: PostPlace[] = [];
  unread = 0;
  refuse = false;
  letters: Letter[] | null = null;
  #contents = new Map<number, LetterContent>();
  #charId = 0;
  #pending: { op: string; until: number } | null = null;
  #sentTo = "";
  #taking = 0;
  #listeners = new Set<(e: PostEvent) => void>();

  constructor(items: PostItemsStore) {
    this.items = items;
  }

  on(listener: (e: PostEvent) => void): () => boolean {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  receive(frame: Frame): void {
    if (frame.id === ItemMessage.initCharacter && this.items.charId !== this.#charId) {
      this.reset();
      this.#charId = this.items.charId;
      return;
    }
    const news = decodeJsonMessage(frame) as PostNews | null;
    if (!news) return;
    switch (news.t) {
      case "post": {
        const first = !this.ready;
        const { places, unread, ...rules } = news;
        [this.ready, this.rules, this.places, this.unread] = [true, rules as unknown as PostRules, places, unread];
        this.#emit({ t: "places" });
        if (first && unread > 0) this.#emit({ t: "say", unread, text: tPost("waiting", { n: unread }) });
        break;
      }
      case "box":
        [this.refuse, this.unread, this.letters] = [news.refuse, news.unread, [...news.letters].reverse()];
        for (const id of this.#contents.keys()) if (!news.letters.some((l) => l.id === id)) this.#contents.delete(id);
        this.#answered("box");
        this.#answered("read");
        break;
      case "letter":
        this.#contents.set(news.id, news);
        break;
      case "news":
        this.unread = news.unread;
        this.#emit({ t: "say", unread: 0, text: tPost(news.back ? "cameBack" : "arrived") });
        if (this.letters) this.ask({ op: "box" });
        break;
      case "answer":
        this.#answered(news.op);
        if (news.error) this.items.say("toast", tPost(errorKey(news.error), { ...this.rules }));
        else if (news.op === "send") {
          this.#emit({ t: "say", text: tPost("sent", { name: this.#sentTo }) });
          this.#emit({ t: "sent" });
        } else if (news.op === "report") this.items.say("toast", tPost("reported"));
        if (news.error === "changed") this.#send({ op: "hello" });
        if (news.op === "take" && (news.error === "" || news.error === "part") && this.letters?.some((l) => l.id === this.#taking))
          this.open(this.#taking);
    }
    this.#emit({ t: "change" });
  }

  reset(): void {
    [this.ready, this.places, this.unread, this.refuse, this.letters, this.#pending, this.#charId] = [
      false,
      [],
      0,
      false,
      null,
      null,
      0,
    ];
    this.#contents.clear();
    this.#emit({ t: "places" });
    this.#emit({ t: "change" });
  }

  hello(): void {
    if (!this.ready && this.items.charId) this.#send({ op: "hello" });
  }

  get busy(): boolean {
    return this.#pending !== null;
  }

  ask(message: { op: string } & Record<string, unknown>): boolean {
    if (this.busy && message.op !== "box" && message.op !== "read") return false;
    if (message.op !== "box" && message.op !== "read")
      this.#pending = { op: message.op, until: this.items.now() + ANSWER_WAIT_MS };
    this.#send(message);
    this.#emit({ t: "change" });
    return true;
  }

  open(id: number): void {
    this.ask({ op: "read", id });
  }

  content(id: number): LetterContent | undefined {
    return this.#contents.get(id);
  }

  take(id: number, thing = 0): void {
    if (this.ask({ op: "take", id, thing })) this.#taking = id;
  }

  send(to: string, subject: string, text: string, gold: number, items: { slot: number; item: number; count: number }[]): void {
    if (this.ask({ op: "send", to, subject, text, gold, items, fee: this.fee(items.length) })) this.#sentTo = to;
  }

  fee(count: number): number {
    return this.rules.fee + this.rules.feePerItem * count;
  }

  mailable(slot: number): boolean {
    return isShopItem(this.items.info(this.items.bag[slot] ?? null) as never);
  }

  nearest(mapId: number): { place: PostPlace; far: number } | null {
    const me = this.items.position();
    let best: { place: PostPlace; far: number } | null = null;
    if (me)
      for (const place of this.places)
        if (place.map === mapId) {
          const far = Math.hypot(place.at[0]! * 25 - me.x, place.at[1]! * 25 - me.y);
          if (!best || far < best.far) best = { place, far };
        }
    return best;
  }

  inReach(mapId: number): boolean {
    const me = this.items.position();
    const close = ([x, y]: number[]) => Math.hypot(x! * 25 - me!.x, y! * 25 - me!.y) <= this.rules.range * 25;
    return !!me && this.places.some((p) => p.map === mapId && (close(p.at) || (!!p.who && close(p.who.at))));
  }

  tick(): void {
    if (this.#pending && this.items.now() > this.#pending.until) {
      this.#pending = null;
      this.#emit({ t: "change" });
    }
  }

  #answered(op: string): void {
    if (this.#pending?.op === op || op === "") this.#pending = null;
  }

  #send(message: unknown): void {
    this.items.request(encodeJsonMessage(this.items.charId, message));
  }

  #emit(e: PostEvent): void {
    for (const listener of [...this.#listeners]) listener(e);
  }
}

const PLACE_ID_BASE = -(2 ** 40);
const WALK_NEAR = 0.4;
const WALK_FAR = 0.95;
const SHADE_GROW = 1.35;

function shadeOf(place: PostPlace): { x: number; y: number; radius: number } {
  const closed = place.closed ?? [];
  const n = closed.length;
  if (n === 0) return { x: place.at[0]! * 25, y: place.at[1]! * 25, radius: place.radius * 25 * SHADE_GROW };
  const mid = (axis: number) => (closed.reduce((sum, c) => sum + c[axis]!, 0) / n + 0.5) * 25;
  return { x: mid(0), y: mid(1), radius: Math.sqrt(n / Math.PI) * 25 * SHADE_GROW };
}

interface PostNpc {
  name: string;
  role?: string;
  modelId?: number;
}

export interface PostItemsPanel {
  store: PostItemsStore;
  ui: { update(): void; open(name: string): void; close(name: string): void; isOpen(name: string): boolean };
  extend(ext: {
    receive(frame: Frame): void;
    windows: { name: string; title: string; key: string; keyLabel: string; make(asks: never): unknown }[];
    actions(slot: number): { label: string; run(): void }[];
    tick(): void;
  }): void;
}

export interface PostOwner {
  items: PostItemsPanel;
  map(): number;
  mapName(mapId: number): string | undefined;
  data: { npc(id: number): PostNpc | undefined; turnNpc?: (map: number, npc: number, angle: number) => void };
  world(): { addPerson(person: Record<string, unknown>): void } | null | undefined;
  walkTo(to: { x: number; y: number }, near: number, far: number, then: () => void): void;
  tell(text: string): void;
  changed(): void;
  draw?: (places: PostPlace[]) => void;
}

export class Post {
  o: PostOwner;
  store: PostStore;
  #window: { it?: PostWindow } = {};
  #count = el("b", "", { attrs: { "aria-hidden": "true" } });
  sign = el("button", "post-new", { type: "button", hidden: true, onclick: () => this.#signTap() }, el("i"), this.#count);
  #shown = false;
  #drawn = "";
  #hasUnread = false;

  constructor(o: PostOwner) {
    this.o = o;
    const { items } = o;
    const store = (this.store = new PostStore(items.store));
    store.on((e) => {
      if (e.t === "change") {
        items.ui.update();
        this.#draw();
        if (this.#hasUnread !== store.unread > 0) this.#placeNpcs();
      }
      if (e.t === "places") {
        this.#placeNpcs();
        if (!store.ready) {
          this.#window.it?.clear();
          items.ui.close("post");
        }
        this.#drawn = "";
        o.changed();
      }
      if (e.t === "say")
        o.tell(
          e.unread === undefined || store.inReach(o.map())
            ? e.text
            : e.unread
              ? this.#whereText(e.unread) || e.text
              : `${e.text} ${this.#whereText()}`.trim(),
        );
    });
    items.extend({
      receive: (frame) => store.receive(frame),
      windows: [
        {
          name: "post",
          title: tPost("title"),
          key: "",
          keyLabel: "",
          make: (asks) => (this.#window.it = new PostWindow(store, asks)),
        },
      ],
      actions: (slot) =>
        items.ui.isOpen("post") && store.mailable(slot)
          ? [{ label: tPost("putIn"), run: () => this.#window.it?.write(undefined, undefined, slot) }]
          : [],
      tick: () => {
        store.tick();
        this.#draw();
      },
    });
  }

  mount(root: HTMLElement): void {
    (root.querySelector(".lx-hud") ?? root).prepend(this.sign);
  }

  show(on: boolean): void {
    this.#shown = on;
    if (on) this.store.hello();
    this.#drawn = "";
    this.#draw();
  }

  reset(): void {
    this.store.reset();
    this.#draw();
  }

  tap(id: number): boolean {
    const place = this.store.places[PLACE_ID_BASE - id];
    if (id > PLACE_ID_BASE || !place) return false;
    if (this.store.inReach(place.map)) this.open();
    else
      this.o.walkTo(
        { x: place.at[0]! * 25, y: place.at[1]! * 25 },
        this.store.rules.range * 25 * WALK_NEAR,
        this.store.rules.range * 25 * WALK_FAR,
        () => this.open(),
      );
    return true;
  }

  ahead(self: { pos: { x: number; y: number }; facing: number }): number {
    const mapId = this.o.map();
    const near = this.store.inReach(mapId) ? this.store.nearest(mapId) : undefined;
    if (!near) return Infinity;
    const dx = near.place.at[0]! * 25 - self.pos.x;
    const dy = near.place.at[1]! * 25 - self.pos.y;
    return dx * Math.cos(self.facing) + dy * Math.sin(self.facing) > 0 ? near.far : Infinity;
  }

  toggle(): void {
    if (this.o.items.ui.isOpen("post")) this.o.items.ui.close("post");
    else this.open();
  }

  open(): void {
    this.store.ask({ op: "box" });
    this.#window.it?.inbox();
    this.o.items.ui.open("post");
  }

  get things() {
    const mapId = this.o.map();
    return this.store.places.flatMap((place, i) =>
      place.map === mapId
        ? [
            {
              id: PLACE_ID_BASE - i,
              kind: "post",
              name: place.who ? "" : tPost("place"),
              model: 0,
              x: place.at[0]! * 25,
              y: place.at[1]! * 25,
              z: 0,
              mine: true,
              tall: place.height * 25,
              thick: place.radius * 25,
              ...(place.model !== "" && { shade: shadeOf(place) }),
            },
          ]
        : [],
    );
  }

  marks() {
    return this.store.places
      .filter((p) => !p.who)
      .map((p) => ({ mapId: p.map, x: p.at[0]!, y: p.at[1]!, kind: "post", label: tPost("place") }));
  }

  #signTap(): void {
    if (this.store.inReach(this.o.map())) this.toggle();
    else if (this.store.places.length) this.o.items.store.say("toast", this.#whereText());
  }

  #whereText(unread = 0): string {
    const { o, store } = this;
    const place = store.nearest(o.map())?.place ?? store.places[0];
    if (!place) return "";
    const npc = place.who ? o.data.npc(place.who.npc) : undefined;
    const [x, y] = (place.who?.at ?? place.at).map(Math.floor);
    const where = { map: o.mapName(place.map) ?? "", x, y };
    return npc
      ? unread
        ? tPost("waitingAt", { n: unread, name: npc.name, ...where })
        : tPost("fetch", { name: npc.name, ...where })
      : unread
        ? ""
        : tPost("where", where);
  }

  #placeNpcs(): void {
    const { data } = this.o;
    const waiting = (this.#hasUnread = this.store.unread > 0);
    for (const { map, who } of this.store.places) {
      const npc = who && data.npc(who.npc);
      if (npc) {
        Object.assign(npc, { role: tPost("title"), ...(who.look && { modelId: who.look }) });
        data.turnNpc?.(map, who.npc, who.angle);
        this.o.items.store.tables.npcs.delete(who.npc);
        this.o.world()?.addPerson({
          id: who.npc,
          name: npc.name,
          title: tPost("title"),
          services: ["post"],
          icon: 100,
          greet: Array(9).fill(tPost(waiting ? "greetLetter" : "greet")),
          map,
          x: who.at[0],
          y: who.at[1],
        });
      }
    }
  }

  #draw(): void {
    const { store } = this;
    const mapId = this.o.map();
    const reach = this.#shown && store.inReach(mapId);
    const { ui } = this.o.items;
    if (!reach && ui.isOpen("post")) ui.close("post");
    const hidden = !this.#shown || store.unread === 0;
    if (this.sign.hidden !== hidden) this.sign.hidden = hidden;
    if (!hidden) {
      const title = tPost("waiting", { n: store.unread }) + (reach ? ` ${tPost("open")}` : "");
      setText(this.#count, number(store.unread));
      if (this.sign.title !== title) {
        this.sign.title = title;
        this.sign.setAttribute("aria-label", title);
      }
    }
    const places = this.#shown ? store.places.filter((p) => p.map === mapId && p.model !== "") : [];
    const key = JSON.stringify([mapId, this.#shown, places]);
    if (key !== this.#drawn) {
      this.#drawn = key;
      this.o.draw?.(places);
      this.o.changed();
    }
  }
}
