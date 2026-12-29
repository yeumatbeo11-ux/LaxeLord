import { currentLanguage, dataText } from "../i18n/i18n.js";
import { el } from "../ui/dom.js";
import { languages } from "../i18n/languages.js";
import { settingsGroup, switchRow } from "../ui/settings-widgets.js";
import { viewportSize } from "../ui/size.js";
import { translateText, translationSign } from "../panels/social/translation.js";
import { parseLinkSpans } from "../panels/social/item-links.js";
import type { HostEntity, Point, RawFrame } from "./host.js";

const BUBBLE_MS = 1e4;
const FADE_IN_MS = 120;
const FADE_OUT_MS = 1e3;
const BUBBLE_FAR = 1050;
const BUBBLE_GAP = 3;
const BUBBLE_LIFT = 9;
const BUBBLE_EDGE = 6;
const BUBBLE_CHARS = 240;
const cleanSpeech = (text: string): string =>
  text
    .replace(/[\u0000-\u001f\u007f\u2028\u2029\u202a-\u202e\u2066-\u2069]+/g, " ")
    .trim()
    .slice(0, BUBBLE_CHARS);
const TALL_SCRIPT = /[\u0900-\u09ff]/;
const speechText = (text: string): HTMLSpanElement =>
  el("span", TALL_SCRIPT.test(text) ? "sp-text is-tall" : "sp-text", { dir: "auto" }, text);

interface Bubble {
  id: number;
  npc: boolean;
  said: string;
  el: HTMLDivElement;
  from: number;
  until: number;
  w: number;
  h: number;
  shown: string;
  far: number;
  at: Point | null;
}

interface Projected {
  x: number;
  y: number;
  above?: number;
  gap?: number;
  scale?: number;
}

interface BubbleView {
  project(id: number): Projected | null | undefined;
  width: number;
  height: number;
  speaker(id: number): { distance: number; over?: number } | null;
}

class Bubbles {
  most: number;
  el = el("div", "sp", { attrs: { "aria-hidden": "true" } });
  #shown = new Map<number, Bubble>();
  constructor(most: number) {
    this.most = most;
  }
  say(id: number, text: string, now: number, npc = false, ms = BUBBLE_MS): void {
    const clean = cleanSpeech(text);
    this.drop(id);
    if (!clean) return;
    const bubble = el("div", npc ? "sp-bubble is-npc" : "sp-bubble", {}, speechText(clean));
    this.#shown.set(id, { id, npc, said: text, el: bubble, from: now, until: now + ms, w: 0, h: 0, shown: "", far: 0, at: null });
  }
  reword(id: number, said: string, text: string, sign: Node): void {
    const bubble = this.#shown.get(id);
    const clean = cleanSpeech(text);
    if (bubble && bubble.said === said && clean) {
      bubble.el.replaceChildren(speechText(clean), sign);
      bubble.el.remove();
    }
  }
  drop(id: number): void {
    this.#shown.get(id)?.el.remove();
    this.#shown.delete(id);
  }
  clear(npcsOnly = false): void {
    for (const bubble of [...this.#shown.values()]) if (bubble.npc || !npcsOnly) this.drop(bubble.id);
  }
  get size(): number {
    return this.#shown.size;
  }
  get npcs(): number {
    let n = 0;
    for (const bubble of this.#shown.values()) if (bubble.npc) n++;
    return n;
  }
  frame(now: number, view: BubbleView): void {
    if (this.#shown.size === 0) return;
    const near: Bubble[] = [];
    for (const bubble of this.#shown.values()) {
      if (now >= bubble.until) {
        this.drop(bubble.id);
        continue;
      }
      const speaker = view.speaker(bubble.id);
      const at = speaker && speaker.distance < BUBBLE_FAR ? view.project(bubble.id) : null;
      bubble.at = at ?? null;
      if (!speaker || !at) hide(bubble);
      else {
        bubble.far = speaker.distance;
        bubble.at = {
          x: at.x,
          y: at.y - (at.above ?? 0) - (at.gap ?? 0) - (speaker.over ?? 0) * (at.scale ?? 1) - BUBBLE_GAP,
        };
        near.push(bubble);
      }
    }
    near.sort((a, b) => a.far - b.far);
    near.slice(this.most).forEach(hide);
    const shown = near.slice(0, this.most);
    const fresh = shown.filter((b) => !b.el.parentNode);
    if (fresh.length > 0) {
      this.el.append(...fresh.map((b) => b.el));
      for (const b of fresh) [b.w, b.h] = [b.el.offsetWidth, b.el.offsetHeight];
    }
    const placed: { x: number; y: number; w: number; h: number }[] = [];
    for (const bubble of shown) {
      const { x, y } = bubble.at!;
      const w = bubble.w;
      const half = w / 2;
      const left = Math.min(Math.max(x - half, BUBBLE_EDGE), Math.max(BUBBLE_EDGE, view.width - w - BUBBLE_EDGE));
      let bottom = y - BUBBLE_LIFT;
      let tries = 0;
      for (
        let hit;
        tries < 4 &&
        (hit = placed.find(
          (p) => left < p.x + p.w && left + w > p.x && bottom > p.y - p.h && bottom - bubble.h < p.y,
        ));
        tries++
      )
        bottom = hit.y - hit.h - BUBBLE_GAP;
      if (tries === 4 || bottom < bubble.h) {
        hide(bubble);
        continue;
      }
      placed.push({ x: left, y: bottom, w, h: bubble.h });
      const opacity = Math.min(
        1,
        (now - bubble.from) / FADE_IN_MS + 0.05,
        (bubble.until - now) / FADE_OUT_MS,
        (BUBBLE_FAR - bubble.far) / 350,
      );
      const tail = Math.round(Math.min(Math.max(x - left, 14), w - 14));
      const transform = `translate(${left.toFixed(1)}px,${(bottom - bubble.h).toFixed(1)}px)`;
      const key = `${transform}${opacity.toFixed(2)}${tail}`;
      if (key === bubble.shown) continue;
      bubble.shown = key;
      const { style } = bubble.el;
      style.transform = transform;
      style.opacity = opacity.toFixed(2);
      if (style.getPropertyValue("--tail") !== `${tail}px`) style.setProperty("--tail", `${tail}px`);
    }
  }
}

function hide(bubble: Bubble): void {
  if (bubble.shown !== "") {
    bubble.shown = "";
    bubble.el.style.opacity = "0";
  }
}

const FIRST_TALK_S = 100;
const TALK_CHOICES = 4;
const TALK_FAR = 700;
const WIDE_CHARS = /[\u1100-\u115f\u2e80-\u9fff\uac00-\ud7a3\uf900-\ufaff\uff00-\uff60]/g;

function talkMs(text: string): number {
  const length = text.length + (text.match(WIDE_CHARS)?.length ?? 0);
  return length < 6 ? 3e3 : length < 14 ? 5e3 : 8e3;
}

interface TalkFile {
  every: number;
  npcs: Record<number, string[]>;
  lines: Record<string, string>;
}

class NpcTalk {
  file: TalkFile;
  random: () => number;
  #npcs = new Map<number, { next: number; last: string }>();
  #last = "";
  constructor(file: TalkFile, random: () => number = Math.random) {
    this.file = file;
    this.random = random;
  }
  turn(
    now: number,
    near: { id: number; templateId: number; distance: number }[],
    talking: number,
    quiet: Set<number> | null,
    say: (id: number, line: string) => void,
  ): void {
    const seen = new Set<number>();
    for (const { id, templateId, distance } of near) {
      const lines = this.file.npcs[templateId];
      if (!lines) continue;
      seen.add(id);
      let npc = this.#npcs.get(id);
      if (!npc) this.#npcs.set(id, (npc = { next: now + this.random() * FIRST_TALK_S * 1e3, last: "" }));
      if (now < npc.next) continue;
      npc.next = now + this.file.every * 1e3;
      if (!quiet || quiet.has(id) || talking >= 2 || distance > TALK_FAR) continue;
      const first = Math.floor(this.random() * TALK_CHOICES);
      if (first >= lines.length) continue;
      const line = [0, 1, 2].map((i) => lines[(first + i) % lines.length]).find((l) => l !== npc.last && l !== this.#last);
      if (line) {
        npc.last = this.#last = line;
        talking++;
        say(id, line);
      }
    }
    for (const id of this.#npcs.keys()) if (!seen.has(id)) this.#npcs.delete(id);
  }
}

type Device = "phone" | "tablet" | "desktop";
const MOST_BUBBLES: Record<Device, number> = { phone: 4, tablet: 8, desktop: 12 };
const MARK_LIFT: Record<Device, number> = { phone: 91, tablet: 119, desktop: 119 };
const TALK_EVERY_MS = 400;
const QUIET_AFTER_FIGHT_MS = 8e3;
let talkFile: Promise<TalkFile | null> | null = null;
const loadTalk = (): Promise<TalkFile | null> =>
  (talkFile ??= fetch("/data/world/talk.json").then((r) => {
    if (!r.ok) throw Error(`talk.json: ${r.status}`);
    return r.json() as Promise<TalkFile>;
  })).catch((error: unknown) => {
    talkFile = null;
    console.warn("NPCs have nothing to say", error);
    return null;
  });

export interface SpeechWorld {
  entities(): Iterable<HostEntity & { templateId?: number }>;
  entity(id: number): HostEntity | undefined;
  project(id: number): Projected | null | undefined;
  marked(): Iterable<{ objectId: number }>;
  settings(): { bubbles: boolean; npcs: boolean };
  talkingTo(): number | null;
}

export class NpcSpeech {
  world: SpeechWorld;
  device: Device;
  #bubbles: Bubbles;
  #talk: NpcTalk | null = null;
  #lines: Record<string, string> = {};
  #lastTurn = 0;
  #foughtAt = -1 / 0;
  #hp = 0;
  #run = 0;
  constructor(world: SpeechWorld, device: Device) {
    this.world = world;
    this.device = device;
    this.#bubbles = new Bubbles(MOST_BUBBLES[device]);
  }
  get el(): HTMLDivElement {
    return this.#bubbles.el;
  }
  begin(): void {
    this.end();
    const run = ++this.#run;
    void loadTalk().then((file) => {
      if (file && run === this.#run) [this.#talk, this.#lines] = [new NpcTalk(file), file.lines];
    });
  }
  end(): void {
    this.#run++;
    this.#talk = null;
    this.#hp = 0;
    this.#foughtAt = -1 / 0;
    this.#bubbles.clear();
  }
  show(on: boolean): void {
    this.el.hidden = !on;
    if (!on) this.#bubbles.clear();
  }
  said(id: number, text: string, now = performance.now()): void {
    if (this.world.settings().bubbles && !/^\s*[./]\p{L}/u.test(text)) this.#bubbles.say(id, text, now);
  }
  reword(id: number, said: string, text: string, language: string, turn: () => void): void {
    const sign = translationSign(language, text !== said, turn);
    sign.tabIndex = -1;
    sign.onpointerdown = sign.onmousedown = (e: Event) => {
      e.preventDefault();
      e.stopPropagation();
    };
    this.#bubbles.reword(id, said, text, sign);
  }
  fought(now = performance.now()): void {
    this.#foughtAt = now;
  }
  frame(now: number, self: HostEntity | undefined): void {
    const { world } = this;
    const settings = world.settings();
    if (!self) return;
    if (self.hp < this.#hp) this.#foughtAt = now;
    this.#hp = self.hp;
    if (!settings.bubbles) {
      this.#bubbles.clear();
      return;
    }
    const distance = (e: HostEntity): number => Math.hypot(e.pos.x - self.pos.x, e.pos.y - self.pos.y);
    const talkingTo = world.talkingTo();
    if (!settings.npcs) this.#bubbles.clear(true);
    else if (this.#talk && now - this.#lastTurn >= TALK_EVERY_MS) {
      this.#lastTurn = now;
      const near = [...world.entities()]
        .filter((e) => e.kind === "npc")
        .map((e) => ({ id: e.id, templateId: e.templateId!, distance: distance(e) }));
      const quiet = now - this.#foughtAt < QUIET_AFTER_FIGHT_MS ? null : new Set(talkingTo === null ? [] : [talkingTo]);
      this.#talk.turn(now, near, this.#bubbles.npcs, quiet, (id, line) => {
        const text = dataText(`talk.${line}`, this.#lines[line] ?? "");
        this.#bubbles.say(id, text, now, true, talkMs(text));
      });
    }
    if (talkingTo !== null) this.#bubbles.drop(talkingTo);
    if (this.#bubbles.size === 0) return;
    const marked = new Set([...world.marked()].map((m) => m.objectId));
    this.#bubbles.frame(now, {
      project: (id) => world.project(id),
      ...viewportSize(),
      speaker: (id) => {
        const entity = world.entity(id);
        return entity ? { distance: distance(entity), over: marked.has(id) ? MARK_LIFT[this.device] : 0 } : null;
      },
    });
  }
}

const TRANSLATE = 48130;
const TRANSLATE_HEADER = 12;
const TRANSLATE_CHARS = 1e3;
const cleanTranslation = (text: string): string =>
  text
    .replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029\u202a-\u202e\u2066-\u2069]+/g, " ")
    .trim()
    .slice(0, TRANSLATE_CHARS);

type TranslateNote =
  | { t: "offer"; on: boolean; share: boolean }
  | { t: "tag"; id: number; lines: number; ask: boolean }
  | { t: "none"; id: number }
  | { t: "line"; id: number; text: string; from: string; at?: [number, number][] };

function readTranslate({ id, body }: RawFrame): TranslateNote | null {
  if (id !== 48130 || body.byteLength <= TRANSLATE_HEADER) return null;
  let note;
  try {
    note = JSON.parse(new TextDecoder().decode(body.subarray(TRANSLATE_HEADER)));
  } catch {
    return null;
  }
  if (typeof note != "object" || !note) return null;
  if (note.t === "offer") return { t: "offer", on: note.on === true, share: note.share !== false };
  const lineId = note.id;
  if (typeof lineId != "number" || !Number.isSafeInteger(lineId)) return null;
  if (note.t === "tag") {
    const lines = note.lines ?? 1;
    return typeof lines == "number" && Number.isInteger(lines) && lines > 0
      ? { t: "tag", id: lineId, lines, ask: note.ask === true }
      : null;
  }
  if (note.t === "none") return { t: "none", id: lineId };
  if (note.t !== "line" || typeof note.text != "string") return null;
  const text = cleanTranslation(note.text);
  const from = note.from;
  const at = text === note.text ? parseLinkSpans(note.at) : null;
  return text
    ? {
        t: "line",
        id: lineId,
        text,
        from: typeof from == "string" && /^[a-z]{2,3}(-[a-z0-9]{2,8}){0,3}$/i.test(from) ? from : "",
        ...(at && { at }),
      }
    : null;
}

function writeTranslate(payload: unknown): RawFrame {
  const json = new TextEncoder().encode(JSON.stringify(payload));
  const body = new Uint8Array(TRANSLATE_HEADER + json.length);
  new DataView(body.buffer).setUint32(0, body.byteLength + 4, true);
  body.set(json, TRANSLATE_HEADER);
  return { id: TRANSLATE, body };
}

interface TranslateChoice {
  on: boolean;
  skip: string[];
  agreed: boolean;
  told: boolean;
}

function translatePage(t: Translator): { el: HTMLElement; draw(): void } {
  const { choice } = t;
  const chips = languages()
    .filter((lang) => lang.code !== currentLanguage().code)
    .map(({ code, name }) => {
      const chip = el(
        "button",
        "tl-chip",
        {
          type: "button",
          lang: code,
          dir: "auto",
          onclick: () =>
            t.set({ skip: choice.skip.includes(code) ? choice.skip.filter((c) => c !== code) : [...choice.skip, code] }),
        },
        name,
      );
      return {
        el: chip,
        draw() {
          chip.setAttribute("aria-pressed", String(choice.skip.includes(code)));
        },
      };
    });
  const skip = el(
    "div",
    "tl-skip is-wide",
    { attrs: { role: "group", "aria-label": translateText("skip") } },
    el("p", "", {}, translateText("skip")),
    el("div", "tl-chips", {}, ...chips.map((c) => c.el)),
  );
  const chat = switchRow(translateText("chat"), () => choice.on, (on) => t.set({ on }));
  const share = switchRow(translateText("share"), () => t.offer?.share === true, (on) => t.share(on));
  const page = settingsGroup(
    "tl",
    translateText("title"),
    chat.el,
    share.el,
    skip,
    el("p", "st-note is-wide", {}, translateText("note")),
  );
  const draw = (): void => {
    page.hidden = !t.offer;
    for (const row of [chat, share, ...chips]) row.draw();
    skip.hidden = !choice.on;
  };
  draw();
  return { el: page, draw };
}

const CHOICE_KEY = "laxelore.translate";

function loadChoice(): TranslateChoice {
  let saved: Partial<Record<keyof TranslateChoice, unknown>> = {};
  try {
    saved = JSON.parse(localStorage.getItem(CHOICE_KEY) ?? "{}") ?? {};
  } catch {}
  const { on, skip, agreed, told } = saved;
  return {
    on: on !== false,
    skip: Array.isArray(skip) ? skip.filter((c): c is string => typeof c == "string").slice(0, 15) : [],
    agreed: agreed === true,
    told: told === true,
  };
}

function saveChoice(choice: TranslateChoice): void {
  try {
    localStorage.setItem(CHOICE_KEY, JSON.stringify(choice));
  } catch {}
}

const SET_DELAY_MS = 500;

export interface TranslateLines {
  tag(id: number, lines: number, ask: boolean): void;
  translated(id: number, text: string | null, from: string, at?: [number, number][]): void;
  addLine(kind: string, text: string): void;
}

export class Translator {
  send: (frame: RawFrame) => void;
  lines: () => TranslateLines | null;
  choice = loadChoice();
  offer: { share: boolean } | null = null;
  page: HTMLElement;
  #timer: ReturnType<typeof setTimeout> | undefined;
  #draw: () => void;
  constructor(send: (frame: RawFrame) => void, lines: () => TranslateLines | null) {
    this.send = send;
    this.lines = lines;
    const { el: page, draw } = translatePage(this);
    [this.page, this.#draw] = [page, draw];
  }
  end(): void {
    clearTimeout(this.#timer);
    this.offer = null;
    this.#draw();
  }
  receive(frame: RawFrame): void {
    const note = readTranslate(frame);
    if (note) this.#apply(note);
  }
  #apply(note: TranslateNote): void {
    const lines = this.lines();
    if (note.t === "tag") lines?.tag(note.id, note.lines, note.ask);
    else if (note.t === "line") lines?.translated(note.id, note.text, note.from, note.at);
    else if (note.t === "none") lines?.translated(note.id, null, "");
    else {
      const before = this.offer;
      this.offer = note.on ? { share: note.share } : null;
      if (this.offer && !before) {
        this.#tell();
        if (!this.choice.told && lines) {
          lines.addLine("system", translateText("hello"));
          this.#keep({ told: true });
        }
      }
      this.#draw();
    }
  }
  set(change: Partial<TranslateChoice>): void {
    this.#keep(change);
    this.#draw();
    clearTimeout(this.#timer);
    this.#timer = setTimeout(() => {
      if (this.offer) this.#tell();
    }, SET_DELAY_MS);
  }
  share(on: boolean): void {
    if (this.offer) this.#send({ op: "share", on });
  }
  ask(id: number): void {
    if (!this.choice.agreed) this.#keep({ agreed: true });
    this.#send({ op: "ask", id });
  }
  #keep(change: Partial<TranslateChoice>): void {
    Object.assign(this.choice, change);
    saveChoice(this.choice);
  }
  #tell(): void {
    this.#send({ op: "set", lang: currentLanguage().code, on: this.choice.on, skip: this.choice.skip });
  }
  #send(payload: unknown): void {
    this.send(writeTranslate(payload));
  }
}
