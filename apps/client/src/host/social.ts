import type { Frame } from "@laxelore/protocol/framing.js";
import { el } from "../ui/dom.js";
import { namespace } from "../i18n/i18n.js";
import { settingsGroup, switchRow } from "../ui/settings-widgets.js";
import { className } from "../ui/classes.js";

const refusalsText = namespace("refusals", {
  title: "Refuse requests",
  whisper: "Refuse all whispers",
  trade: "Refuse trade requests",
  party: "Refuse party requests",
  duel: "Refuse duel requests",
  guild: "Refuse guild invitations",
  note: "Whoever asks you to trade, party or duel is told that you take no requests. Whispers and guild invitations simply do not appear.",
});

export const refusalsTitle = (): string => refusalsText("title");

const REFUSAL_KINDS = ["whisper", "trade", "party", "duel", "guild"] as const;
export type RefusalKind = (typeof REFUSAL_KINDS)[number];

const REFUSALS_KEY = "laxelore.refuse";

export class Refusals {
  #on = new Set<RefusalKind>();
  #page: HTMLElement | null = null;

  constructor() {
    try {
      const saved: unknown = JSON.parse(localStorage.getItem(REFUSALS_KEY) ?? "[]");
      if (Array.isArray(saved)) for (const kind of REFUSAL_KINDS) if (saved.includes(kind)) this.#on.add(kind);
    } catch {}
  }

  refuses = (kind: RefusalKind): boolean => this.#on.has(kind);

  set(kind: RefusalKind, on: boolean): void {
    if (on) this.#on.add(kind);
    else this.#on.delete(kind);
    try {
      localStorage.setItem(REFUSALS_KEY, JSON.stringify([...this.#on]));
    } catch {}
  }

  get page(): HTMLElement {
    return (this.#page ??= settingsGroup(
      "rf",
      refusalsText("title"),
      ...REFUSAL_KINDS.map(
        (kind) =>
          switchRow(
            refusalsText(kind),
            () => this.refuses(kind),
            (on) => this.set(kind, on),
          ).el,
      ),
      el("p", "st-note is-wide", {}, refusalsText("note")),
    ));
  }
}

const FIRSTS_TEXTS = {
  other: "{name} is the first {class} to achieve level {level}!",
  otherAll: "{name} is the first {class} and the first on the whole server to achieve level {level}!",
  own: "You are the first {class} to achieve level {level}!",
  ownAll: "You are the first {class} and the first on the whole server to achieve level {level}!",
};

const FIRSTS_FRAME = 48160;
const JSON_AT = 12;

const inRange = (v: unknown, max: number): v is number => typeof v == "number" && Number.isInteger(v) && v >= 1 && v <= max;
const cleanName = (s: string): string =>
  s
    .replace(/[\u0000-\u001f\u007f-\u009f\u200e\u200f\u2028\u2029\u202a-\u202e\u2066-\u2069]+/g, "")
    .trim()
    .slice(0, 40);

interface First {
  name: string;
  classId: number;
  level: number;
  all: boolean;
  you: boolean;
}

function decodeFirsts({ id, body }: Frame): { t: "offer" } | { t: "first"; first: First } | null {
  if (id !== 48160 || body.byteLength <= JSON_AT) return null;
  let o: unknown;
  try {
    o = JSON.parse(new TextDecoder().decode(body.subarray(JSON_AT)));
  } catch {
    return null;
  }
  if (typeof o != "object" || !o) return null;
  const n = o as Record<string, unknown>;
  if (n.t === "firsts") return { t: "offer" };
  const { name, class: classId, level } = n;
  if (n.t !== "first" || typeof name != "string" || !inRange(classId, 8) || !inRange(level, 1000)) return null;
  const clean = cleanName(name);
  return clean ? { t: "first", first: { name: clean, classId, level, all: n.all === true, you: n.you === true } } : null;
}

function readyMessage(): Frame {
  const json = new TextEncoder().encode('{"op":"ready"}');
  const body = new Uint8Array(JSON_AT + json.length);
  new DataView(body.buffer).setUint32(0, body.byteLength + 4, true);
  body.set(json, JSON_AT);
  return { id: FIRSTS_FRAME, body };
}

const firstsText = namespace("firsts", FIRSTS_TEXTS);

const BANNER_MS = 6500;
const BANNER_GAP_MS = 400;
const MAX_QUEUED = 5;
const STALE_MS = 60000;
const BANNER_SOUND = 17069;

const firstText = ({ name, classId, level, all, you }: First): string =>
  firstsText(you ? (all ? "ownAll" : "own") : all ? "otherAll" : "other", { name, class: className(classId), level });

export interface FirstsOwner {
  send(frame: Frame): void;
  say(text: string): void;
  sound?: (id: number) => void;
}

export class FirstsBanner {
  o: FirstsOwner;
  #text = el("span");
  el = el("div", "fs-banner", { hidden: true, attrs: { "aria-hidden": "true" } }, this.#text);
  #queue: { first: First; at: number }[] = [];
  #until = 0;

  constructor(o: FirstsOwner) {
    this.o = o;
  }

  mount(root: HTMLElement): void {
    (root.querySelector(".lx-hud")?.parentElement ?? root).prepend(this.el);
  }

  receive(frame: Frame, now = performance.now()): void {
    const news = decodeFirsts(frame);
    if (news?.t === "offer") this.o.send(readyMessage());
    if (news?.t === "first") {
      this.o.say(firstText(news.first));
      if (this.#queue.length < MAX_QUEUED) this.#queue.push({ first: news.first, at: now });
    }
  }

  frame(now: number, free: () => boolean): void {
    if (!this.el.hidden && now >= this.#until) {
      this.el.hidden = true;
      this.#until = now + BANNER_GAP_MS;
    }
    if (!this.#queue.length || !this.el.hidden || now < this.#until || !free()) return;
    this.#queue = this.#queue.filter((q) => now - q.at < STALE_MS);
    const next = this.#queue.shift();
    if (next) {
      this.#text.textContent = firstText(next.first);
      this.el.classList.toggle("is-own", next.first.you);
      this.el.hidden = false;
      this.#until = now + BANNER_MS;
      this.o.sound?.(BANNER_SOUND);
    }
  }

  pause(): void {
    this.el.hidden = true;
    this.#until = 0;
  }

  clear(): void {
    this.#queue = [];
    this.pause();
  }
}

const GLIDE_MS = 1150;
const JUMP_DISTANCE = 700;
const NEWS_FRESH_MS = 10000;

export interface PartyMember {
  key: string;
  name: string;
  objectId: number;
  mapId: number;
  x: number;
  y: number;
  state: string;
}

interface Tracked {
  told: PartyMember;
  mapId: number;
  x: number;
  y: number;
  fromX: number;
  fromY: number;
  sinceMs: number;
  newsMs: number;
  seen?: boolean;
}

export interface TrackedMember {
  key: string;
  name: string;
  objectId: number;
  mapId: number;
  x: number;
  y: number;
  state: string;
  known: boolean;
}

export class PartyTracker {
  #tracked = new Map<string, Tracked>();

  list(
    party: { members: PartyMember[]; live?: boolean } | null | undefined,
    entity: (id: number) => { kind: string; dead?: boolean; pos: { x: number; y: number } } | undefined,
    mapId: number,
    nowMs: number,
  ): TrackedMember[] {
    const members = party?.members ?? [];
    for (const key of this.#tracked.keys()) if (!members.some((m) => m.key === key)) this.#tracked.delete(key);
    return members.map((m) => {
      const e = entity(m.objectId);
      const near = e?.kind === "player" ? e : undefined;
      const { x, y, mapId: at } = this.#place(m, near, mapId, nowMs);
      return {
        key: m.key,
        name: m.name,
        objectId: m.objectId,
        mapId: at,
        x,
        y,
        state: near?.dead && m.state === "alive" ? "dead" : m.state,
        known:
          m.state !== "offline" &&
          (near !== undefined || party!.live || nowMs - this.#tracked.get(m.key)!.newsMs < NEWS_FRESH_MS),
      };
    });
  }

  #place(
    m: PartyMember,
    near: { pos: { x: number; y: number } } | undefined,
    mapId: number,
    nowMs: number,
  ): Tracked {
    const old = this.#tracked.get(m.key);
    const fresh = (map: number, x: number, y: number): Tracked => ({
      told: m,
      mapId: map,
      x,
      y,
      fromX: x,
      fromY: y,
      sinceMs: nowMs,
      newsMs: nowMs,
    });
    let place: Tracked;
    if (near) place = { ...fresh(mapId, near.pos.x, near.pos.y), seen: true };
    else if (!old || (old.told !== m && (old.mapId !== m.mapId || Math.hypot(m.x - old.x, m.y - old.y) > JUMP_DISTANCE)))
      place = fresh(m.mapId, m.x, m.y);
    else if (old.told !== m)
      place = { ...old, told: m, seen: false, fromX: old.x, fromY: old.y, sinceMs: nowMs, newsMs: nowMs };
    else if (old.seen) place = old;
    else {
      const f = Math.min(1, (nowMs - old.sinceMs) / GLIDE_MS);
      place = { ...old, x: old.fromX + (m.x - old.fromX) * f, y: old.fromY + (m.y - old.fromY) * f };
    }
    this.#tracked.set(m.key, place);
    return place;
  }
}
