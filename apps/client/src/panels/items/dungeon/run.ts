import type { NpcAct } from "./acts.js";

export type SignKind = "out" | "front" | "together" | "light";
export type MarkKind = "flame" | "brand" | "shield" | "strong" | "frenzy" | "dim" | "soul";
export type PartySize = "duo" | "party" | "raid";

export interface SignInfo {
  id: number;
  kind: SignKind;
  x: number;
  y: number;
  radius: number;
  facing: number;
  angle: number;
  follows: number;
  on: number[];
  startedAt: number;
  hitAt: number;
  until: number;
  bossId: number;
  move: string;
  share: boolean;
}

export interface Sign extends SignInfo {
  blownAt: number;
  judged: boolean;
  cancelled: boolean;
  hit: number[];
}

export interface Boss {
  objectId: number;
  key: string;
  hp: number;
  maxHp: number;
  phase: number;
  phases: number[];
  startedAt: number;
  enrageAt: number;
  enraged: boolean;
  state: "fighting" | "reset" | "dead";
}

export interface Cast {
  objectId: number;
  move: string;
  startedAt: number;
  endsAt: number;
  interruptible: boolean;
  target: number;
}

export interface Gate {
  id: string;
  open: boolean;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  z: number;
}

export interface ItemCount {
  id: number;
  count: number;
}

export interface Thing {
  id: string;
  kind: string;
  x: number;
  y: number;
  z: number;
  radius: number;
  state: string;
  usable: boolean;
  endsAt: number;
  turn: number;
  model: number;
  castMs: number;
  by: number;
  boss?: string;
  since?: number;
  items?: ItemCount[];
  speed?: number;
}

export interface Mark {
  objectId: number;
  kind: MarkKind;
  id: number;
  endsAt: number;
  hitsLeft: number;
  need: number;
  healed: number;
  percent: number;
  radius: number;
}

export interface RunPlayer {
  objectId: number;
  name: string;
  classId: number;
  level: number;
  online: boolean;
  dead: boolean;
}

export interface OfferMember {
  objectId: number;
  name: string;
  classId: number;
  level: number;
  ready: boolean | null;
  reason: string;
}

export interface Breath {
  left: number;
  max: number;
}

export interface Leaving {
  endsAt: number;
  why: string;
}

export interface RunPoint {
  id: string;
  x: number;
  y: number;
  radius: number;
  open: boolean;
}

export interface RunState {
  startedAt: number;
  closesAt: number;
  players: RunPlayer[];
  count: number;
  point: string;
  points: RunPoint[];
  done: string[];
  bosses: Boss[];
  gates: Gate[];
  objects: Thing[];
  marks: Mark[];
  signs: SignInfo[];
  casts: Cast[];
  breath: Breath | null;
  potionReadyAt: number;
  leaving: Leaving | null;
  acts: { objectId: number; act: NpcAct }[];
  moments: { id: string; at: number }[];
  using: { id: string; by: number; startedAt: number; endsAt: number }[];
}

export interface Chest {
  boss: string;
  place: { x: number; y: number };
  gold: number;
  items: ItemCount[];
  seals: number;
  first: boolean;
  already: boolean;
  nextUtc: number;
  reason: string;
  full: boolean;
  light: boolean;
  opened: boolean;
}

export interface PartyScore {
  objectId: number;
  name: string;
  classId: number;
  damage: number;
  healed: number;
  hits: number;
  souls: number;
  stops: number;
  flames: number;
  raised: number;
  deaths: number;
}

export interface RunResult {
  ms: number;
  best: number;
  record: boolean;
  rank: number;
  size: PartySize;
  serverFirst: boolean;
  counts: boolean;
  why: string;
  deaths: number;
  players: number;
  party: PartyScore[];
  chests: Record<string, number>;
}

export interface RecordRow {
  ms: number;
  names: string[];
  utc: number;
}

export type RecordTable = Record<PartySize, RecordRow[]>;

export interface TraderOffer {
  id: string;
  cost: number;
  kind: "materials" | "weapon" | "light";
  items: ItemCount[];
  choose: boolean;
  had: boolean;
}

export interface DungeonHello {
  map: number;
  minLevel: number;
  adviceMin: number;
  adviceMax: number;
  recordMaxLevel: number;
  maxPlayers: number;
  entrance: { map: number; x: number; y: number; radius: number };
  bosses: string[];
  kinds: { id: number; key: string; model: number; scale: number; level: number; boss: boolean; elite: boolean }[];
  beaten: string[];
  seals: number;
  titles: string[];
  light: boolean;
  showLight: boolean;
  showTitle: boolean;
  againAfterRun: boolean;
  chests: Record<string, number>;
}

export type DungeonMsg = { now: number } & (
  | { t: "hello"; hello: DungeonHello }
  | { t: "closed" }
  | { t: "room"; endsAt: number }
  | { t: "near"; players: { objectId: number; name: string; classId: number; level: number }[] }
  | { t: "clock"; c: number }
  | { t: "offer"; id: number; endsAt: number; leader: number; members: OfferMember[] }
  | { t: "offerEnd"; id: number; why: string }
  | { t: "refused"; op: string; why: string; readyAt: number }
  | { t: "invite"; open: boolean; inside: number }
  | { t: "left"; why: string }
  | { t: "state"; state: RunState }
  | { t: "players"; players: RunPlayer[]; count: number }
  | { t: "point"; id: string }
  | { t: "gate"; gate: Gate }
  | { t: "object"; object: Thing }
  | { t: "mark"; mark: Mark }
  | { t: "markEnd"; objectId: number; kind: MarkKind; id: number; why: string }
  | { t: "breath"; breath: Breath }
  | { t: "run"; startedAt: number }
  | { t: "leaving"; leaving: Leaving | null }
  | { t: "sign"; sign: SignInfo }
  | { t: "signEnd"; id: number; cancelled: boolean; hit: number[]; inside: number }
  | { t: "boss"; boss: Boss }
  | { t: "cast"; cast: Cast }
  | { t: "castEnd"; objectId: number; move: string; interrupted: boolean }
  | { t: "act"; objectIds: number[]; act: NpcAct | null }
  | { t: "rise"; objectIds: number[]; endsAt: number; x: number; y: number }
  | { t: "using"; using: { id: string; by: number; startedAt: number; endsAt: number } }
  | { t: "usingEnd"; id: string; by: number; done: boolean; why: string }
  | {
      t: "moment";
      id: string;
      at: number;
      ms: number;
      objectId: number;
      place: { x: number; y: number } | null;
      facing: number | null;
    }
  | { t: "pulse"; bossId: number; percent: number }
  | { t: "say"; key: string; args: Record<string, string | number> }
  | { t: "death"; breath: Breath | null; wait: boolean; point: string }
  | { t: "wait"; on: boolean }
  | { t: "potion"; readyAt: number }
  | { t: "chest"; chest: Chest }
  | { t: "result"; result: RunResult }
  | { t: "records"; week: RecordTable; all: RecordTable }
  | { t: "seals"; count: number; add: number }
  | { t: "trader"; seals: number; offers: TraderOffer[] }
  | { t: "traded"; offer: string; items: ItemCount[]; seals: number }
  | { t: "look"; objectId: number; light: boolean; title: string }
  | { t: "gm"; lines: string[] }
);

export type DungeonMsgOf<T extends DungeonMsg["t"]> = Extract<DungeonMsg, { t: T }>;

export interface DungeonClock {
  local(at: number): number;
  due(at: number): number;
}

export type Advice = { what: "out" | "front" | "together" | "here"; sign: Sign };

export const isHeldSign = (sign: { kind: SignKind; share: boolean }): boolean =>
  sign.kind === "light" || (sign.kind === "together" && !sign.share);

export function signCovers(sign: Sign, x: number, y: number, extra = 0): boolean {
  const dx = x - sign.x;
  const dy = y - sign.y;
  if (Math.hypot(dx, dy) > sign.radius + extra) return false;
  if (sign.kind !== "front") return true;
  const angle = Math.atan2(dy, dx) - sign.facing;
  return Math.abs(Math.atan2(Math.sin(angle), Math.cos(angle))) <= sign.angle / 2;
}

export class DungeonRun {
  clock: DungeonClock;
  inside = false;
  startedAt = 0;
  closesAt = 0;
  count = 1;
  point = "";
  points: RunPoint[] = [];
  players: RunPlayer[] = [];
  done: string[] = [];
  bosses = new Map<number, Boss>();
  casts = new Map<number, Cast>();
  signs = new Map<number, Sign>();
  gates = new Map<string, Gate>();
  things = new Map<string, Thing>();
  marks = new Map<string, Mark>();
  breath: Breath | null = null;
  leaving: Leaving | null = null;
  waiting = false;
  potionReadyAt = 0;
  chest: Chest | null = null;
  result: RunResult | null = null;

  constructor(clock: DungeonClock) {
    this.clock = clock;
  }

  clear(): void {
    this.inside = this.waiting = false;
    this.startedAt = this.closesAt = this.potionReadyAt = 0;
    this.point = "";
    this.points = [];
    this.players = [];
    this.done = [];
    for (const map of [this.bosses, this.casts, this.signs, this.gates, this.things, this.marks]) map.clear();
    this.breath = this.leaving = this.chest = this.result = null;
  }

  get boss(): Boss | null {
    for (const boss of this.bosses.values()) if (boss.state === "fighting") return boss;
    return null;
  }

  receive(msg: DungeonMsg, now: number): void {
    switch (msg.t) {
      case "state": {
        const state = msg.state;
        const blown = [...this.signs.values()].filter((sign) => sign.blownAt < 1 / 0);
        this.clear();
        this.inside = true;
        ({
          startedAt: this.startedAt,
          closesAt: this.closesAt,
          count: this.count,
          point: this.point,
          points: this.points,
          players: this.players,
          done: this.done,
          breath: this.breath,
          leaving: this.leaving,
          potionReadyAt: this.potionReadyAt,
        } = state);
        for (const boss of state.bosses) this.bosses.set(boss.objectId, boss);
        for (const cast of state.casts) this.casts.set(cast.objectId, cast);
        for (const sign of state.signs) this.#lay(sign);
        for (const sign of blown) this.signs.set(sign.id, sign);
        for (const gate of state.gates) this.gates.set(gate.id, gate);
        for (const thing of state.objects) this.things.set(thing.id, thing);
        for (const mark of state.marks) this.marks.set(markKey(mark), mark);
        break;
      }
      case "players":
        this.players = msg.players;
        this.count = msg.count;
        break;
      case "point":
        this.point = msg.id;
        for (const point of this.points) if (point.id === msg.id) point.open = true;
        break;
      case "gate":
        this.gates.set(msg.gate.id, msg.gate);
        break;
      case "object":
        this.things.set(msg.object.id, msg.object);
        break;
      case "mark":
        this.marks.set(markKey(msg.mark), msg.mark);
        break;
      case "markEnd":
        this.marks.delete(markKey(msg));
        break;
      case "breath":
        this.breath = msg.breath;
        break;
      case "run":
        this.startedAt = msg.startedAt;
        break;
      case "leaving":
        this.leaving = msg.leaving;
        break;
      case "sign":
        this.#lay(msg.sign);
        break;
      case "signEnd": {
        const sign = this.signs.get(msg.id);
        if (sign) Object.assign(sign, { blownAt: Math.min(sign.blownAt, now), judged: true, cancelled: msg.cancelled, hit: msg.hit });
        break;
      }
      case "boss":
        if (msg.boss.state === "fighting") {
          this.bosses.set(msg.boss.objectId, msg.boss);
          break;
        }
        this.bosses.delete(msg.boss.objectId);
        this.casts.delete(msg.boss.objectId);
        if (msg.boss.state === "dead" && !this.done.includes(msg.boss.key)) this.done = [...this.done, msg.boss.key];
        this.breath = null;
        this.waiting = false;
        for (const [id, sign] of this.signs)
          if (sign.bossId === msg.boss.objectId && sign.blownAt === 1 / 0) this.signs.delete(id);
        break;
      case "cast":
        this.casts.set(msg.cast.objectId, msg.cast);
        break;
      case "castEnd":
        this.casts.delete(msg.objectId);
        break;
      case "death":
        if (msg.breath) this.breath = msg.breath;
        this.waiting = msg.wait;
        break;
      case "wait":
        this.waiting = msg.on;
        break;
      case "potion":
        this.potionReadyAt = msg.readyAt;
        break;
      case "chest":
        this.chest = msg.chest;
        break;
      case "result":
        this.result = msg.result;
        break;
      case "left":
        this.clear();
    }
  }

  #lay(sign: SignInfo): void {
    this.signs.set(sign.id, { ...sign, blownAt: 1 / 0, judged: false, cancelled: false, hit: [] });
  }

  tidy(now: number, struck?: (sign: Sign) => void): void {
    for (const [id, sign] of this.signs) {
      if (sign.blownAt === 1 / 0 && !isHeldSign(sign) && now >= this.clock.due(sign.hitAt)) {
        sign.blownAt = now;
        struck?.(sign);
      }
      const gone = this.clock.local(sign.until || sign.hitAt) + 1500;
      if (now > (sign.blownAt < 1 / 0 ? sign.blownAt + 650 : gone)) this.signs.delete(id);
    }
    for (const [id, cast] of this.casts) if (now > this.clock.local(cast.endsAt) + 600) this.casts.delete(id);
  }

  get threat(): boolean {
    for (const sign of this.signs.values()) if (sign.blownAt === 1 / 0 && !sign.cancelled) return true;
    return false;
  }

  marksOf(objectId: number): Mark[] {
    return [...this.marks.values()].filter((mark) => mark.objectId === objectId);
  }

  flameOf(objectId: number): Mark | undefined {
    return this.marks.get(`flame ${objectId}`);
  }

  advice(me: { x: number; y: number }, now: number): Advice | null {
    let best: { advice: Advice; weight: number } | null = null;
    const offer = (weight: number, advice: Advice): void => {
      if (!best || weight > best.weight) best = { advice, weight };
    };
    for (const sign of this.signs.values()) {
      if (sign.blownAt < 1 / 0) continue;
      const left = this.clock.due(sign.hitAt) - now;
      const covers = signCovers(sign, me.x, me.y);
      if ((sign.kind === "out" || sign.kind === "front") && left > -300 && covers)
        offer(100 - left / 1e3, { what: sign.kind, sign });
      else if (sign.kind === "together" && sign.share && left > -300)
        offer(80, { what: covers ? "here" : "together", sign });
    }
    return (best as { advice: Advice; weight: number } | null)?.advice ?? null;
  }
}

export const markKey = (mark: { kind: string; objectId: number }): string => `${mark.kind} ${mark.objectId}`;
