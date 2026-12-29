import type { Frame } from "@laxelore/protocol/framing.js";
import { el } from "../ui/dom.js";
import { clearBlockedAreas, setOwnMonsters } from "../data/own.js";
import { PORTAL_SPOT, PortalTrigger, portalApproach, setPortalSelf } from "../engine/rift-portal.js";
import { MODEL_TEMPLATES } from "../data/boss-moves.js";
import { cryptLabel, cryptText } from "../props/crypt/texts.js";
import { clearCryptbreakers, markCryptbreaker, refreshCryptbreakers, setTitleRefresh } from "../ui/name-title.js";
import { lootText } from "../hud/loot/words.js";
import {
  ServerClock,
  decodeCryptMessage,
  encodeCryptMessage,
  type CryptHello,
  type CryptKind,
  type CryptMessage,
} from "./crypt-protocol.js";

const TILE = 25;
const CRYPT_MEMORY = "laxelore.crypt";
const TITLE_CHECK_MS = 400;
const CLOCK_SLOW_MS = 15000;
const CLOCK_FAST_COUNT = 5;
const CLOCK_FAST_MS = 600;
const NO_EFFECTS: never[] = [];

interface Point {
  x: number;
  y: number;
}

interface CryptStageView {
  readonly asks: boolean;
  openEntrance(): void;
  effects(now: number): unknown[];
  cancel(): boolean;
}

interface CryptStage {
  readonly view: CryptStageView;
  readonly waits: boolean;
  readonly run: { readonly inside: boolean };
  show(visible: boolean): void;
  receive(message: CryptMessage, now: number): void;
  frame(now: number, me: Point): void;
  nearest(me: Point): { far: number } | null;
  gold(me: Point): ((p: unknown) => boolean) | null;
  use(me: Point): void;
  marks(mapId: number): MapMark[];
  dispose(): void;
}

export interface MapMark {
  mapId: number;
  x: number;
  y: number;
  kind: string;
  label: string;
}

interface SimEntity {
  hp?: number;
  anim?: string;
  dead?: boolean;
}

export interface CryptOwner {
  send(frame: Frame): void;
  game: {
    sim(): { self?: { id: number } | null; entity(id: number): SimEntity | undefined } | null | undefined;
    data: { monster(id: number): { height: number } | undefined };
    ui: { toast(text: string): void };
  };
  map(mapId: number): { name: string; gates: unknown[] } | undefined;
  mapId(): number;
  makeWay(): boolean;
  walkTo(to: Point, radius: number, then: () => void): void;
}

export class Crypt {
  o: CryptOwner;
  window = el("section", "lx-panel lw-window crypt-window", {
    hidden: true,
    attrs: { role: "dialog", "aria-label": cryptText("ui.title") },
  });
  el = el("div", "dg", { hidden: true });
  clock = new ServerClock();
  hello: CryptHello | null = null;
  extras: unknown[] = [];
  #stage: CryptStage | null = null;
  #loading = false;
  #waiting: CryptMessage[] = [];
  #greeted = false;
  #nextTitles = 0;
  #light = false;
  #mapNamed = false;
  #clockAsks = 0;
  #nextClock = Infinity;
  #shown = false;
  #me: Point = { x: 0, y: 0 };
  #closed = false;
  #portal = new PortalTrigger();
  #openWhenLoaded = false;

  constructor(o: CryptOwner) {
    this.o = o;
  }

  mount(root: HTMLElement): void {
    root.append(this.el);
  }

  begin(): void {
    this.end();
    this.#greeted = this.#mapNamed = false;
    setTitleRefresh(() => this.send({ op: "look", light: this.#light, title: false }));
    try {
      const kinds: unknown = JSON.parse(localStorage.getItem(CRYPT_MEMORY) ?? "[]");
      if (Array.isArray(kinds)) this.#remember(kinds as CryptKind[]);
    } catch {}
  }

  end(): void {
    this.#stage?.dispose();
    this.#stage = null;
    this.#loading = false;
    this.#waiting = [];
    this.hello = null;
    this.#clockAsks = 0;
    this.#nextClock = Infinity;
    this.#closed = this.#openWhenLoaded = false;
    this.#portal.forget();
    setPortalSelf(null);
    this.window.hidden = true;
    this.window.replaceChildren();
    this.el.replaceChildren();
    this.clock.clear();
    setOwnMonsters([]);
    clearBlockedAreas();
    clearCryptbreakers();
    setTitleRefresh(null);
  }

  show(visible: boolean): void {
    this.#shown = visible;
    this.el.hidden = !visible;
    if (visible && !this.#greeted) {
      this.#greeted = true;
      this.send({ op: "hello", v: 1 });
    }
    if (!visible) {
      this.window.hidden = true;
      this.#openWhenLoaded = false;
      this.#portal.forget();
      setPortalSelf(null);
    }
    this.#stage?.show(visible);
  }

  get asks(): boolean {
    return this.#stage?.view.asks ?? false;
  }

  get waits(): boolean {
    return this.#stage?.waits ?? false;
  }

  send(message: unknown): void {
    this.o.send(encodeCryptMessage(message));
  }

  receive(frame: Frame, now = performance.now()): boolean {
    const m = decodeCryptMessage(frame);
    if (!m) return false;
    this.clock.heard(m.now, now);
    if (m.t === "closed") {
      this.#closed = true;
      this.hello = null;
      return true;
    }
    if (m.t === "clock") {
      this.clock.answered(m.c, m.now, now);
      return true;
    }
    if (m.t === "hello") {
      this.hello = m.hello;
      this.#closed = false;
      this.#light = m.hello.showLight;
      this.#remember(m.hello.kinds);
      try {
        localStorage.setItem(CRYPT_MEMORY, JSON.stringify(m.hello.kinds));
      } catch {}
    }
    if (m.t === "state") {
      this.#clockAsks = 0;
      this.#nextClock = now;
    }
    if (m.t === "result" && this.hello) Object.assign(this.hello.chests, m.result.chests);
    if (m.t === "look") {
      markCryptbreaker(m.objectId, m.title !== "");
      if (m.objectId === this.o.game.sim()?.self?.id) this.#light = m.light;
    }
    if (this.#stage) this.#stage.receive(m, now);
    else if (m.t !== "hello") {
      if (m.t === "state") this.#waiting = this.#waiting.filter((w) => w.t !== "state");
      this.#waiting.push(m);
      if (m.t !== "seals" && m.t !== "look") this.#load();
    }
    return true;
  }

  #remember(kinds: CryptKind[]): void {
    setOwnMonsters(
      kinds.map((k) => {
        const like = Math.floor((k.model - 51000000) / 10);
        const monster = this.o.game.data.monster(like);
        const voice = (MODEL_TEMPLATES as Record<number, number | undefined>)[k.model];
        return {
          templateId: k.id,
          name: cryptLabel("kind", k.key) || k.key,
          level: k.level,
          modelId: k.model,
          scale: k.scale,
          height: monster && monster.height > 20 ? monster.height : 66,
          like,
          strong: k.elite,
          ...(voice && { voice }),
        };
      }) as never,
    );
  }

  #load(): void {
    if (this.#stage || this.#loading) return;
    this.#loading = true;
    import("../panels/items/dungeon/stage.js")
      .then(({ Stage }) => {
        if (!this.#loading) return;
        this.#stage = new Stage(this as never) as unknown as CryptStage;
        this.#stage.show(this.#shown);
        for (const m of this.#waiting.splice(0)) this.#stage.receive(m, performance.now());
        if (this.#openWhenLoaded) {
          this.#openWhenLoaded = false;
          this.#openEntrance();
        }
      })
      .catch((error: unknown) => {
        console.warn("no dungeon", error);
      })
      .finally(() => {
        this.#loading = false;
      });
  }

  frame(now: number, me: Point | null | undefined): void {
    if (!me) return;
    this.#me.x = me.x;
    this.#me.y = me.y;
    if (now >= this.#nextTitles) {
      this.#nextTitles = now + TITLE_CHECK_MS;
      const sim = this.o.game.sim();
      if (sim?.self) refreshCryptbreakers((id: number) => sim.entity(id) !== undefined, sim.self.id);
    }
    if (this.#shown) this.#portalStep(now, me);
    if (!this.hello) return;
    const { entrance, map } = this.hello;
    const info = this.#mapNamed ? undefined : this.o.map(map);
    if (info) {
      this.#mapNamed = true;
      info.name = cryptText("ui.title");
      info.gates = [];
    }
    if (!this.#stage && this.o.mapId() === entrance.map && Math.hypot(me.x - entrance.x, me.y - entrance.y) < 1125)
      this.#load();
    if (now >= this.#nextClock) {
      this.send({ op: "clock", c: this.clock.ask(now) });
      this.#nextClock = now + (++this.#clockAsks < CLOCK_FAST_COUNT ? CLOCK_FAST_MS : CLOCK_SLOW_MS);
    }
    this.#stage?.frame(now, me);
  }

  #portalStep(now: number, me: Point): void {
    const atPortal = (this.hello?.entrance.map === 40002 || this.#closed) && this.o.mapId() === 40002;
    const sim = this.o.game.sim();
    const self = sim?.self;
    setPortalSelf(atPortal ? me : null);
    const step = this.#portal.step(
      now,
      atPortal ? me : null,
      self ? sim!.entity(self.id) : undefined,
      () => this.#closed || !this.window.hidden || this.o.makeWay(),
    );
    this.#atPortal = atPortal && this.#portal.inside;
    if (step === "out") {
      this.close();
      this.#openWhenLoaded = false;
    }
    if (step === "in") this.#openEntrance();
  }

  #atPortal = false;

  #openEntrance(): void {
    if (this.#closed) this.o.game.ui.toast(cryptText("ui.closed"));
    else if (this.window.hidden) {
      if (this.#stage) this.#stage.view.openEntrance();
      else {
        this.#openWhenLoaded = true;
        this.#load();
      }
    }
  }

  tap(): void {
    if (this.#atPortal) this.#openEntrance();
    else if (this.hello && this.hello.entrance.map !== 40002) this.use();
    else
      this.o.walkTo(portalApproach(this.#me), TILE, () => {
        if (this.#atPortal) this.#openEntrance();
      });
  }

  get distance(): number {
    return this.#atPortal
      ? Math.hypot(this.#me.x - PORTAL_SPOT.x, this.#me.y - PORTAL_SPOT.y)
      : (this.#stage?.nearest(this.#me)?.far ?? Infinity);
  }

  get gold(): ((p: unknown) => boolean) | null {
    return this.#atPortal ? null : (this.#stage?.gold(this.#me) ?? null);
  }

  use(): void {
    if (this.#atPortal) this.#openEntrance();
    else this.#stage?.use(this.#me);
  }

  effects(now: number): unknown[] {
    return this.#stage?.run.inside ? this.#stage.view.effects(now) : NO_EFFECTS;
  }

  get inside(): boolean {
    return this.#stage?.run.inside === true;
  }

  close(): void {
    this.window.hidden = true;
  }

  cancel(): boolean {
    return this.#stage?.view.cancel() ?? false;
  }

  marks(): MapMark[] {
    if (!this.hello) return [];
    const { entrance, map } = this.hello;
    const spot = entrance.map === 40002 ? PORTAL_SPOT : entrance;
    const outside: MapMark[] = [
      { mapId: entrance.map, x: spot.x / TILE, y: spot.y / TILE, kind: "portal", label: cryptText("ui.title") },
    ];
    return this.#stage?.run.inside ? this.#stage.marks(map) : outside;
  }
}

export interface CryptExtraStage {
  readonly run: { things: Map<string, { id: string; kind: string; state: string; usable: boolean; x: number; y: number; radius: number }> };
  readonly d: { send(message: unknown): void };
  retune(): void;
}

interface Moments {
  receive(m: CryptMessage, now: number): void;
  frame(now: number, me: Point): void;
  show(visible: boolean): void;
  dispose(): void;
  music?(now: number): unknown;
  enters?(p: unknown): boolean;
  nearest?(p: Point): unknown;
  holds?(): boolean;
}

export function cryptMoments(stage: CryptExtraStage) {
  let moments: Moments | null = null;
  let gone = false;
  let shown = false;
  const waiting: [CryptMessage, number][] = [];
  import("../props/crypt/moments.js").then(
    ({ Moments }) => {
      if (gone) return;
      moments = new Moments(stage as never) as unknown as Moments;
      for (const [m, at] of waiting.splice(0)) moments.receive(m, at);
      moments.show(shown);
      stage.retune();
    },
    (error: unknown) => console.warn("crypt: no moments", error),
  );
  return {
    receive(m: CryptMessage, at: number): void {
      if (moments) moments.receive(m, at);
      else waiting.push([m, at]);
    },
    frame(now: number, me: Point): void {
      moments?.frame(now, me);
    },
    music: (now: number) => moments?.music?.(now) ?? null,
    enters: (p: unknown) => moments?.enters?.(p) ?? false,
    draws: (name: string) => name === "west-bars",
    owns: (kind: string) => kind === "slip",
    nearest: (p: Point) => moments?.nearest?.(p) ?? null,
    holds: () => moments?.holds?.() ?? false,
    show(visible: boolean): void {
      shown = visible;
      moments?.show(visible);
    },
    dispose(): void {
      gone = true;
      moments?.dispose();
    },
  };
}

const THING_KINDS = new Set(["urn", "winch", "cage"]);

interface Things {
  receive(m: CryptMessage, now: number): void;
  frame(now: number, me: Point): void;
  nearest(p: Point): unknown;
  show(visible: boolean): void;
  state(): void;
  dispose(): void;
}

export function cryptThings(stage: CryptExtraStage) {
  let things: Things | null = null;
  let loading = false;
  let gone = false;
  let shown = false;
  const load = () => {
    if (loading || gone) return;
    loading = true;
    import("../props/crypt/things.js")
      .then((m) => {
        if (gone) return;
        things = new m.Things(stage as never) as unknown as Things;
        things.show(shown);
        things.state();
      })
      .catch((error: unknown) => {
        loading = false;
        console.warn("crypt: no things", error);
      });
  };
  return {
    receive(m: CryptMessage, at: number): void {
      if (m.t === "state" && m.state.objects.some((o) => THING_KINDS.has(o.kind))) load();
      things?.receive(m, at);
    },
    frame(now: number, me: Point): void {
      things?.frame(now, me);
    },
    owns: (kind: string) => THING_KINDS.has(kind),
    nearest: (p: Point) => things?.nearest(p) ?? null,
    show(visible: boolean): void {
      shown = visible;
      things?.show(visible);
    },
    dispose(): void {
      gone = true;
      things?.dispose();
      things = null;
    },
  };
}

export function cryptChestNearby(stage: CryptExtraStage) {
  return {
    nearest(p: Point) {
      for (const thing of stage.run.things.values()) {
        const far = Math.hypot(p.x - thing.x, p.y - thing.y);
        if (thing.kind === "chest" && thing.state === "open" && thing.usable && far <= thing.radius)
          return {
            far,
            at: thing,
            text: lootText("take"),
            use: () => {
              stage.d.send({ op: "use", id: thing.id });
            },
          };
      }
      return null;
    },
    receive() {},
    frame() {},
    show() {},
    dispose() {},
  };
}

interface Chests {
  receive(m: CryptMessage, now: number): void;
  frame(now: number, me: Point): void;
  nearest(p: Point): unknown;
  show(visible: boolean): void;
  readonly busy: boolean;
  readonly unopened: boolean;
  dispose(): void;
}

export function cryptChests(stage: CryptExtraStage) {
  let chests: Chests | null = null;
  let loading = false;
  let gone = false;
  let shown = false;
  const load = () => {
    if (loading || gone) return;
    loading = true;
    import("../props/crypt/chests.js")
      .then((m) => {
        if (gone) return;
        chests = new m.Chests(stage as never) as unknown as Chests;
        chests.show(shown);
      })
      .catch((error: unknown) => {
        loading = false;
        console.warn("crypt: no chest", error);
      });
  };
  return {
    receive(m: CryptMessage, at: number): void {
      if (
        m.t === "state"
          ? m.state.objects.some((o) => o.kind === "chest") || m.state.bosses.some((b) => b.state === "fighting")
          : m.t === "boss" || (m.t === "object" && m.object.kind === "chest")
      )
        load();
      chests?.receive(m, at);
    },
    frame(now: number, me: Point): void {
      chests?.frame(now, me);
    },
    owns: (kind: string) => kind === "chest",
    nearest: (p: Point) => chests?.nearest(p) ?? null,
    holds: () => chests?.busy ?? false,
    unopened: () => (chests ? chests.unopened : null),
    show(visible: boolean): void {
      shown = visible;
      chests?.show(visible);
    },
    dispose(): void {
      gone = true;
      chests?.dispose();
      chests = null;
    },
  };
}
