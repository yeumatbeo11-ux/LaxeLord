import type { Camera, Vector3 } from "three";
import type { Frame } from "@laxelore/protocol/framing.js";
import { button, closeButton, el, setText, setVar, stopButton } from "../ui/dom.js";
import { dataText, namespace } from "../i18n/i18n.js";
import { viewportSize } from "../ui/size.js";
import { GATES, gateFront } from "../game/shift.js";
import { gateTexts, wayTexts } from "../data/gate-texts.js";
import { closedGateName, closedGates, createRegionMap, lockedText } from "../hud/world/gates-region.js";

const guideText = namespace("guide", wayTexts as Record<string, string>);

const GUIDE_REACH = 60;
const GUIDE_UP = 10.5;
const SIGN_MAX_Y = 0.72;
const CLOSED_REACH = 45;
const CLOSED_UP = 20;

interface Way {
  map: number;
  to: number;
  at: number[];
}

export interface SignScene {
  camera: Camera & { position: Vector3 };
  toScene(p: { x: number; y: number; z: number }, out: Vector3): Vector3;
}

export class GuideSign {
  scene: SignScene;
  mapName: (mapId: number) => string | undefined;
  el = Object.assign(document.createElement("div"), { className: "gh-sign", hidden: true });
  text = "";

  constructor(scene: SignScene, mapName: (mapId: number) => string | undefined) {
    this.scene = scene;
    this.mapName = mapName;
  }

  frame(mapId: number, me: { x: number; y: number } | null | undefined): void {
    const near = (reach: number) => (way: Way) => {
      const front = gateFront(way as never);
      return way.map === mapId && Math.hypot(me!.x / 25 - front.x, me!.y / 25 - front.y) < reach;
    };
    const closed = me && (closedGates as Way[]).find(near(CLOSED_REACH));
    const way = closed ?? (me && (GATES as Way[]).find(near(GUIDE_REACH)));
    const up = closed ? CLOSED_UP : GUIDE_UP;
    const { camera } = this.scene;
    const at = (extra: number) => {
      const front = gateFront(way as never, extra);
      return this.scene.toScene(
        { x: front.x * 25, y: front.y * 25, z: (way!.at[1]! + up) * 25 },
        camera.position.clone(),
      );
    };
    const behind = !!way && camera.position.clone().sub(at(0)).dot(at(1).sub(at(0))) < 0;
    const p = way && at(0).project(camera);
    this.el.hidden = !p || behind || p.z > 1 || Math.abs(p.x) > 0.95 || p.y < -0.92;
    if (this.el.hidden || !way || !p) return;
    const text =
      guideText("wayTo", { map: closed ? closedGateName(closed as never) : (this.mapName(way.to) ?? "") }) +
      (closed ? `\n${lockedText()}` : "");
    if (text !== this.text) {
      this.el.textContent = this.text = text;
      this.el.classList.toggle("is-shut", !!closed);
    }
    const { width, height } = viewportSize();
    this.el.style.transform = `translate(${(((p.x + 1) / 2) * width).toFixed(1)}px, ${(((1 - Math.min(p.y, SIGN_MAX_Y)) / 2) * height).toFixed(1)}px) translate(-50%, -100%)`;
  }
}

const GATE_FRAME = 310000;
const JSON_AT = 12;

function decodeGates({ id, body }: Frame): GateNews | null {
  if (id !== 310000 || body.byteLength <= JSON_AT) return null;
  try {
    return JSON.parse(new TextDecoder().decode(body.subarray(JSON_AT))) as GateNews;
  } catch {
    return null;
  }
}

function travelMessage(to: number): Frame {
  const body = new Uint8Array(16);
  const view = new DataView(body.buffer);
  view.setUint32(0, body.byteLength + 4, true);
  view.setUint32(JSON_AT, to, true);
  return { id: GATE_FRAME, body };
}

const gatesText = namespace("gates", gateTexts as Record<string, string>);

export interface Gate {
  map: number;
  name: string;
  warning?: string;
  at: number[];
  radius: number;
  price: number;
  minLevel: number;
}

interface GuideQuest {
  id: number;
  level: number;
  title: string;
  goal: string;
  start: number;
  end: number;
  exp: number;
  money: number;
  after?: number;
  do: "kill" | "collect" | "findGates";
  count: number;
  need: [number, number][];
  offer: string;
  progress: string;
  complete: string;
}

interface GatesState {
  gates: Gate[];
  found: number[];
  free?: [number, number][];
  open?: [number, number][];
  unlocked?: boolean;
  range?: number;
  quests?: GuideQuest[];
}

type GateNews =
  | ({ t: "state" } & GatesState)
  | { t: "found"; map: number }
  | { t: "cast"; who: number; map: number; ms: number }
  | { t: "stop"; who: number; why: string }
  | { t: "leave"; who: number; x: number; y: number }
  | { t: "arrive"; who: number; face: number }
  | { t: "refused"; why: string };

const localGate = (gate: Gate): Gate => ({
  ...gate,
  name: dataText(`gate.${gate.map}.name`, gate.name),
  ...(gate.warning && { warning: dataText(`gate.${gate.map}.warning`, gate.warning) }),
});

const hasPair = (pairs: [number, number][] | undefined, a: number, b: number): boolean =>
  pairs?.some(([x, y]) => (x === a && y === b) || (x === b && y === a)) === true;

export type Closed = "gold" | "level" | "unknown" | "locked" | null;

export interface GateWay {
  gate: Gate;
  price: number;
  closed: Closed;
}

class GatesModel {
  state: GatesState | null = null;

  on(mapId: number): Gate | undefined {
    return this.state?.gates.find((g) => g.map === mapId);
  }

  found(mapId: number): boolean {
    return this.state?.found.includes(mapId) === true;
  }

  isFree(a: number, b: number): boolean {
    return hasPair(this.state?.free, a, b);
  }

  isOpen(a: number, b: number): boolean {
    return hasPair(this.state?.open, a, b);
  }

  ways(here: number, self: { level: number; money: number }): GateWay[] {
    return (this.state?.gates ?? [])
      .filter((g) => g.map !== here)
      .map((gate) => {
        if (this.isFree(here, gate.map)) return { gate, price: 0, closed: null };
        if (this.isOpen(here, gate.map))
          return { gate, price: gate.price, closed: self.money < gate.price ? "gold" : null };
        const closed: Closed = this.state!.unlocked
          ? this.found(gate.map)
            ? self.level < gate.minLevel
              ? "level"
              : self.money < gate.price
                ? "gold"
                : null
            : "unknown"
          : "locked";
        return { gate, price: gate.price, closed };
      });
  }

  shines(here: number): boolean {
    return this.found(here) && this.ways(here, { level: Infinity, money: Infinity }).some((w) => !w.closed);
  }

  marks(): { mapId: number; x: number; y: number; kind: string; label: string }[] {
    return (this.state?.gates ?? [])
      .filter((g) => this.found(g.map))
      .map((g) => ({ mapId: g.map, x: g.at[0]!, y: g.at[1]!, kind: "portal", label: gatesText("title") }));
  }
}

const QUEST_KINDS: Record<string, number> = { kill: 1400, collect: 1600, findGates: 4900 };

function guideQuests(quests: GuideQuest[], itemName: (id: number) => string | undefined) {
  return {
    quests: quests.map((q) => ({
      id: q.id,
      level: q.level,
      title: q.title,
      goal: q.goal,
      start: q.start,
      end: q.end,
      reward: { exp: q.exp, money: q.money },
      ...(q.after && { after: q.after }),
      what: QUEST_KINDS[q.do],
      need: q.do === "findGates" ? [[1, q.count]] : q.need,
      ...(q.do === "collect" && { bring: q.need }),
      names: Object.fromEntries(
        q.need.flatMap(([id]) => {
          const name = q.do === "collect" ? itemName(id) : undefined;
          return name ? [[id, name]] : [];
        }),
      ),
    })),
    story: Object.fromEntries(quests.map((q) => [q.id, [q.offer, q.progress, q.progress, q.complete]])),
  };
}

const refusedText = (why: string): string => gatesText(why in gateTexts ? why : "closed");

const STOP_TEXTS: Record<string, string> = { hit: "wasHit", moved: "moved", busy: "letsGo", stopped: "stopped" };
const STOP_KEYS = ["far", "here", "closed", "locked", "unknown", "level", "gold", "wait"];

const stopText = (why: string): string =>
  why === "dead" ? "" : why in STOP_TEXTS ? gatesText(STOP_TEXTS[why]!) : STOP_KEYS.includes(why) ? gatesText(why) : gatesText("letsGo");

const closedNote = (closed: Closed): string =>
  closed === "unknown" ? gatesText("notFound") : closed === "locked" ? gatesText("isClosed") : "";

interface GatesViewOwner {
  ways(): GateWay[];
  here(): { map: number; name: string };
  other(): { map: number; name: string };
  self(): { level: number; money: number };
  unlocked(): boolean;
  travel(to: number): void;
  approach(): void;
  stop(): void;
}

class GatesView {
  o: GatesViewOwner;
  window: HTMLElement;
  sign: HTMLButtonElement;
  bar: HTMLDivElement;
  body = el("div", "lw-body");
  foot = el("div", "lw-foot");
  barText = el("strong");
  barLine = el("div", "cr-bar", { attrs: { role: "progressbar" } }, el("i"));
  to = 0;

  constructor(o: GatesViewOwner) {
    this.o = o;
    const close = closeButton("lw-close is-corner", gatesText("close"), () => this.close());
    this.window = el(
      "section",
      "lx-panel lw-window gt-window",
      { hidden: true, attrs: { role: "dialog", "aria-label": gatesText("title") } },
      el("h2", "lx-plate", {}, gatesText("title")),
      close,
      this.body,
      this.foot,
    );
    this.sign = el(
      "button",
      "gt-sign",
      { type: "button", hidden: true, onclick: () => o.approach() },
      el("b", "", {}, gatesText("title")),
    );
    this.bar = el(
      "div",
      "cr-gather is-cast gt-bar",
      { hidden: true, attrs: { role: "status" } },
      el("div", "cr-gather-words", {}, this.barText),
      this.barLine,
      stopButton(gatesText("stay"), () => o.stop()),
    );
  }

  get isOpen(): boolean {
    return !this.window.hidden;
  }

  open(): void {
    this.window.hidden = false;
    const open = this.o.ways().filter((w) => !w.closed);
    this.to = open.length === 1 ? open[0]!.gate.map : 0;
    this.render();
  }

  close(): void {
    this.window.hidden = true;
  }

  changed(): void {
    if (this.isOpen) this.render();
  }

  render(): void {
    const { o } = this;
    const ways = o.ways();
    const self = o.self();
    const chosen = ways.find((w) => w.gate.map === this.to);
    const pick = (map: number) => {
      if (ways.some((w) => w.gate.map === map)) {
        this.to = map;
        this.render();
      }
    };
    const choice = ({ gate, price, closed }: GateWay) => {
      const note = [gate.minLevel > 1 && gatesText("minLevel", { level: gate.minLevel }), closedNote(closed)]
        .filter(Boolean)
        .join(" · ");
      return el(
        "button",
        `lw-choice gt-way${closed ? " is-closed" : ""}`,
        {
          type: "button",
          disabled: closed === "unknown" || closed === "locked",
          onclick: () => pick(gate.map),
          attrs: { "aria-current": String(gate.map === this.to), "data-map": String(gate.map) },
        },
        el("i", "gt-rune", { attrs: { "aria-hidden": "true" } }),
        el("span", "", {}, gate.name, note && el("em", "", {}, note)),
        el("small", price ? "" : "is-free", {}, price ? gatesText("price", { n: price }) : gatesText("free")),
      );
    };
    const someLocked = ways.some((w) => w.closed === "locked");
    const region = createRegionMap(
      [
        { ...o.here(), state: "here" },
        { ...o.other(), state: "land" },
        ...ways.map(({ gate, closed }) => ({
          map: gate.map,
          name: gate.name,
          state: closed === "unknown" || closed === "locked" ? "closed" : "open",
        })),
      ] as never,
      pick,
      this.to,
    );
    this.body.replaceChildren(
      region,
      el(
        "div",
        "lw-people",
        {},
        el("p", "lw-count", {}, gatesText("where", { place: o.here().name })),
        ...ways.map(choice),
        someLocked ? el("p", "gt-note", {}, gatesText("help")) : "",
        chosen?.gate.warning ? el("p", "gt-warning", { attrs: { role: "alert" } }, chosen.gate.warning) : "",
        el("p", "lw-purse", {}, el("i", "lw-coin"), gatesText("price", { n: self.money })),
      ),
    );
    const travel = button(
      chosen?.price ? gatesText("travelFor", { n: chosen.price }) : gatesText("travel"),
      "is-main",
      () => {
        if (chosen) {
          this.close();
          o.travel(chosen.gate.map);
        }
      },
    );
    travel.disabled = !chosen || !!chosen.closed;
    const error =
      chosen?.closed === "gold"
        ? gatesText("gold")
        : chosen?.closed === "level"
          ? gatesText("needLevel", { level: chosen.gate.minLevel })
          : "";
    this.foot.replaceChildren(error ? el("p", "lx-error", {}, error) : "", travel);
  }

  place(at: { x: number; y: number } | null, lit: boolean): void {
    this.sign.hidden = !at;
    if (at) {
      this.sign.classList.toggle("is-lit", lit);
      this.sign.style.transform = `translate(${at.x.toFixed(1)}px, ${at.y.toFixed(1)}px) translate(-50%, -100%)`;
    }
  }

  casting(place: string | null, f = 0): void {
    this.bar.hidden = place === null;
    if (place !== null) {
      setText(this.barText, gatesText("going", { place }));
      setVar(this.barLine, "--f", Math.min(1, f).toFixed(3));
      this.barLine.setAttribute("aria-label", this.barText.textContent!);
      this.barLine.setAttribute("aria-valuenow", String(Math.round(Math.min(1, f) * 100)));
    }
  }
}

const SOUNDS = { cast: 15801, leave: 15806, arrive: 17039, found: 17036 };
const MAINLAND = 40002;
const TILE = 25;
const SIGN_UP = 120;
const HEAR_RANGE = 900;
const STAY_MARGIN = 0.7;
const AFTER_FIGHT_MS = 5000;
/** The server's word on a journey comes within this time. */
const ANSWER_MS = 3000;

interface GateScene {
  show(gate: Gate | null, shines: boolean): void;
  cast(who: number, ms: number, now: number): void;
  stop(who: number, now: number): void;
  burst(x: number, y: number, now: number): void;
  clear(): void;
  dispose(): void;
}

interface GameScene extends SignScene {
  groundHeight(x: number, y: number): number;
}

interface GatesEntity {
  pos: { x: number; y: number };
  hp: number;
  anim?: string;
  dead?: boolean;
}

export interface GatesOwner {
  send(frame: Frame): void;
  world: {
    model: { mapId: number; self?: { level?: number; money?: number }; mapName(mapId: number): string } | null | undefined;
    addQuests(quests: unknown[], story: Record<string, string[]>): void;
  };
  game: {
    sim(): { self?: { id: number } | null; entity(id: number): GatesEntity | undefined } | null | undefined;
    ui: { toast(text: string): void };
    scene?: GameScene | null;
    face?: (who: number, angle: number) => void;
    sound?: (id: number) => void;
  };
  itemName(id: number): string | undefined;
  say(text: string): void;
  walkTo(to: { x: number; y: number }, radius: number, then: () => void): void;
  makeWay?: () => boolean;
}

export class Gates {
  o: GatesOwner;
  model = new GatesModel();
  view: GatesView;
  #scene: GateScene | null = null;
  #loading = false;
  #shown = false;
  #disposed = false;
  #trip: { to: string; since: number; ms: number } | null = null;
  #asked = -Infinity;
  #arrivedHidden = false;
  #inside: boolean | null = null;
  #insideMap = 0;
  #auto: "due" | "made" | null = null;
  #hp = 0;
  #fightAt = -Infinity;

  constructor(o: GatesOwner) {
    this.o = o;
    this.view = new GatesView({
      ways: () => this.model.ways(this.#mapId, this.#self),
      here: () => ({ map: this.#mapId, name: this.#gate?.name ?? "" }),
      other: () => ({ map: MAINLAND, name: o.world.model!.mapName(MAINLAND) }),
      self: () => this.#self,
      unlocked: () => this.model.state?.unlocked === true,
      travel: (to) => {
        this.#asked = performance.now();
        o.send(travelMessage(to));
      },
      approach: () => this.use(),
      stop: () => o.send(travelMessage(0)),
    });
  }

  get #mapId(): number {
    return this.o.world.model?.mapId ?? 0;
  }

  get #gate(): Gate | undefined {
    return this.model.on(this.#mapId);
  }

  get #self(): { level: number; money: number } {
    const { level = 0, money = 0 } = this.o.world.model?.self ?? {};
    return { level, money };
  }

  #pos(id?: number): { x: number; y: number } | undefined {
    const sim = this.o.game.sim();
    const who = id ?? sim?.self?.id;
    return who === undefined ? undefined : sim?.entity(who)?.pos;
  }

  get distance(): number {
    const gate = this.#gate;
    const me = this.#pos();
    return gate && me ? Math.hypot(me.x - gate.at[0]! * TILE, me.y - gate.at[1]! * TILE) : Infinity;
  }

  get near(): boolean {
    return !this.#trip && this.distance <= (this.model.state?.range ?? 0) * TILE;
  }

  marks() {
    return this.model.marks();
  }

  use(): void {
    const gate = this.#gate;
    if (!gate || this.#trip || !this.#shown) return;
    if (this.near) this.view.open();
    else
      this.o.walkTo({ x: gate.at[0]! * TILE, y: gate.at[1]! * TILE }, gate.radius * TILE * 0.7, () => {
        if (this.near && !this.view.isOpen && this.#auto !== "made") this.view.open();
      });
  }

  /** Opens the window at this destination for auto-run; paying is left to the player. */
  offer(to: number): boolean {
    if (!this.near || !this.#shown) return false;
    // Not opened by the gate itself, so a blow does not close it.
    this.#auto = null;
    this.view.open();
    this.view.to = to;
    this.view.changed();
    return true;
  }

  get offered(): boolean {
    return this.view.isOpen || this.#trip !== null || performance.now() - this.#asked < ANSWER_MS;
  }

  /** Why no gate leads to that map now, in the words of the gates. */
  whyClosed(to: number): string {
    const closed = this.model.ways(this.#mapId, this.#self).find((way) => way.gate.map === to)?.closed;
    return closed ? gatesText(closed) : (closedGates as Way[]).some((gate) => gate.to === to) ? lockedText() : "";
  }

  receive(frame: Frame, now = performance.now()): void {
    const news = decodeGates(frame);
    if (news) this.#handle(news, now);
  }

  #handle(news: GateNews, now: number): void {
    const mine = "who" in news && news.who === this.o.game.sim()?.self?.id;
    switch (news.t) {
      case "state":
        this.model.state = { ...news, gates: news.gates.map(localGate) };
        if (news.quests) {
          const { quests, story } = guideQuests(news.quests, this.o.itemName);
          this.o.world.addQuests(quests, story);
        }
        this.view.changed();
        this.#showScene();
        this.#loadScene();
        break;
      case "found": {
        const text = gatesText("found", { place: this.model.on(news.map)?.name ?? gatesText("thisLand") });
        this.#sound(SOUNDS.found);
        this.o.game.ui.toast(text);
        this.o.say(text);
        break;
      }
      case "cast":
        if (mine) {
          this.#trip = { to: this.model.on(news.map)?.name ?? "", since: now, ms: news.ms };
          this.view.close();
        }
        this.#soundNear(SOUNDS.cast, news.who);
        this.#scene?.cast(news.who, news.ms, now);
        break;
      case "stop":
        this.#scene?.stop(news.who, now);
        if (mine) {
          this.#trip = null;
          this.#asked = -Infinity;
          this.view.casting(null);
          const text = stopText(news.why);
          if (text) this.o.game.ui.toast(text);
        }
        break;
      case "leave":
        this.#soundNear(SOUNDS.leave, news.who);
        this.#scene?.stop(news.who, now);
        this.#scene?.burst(news.x, news.y, now);
        if (mine) {
          this.#trip = null;
          this.view.casting(null);
        }
        break;
      case "arrive":
        this.o.game.face?.(news.who, (news.face * Math.PI) / 180);
        if (mine && !this.#shown) this.#arrivedHidden = true;
        else this.#arrive(news.who, now);
        break;
      case "refused":
        this.#asked = -Infinity;
        this.o.game.ui.toast(refusedText(news.why));
        this.view.changed();
    }
  }

  #arrive(who: number | undefined, now: number): void {
    const at = this.#pos(who);
    if (at) {
      this.#scene?.burst(at.x, at.y, now);
      this.#soundNear(SOUNDS.arrive, who);
    }
  }

  #sound(id: number): void {
    this.o.game.sound?.(id);
  }

  #soundNear(id: number, who: number | undefined): void {
    const at = this.#pos(who);
    const me = this.#pos();
    if (at && me && Math.hypot(at.x - me.x, at.y - me.y) < HEAR_RANGE) this.#sound(id);
  }

  show(visible: boolean): void {
    this.#shown = visible;
    this.#inside = null;
    this.#auto = null;
    this.#hp = 0;
    if (visible) {
      this.#showScene();
      this.#loadScene();
      if (this.#arrivedHidden) {
        this.#arrivedHidden = false;
        this.#arrive(undefined, performance.now());
      }
    } else {
      this.#trip = null;
      this.view.close();
      this.view.casting(null);
      this.view.place(null, false);
      this.#scene?.clear();
      this.#scene?.show(null, false);
    }
  }

  frame(now: number): void {
    if (!this.model.state) return;
    this.#autoOpen(now);
    if (this.view.isOpen && !this.near) this.view.close();
    if (this.#trip) this.view.casting(this.#trip.to, (now - this.#trip.since) / this.#trip.ms);
    this.view.place(this.#signAt(), this.model.shines(this.#mapId));
  }

  #autoOpen(now: number): void {
    const gate = this.#gate;
    const { distance } = this;
    const sim = this.o.game.sim();
    const self = sim?.self ? sim.entity(sim.self.id) : undefined;
    const hurt = self !== undefined && self.hp < this.#hp;
    this.#hp = self?.hp ?? 0;
    if (hurt || self?.anim === "attack" || self?.anim === "skill") this.#fightAt = now;
    if (!this.#shown || !gate || distance === Infinity) {
      this.#inside = null;
      this.#auto = null;
      return;
    }
    if (gate.map !== this.#insideMap) {
      this.#insideMap = gate.map;
      this.#inside = null;
      this.#auto = null;
    }
    if (hurt && this.#auto === "made") this.view.close();
    const was = this.#inside;
    const inside = distance <= (gate.radius + (was ? STAY_MARGIN : 0)) * TILE;
    this.#inside = inside;
    if (was !== null && was !== inside) {
      this.#auto = inside ? "due" : null;
      if (!inside) this.view.close();
    }
    if (this.#auto === "due") {
      if (!this.near || this.view.isOpen) this.#auto = null;
      else if (!(self?.dead || now - this.#fightAt < AFTER_FIGHT_MS || this.o.makeWay?.() === false)) {
        this.#auto = "made";
        this.view.open();
      }
    }
  }

  #signAt(): { x: number; y: number } | null {
    const gate = this.#gate;
    const { scene } = this.o.game;
    if (!gate || !scene || this.#trip || this.distance > 1125) return null;
    const x = gate.at[0]! * TILE;
    const y = gate.at[1]! * TILE;
    const p = scene
      .toScene({ x, y, z: scene.groundHeight(x, y) + SIGN_UP }, scene.camera.position.clone())
      .project(scene.camera);
    return p.z > 1 || Math.abs(p.x) > 0.95 || Math.abs(p.y) > 0.95
      ? null
      : { x: ((p.x + 1) / 2) * viewportSize().width, y: ((1 - p.y) / 2) * viewportSize().height };
  }

  #showScene(): void {
    this.#scene?.show(this.#shown ? (this.#gate ?? null) : null, this.model.shines(this.#mapId));
  }

  #loadScene(): void {
    const { scene } = this.o.game;
    if (this.#scene || this.#loading || !scene || !this.#shown || !this.#gate) return;
    this.#loading = true;
    import("../props/gate-scene.js")
      .then(({ GateScene }) => {
        if (this.#disposed) return;
        this.#scene = new GateScene(scene as never) as unknown as GateScene;
        this.#showScene();
      })
      .catch((error: unknown) => {
        this.#loading = false;
        console.warn("no light on the gate", error);
      });
  }

  dispose(): void {
    this.#disposed = true;
    this.show(false);
    this.#scene?.dispose();
    this.#scene = null;
  }
}
