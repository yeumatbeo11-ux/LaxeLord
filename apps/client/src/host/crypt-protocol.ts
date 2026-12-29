import type { Frame } from "@laxelore/protocol/framing.js";

const SAMPLE_KEEP_MS = 90000;
const HEARD_MERGE_MS = 30000;
const LEAD_FLOOR_MS = 180;
const LEAD_MAX_MS = 350;

interface ClockSample {
  offset: number;
  trip: number;
  at: number;
}

interface HeardSample {
  offset: number;
  at: number;
}

export class ServerClock {
  #samples: ClockSample[] = [];
  #heard: HeardSample[] = [];
  #asked = new Map<number, number>();
  #next = 1;

  clear(): void {
    this.#samples = [];
    this.#asked.clear();
    this.#heard = [];
  }

  heard(serverNow: number, localNow: number): void {
    if (!(serverNow > 0)) return;
    const last = this.#heard.at(-1);
    if (last && localNow - last.at < HEARD_MERGE_MS) last.offset = Math.min(last.offset, localNow - serverNow);
    else
      this.#heard = [
        ...this.#heard.filter((s) => localNow - s.at < SAMPLE_KEEP_MS),
        { offset: localNow - serverNow, at: localNow },
      ];
  }

  ask(localNow: number): number {
    this.#asked.set(this.#next, localNow);
    return this.#next++;
  }

  answered(id: number, serverNow: number, localNow: number): void {
    const sentAt = this.#asked.get(id);
    if (sentAt === undefined || !(serverNow > 0)) return;
    this.#asked.delete(id);
    const trip = localNow - sentAt;
    this.#samples = [
      ...this.#samples.filter((s) => localNow - s.at < SAMPLE_KEEP_MS),
      { offset: sentAt + trip / 2 - serverNow, trip, at: localNow },
    ].slice(-12);
  }

  get #best(): ClockSample | null {
    return this.#samples.reduce<ClockSample | null>((best, s) => (!best || s.trip < best.trip ? s : best), null);
  }

  get trip(): number {
    return this.#best?.trip ?? 0;
  }

  get samples(): number {
    return this.#samples.length;
  }

  local(serverTime: number): number {
    const heard = this.#heard.reduce((min, s) => Math.min(min, s.offset), Infinity);
    const offset = Math.min(this.#best?.offset ?? Infinity, heard);
    return serverTime + (offset < Infinity ? offset : 0);
  }

  due(serverTime: number): number {
    return this.local(serverTime) - Math.min(LEAD_MAX_MS, Math.max(0, this.trip / 2 - LEAD_FLOOR_MS));
  }
}

export const CRYPT_FRAME = 48440;
const JSON_AT = 12;

type Json = Record<string, unknown>;

const isObject = (v: unknown): v is Json => typeof v == "object" && !!v && !Array.isArray(v);
const obj = (v: unknown): Json => (isObject(v) ? v : {});
const num = (v: unknown, fallback = 0): number => (typeof v == "number" && Number.isFinite(v) ? v : fallback);
const str = (v: unknown, max = 60): string =>
  typeof v == "string"
    ? v.replace(/[\u0000-\u001f\u007f-\u009f\u200e\u200f\u2028-\u202e\u2066-\u2069]+/g, "").slice(0, max)
    : "";
const list = <T>(v: unknown, map: (o: Json) => T | null): T[] =>
  Array.isArray(v)
    ? v
        .slice(0, 300)
        .filter(isObject)
        .map(map)
        .filter((x): x is T => x !== null)
    : [];
const numbers = (v: unknown): number[] =>
  Array.isArray(v) ? v.filter((x): x is number => typeof x == "number").slice(0, 60) : [];
const strings = (v: unknown): string[] =>
  Array.isArray(v)
    ? v
        .slice(0, 60)
        .map((x) => str(x))
        .filter(Boolean)
    : [];
const oneOf = <T extends string>(v: unknown, of: readonly T[]): T | null => (of.includes(v as T) ? (v as T) : null);

const SIGN_KINDS = ["out", "front", "together", "light"] as const;
const MARK_KINDS = ["flame", "brand", "shield", "strong", "frenzy", "dim", "soul"] as const;
const RESULT_SIZES = ["duo", "party", "raid"] as const;
const OFFER_KINDS = ["materials", "weapon", "light"] as const;
const ACTS = ["eat", "dig", "pray", "sleep", "guard", "talk"] as const;

export type SignKind = (typeof SIGN_KINDS)[number];
export type MarkKind = (typeof MARK_KINDS)[number];
export type ResultSize = (typeof RESULT_SIZES)[number];
export type OfferKind = (typeof OFFER_KINDS)[number];
export type CryptAct = (typeof ACTS)[number];

export interface CryptSign {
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

function sign(o: Json): CryptSign | null {
  const kind = oneOf(o.kind, SIGN_KINDS);
  return (
    kind && {
      id: num(o.id),
      kind,
      x: num(o.x),
      y: num(o.y),
      radius: num(o.radius, 87.5),
      facing: num(o.facing),
      angle: num(o.angle, (Math.PI * 2) / 3),
      follows: num(o.follows),
      on: numbers(o.on),
      startedAt: num(o.startedAt),
      hitAt: num(o.hitAt),
      until: num(o.until),
      bossId: num(o.bossId),
      move: str(o.move),
      share: o.share === true,
    }
  );
}

export interface CryptBoss {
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

const boss = (o: Json): CryptBoss => ({
  objectId: num(o.objectId),
  key: str(o.key),
  hp: num(o.hp),
  maxHp: Math.max(1, num(o.maxHp, 1)),
  phase: num(o.phase, 1),
  phases: numbers(o.phases),
  startedAt: num(o.startedAt),
  enrageAt: num(o.enrageAt),
  enraged: o.enraged === true,
  state: oneOf(o.state, ["fighting", "reset", "dead"] as const) ?? "fighting",
});

export interface CryptCast {
  objectId: number;
  move: string;
  startedAt: number;
  endsAt: number;
  interruptible: boolean;
  target: number;
}

const cast = (o: Json): CryptCast => ({
  objectId: num(o.objectId),
  move: str(o.move),
  startedAt: num(o.startedAt),
  endsAt: num(o.endsAt),
  interruptible: o.interruptible === true,
  target: num(o.target),
});

export interface CryptGate {
  id: string;
  open: boolean;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  z: number;
}

const gate = (o: Json): CryptGate => ({
  id: str(o.id),
  open: o.open === true,
  x1: num(o.x1),
  y1: num(o.y1),
  x2: num(o.x2),
  y2: num(o.y2),
  z: num(o.z),
});

export interface CryptItem {
  id: number;
  count: number;
}

export interface CryptObject {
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
  items?: CryptItem[];
  speed?: number;
}

function object(o: Json): CryptObject | null {
  const kind = str(o.kind);
  const id = str(o.id);
  return kind && id
    ? {
        id,
        kind,
        x: num(o.x),
        y: num(o.y),
        z: num(o.z),
        radius: num(o.radius, 60),
        state: str(o.state) || "idle",
        usable: o.usable === true,
        endsAt: num(o.endsAt),
        turn: num(o.turn),
        model: num(o.model),
        castMs: num(o.castMs),
        by: num(o.by),
        ...(kind === "chest" && { boss: str(o.boss), since: num(o.since), items: list(o.items, item) }),
        ...(kind === "orb" && { since: num(o.since), speed: num(o.speed) }),
      }
    : null;
}

export interface CryptUsing {
  id: string;
  by: number;
  startedAt: number;
  endsAt: number;
}

const using = (o: Json): CryptUsing => ({
  id: str(o.id),
  by: num(o.by),
  startedAt: num(o.startedAt),
  endsAt: num(o.endsAt),
});

export interface CryptMark {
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

function mark(o: Json): CryptMark | null {
  const kind = oneOf(o.kind, MARK_KINDS);
  return (
    kind && {
      objectId: num(o.objectId),
      kind,
      id: num(o.id),
      endsAt: num(o.endsAt),
      hitsLeft: num(o.hitsLeft),
      need: num(o.need),
      healed: num(o.healed),
      percent: num(o.percent),
      radius: num(o.radius),
    }
  );
}

export interface CryptPlayer {
  objectId: number;
  name: string;
  classId: number;
  level: number;
  online: boolean;
  dead: boolean;
}

const player = (o: Json): CryptPlayer => ({
  objectId: num(o.objectId),
  name: str(o.name),
  classId: num(o.classId),
  level: num(o.level),
  online: o.online !== false,
  dead: o.dead === true,
});

export interface CryptMember {
  objectId: number;
  name: string;
  classId: number;
  level: number;
  ready: boolean | null;
  reason: string;
}

const member = (o: Json): CryptMember => ({
  objectId: num(o.objectId),
  name: str(o.name),
  classId: num(o.classId),
  level: num(o.level),
  ready: typeof o.ready == "boolean" ? o.ready : null,
  reason: str(o.reason),
});

export interface CryptBreath {
  left: number;
  max: number;
}

const breath = (v: unknown): CryptBreath | null => (isObject(v) ? { left: num(v.left), max: num(v.max) } : null);

const item = (o: Json): CryptItem => ({ id: num(o.id), count: num(o.count, 1) });

export interface CryptRecord {
  ms: number;
  names: string[];
  utc: number;
}

export interface CryptRecords {
  duo: CryptRecord[];
  party: CryptRecord[];
  raid: CryptRecord[];
}

const record = (o: Json): CryptRecord => ({ ms: num(o.ms), names: strings(o.names), utc: num(o.utc) });
const records = (v: unknown): CryptRecords => ({
  duo: list(obj(v).duo, record),
  party: list(obj(v).party, record),
  raid: list(obj(v).raid, record),
});

export interface CryptScore {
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

const score = (o: Json): CryptScore => ({
  objectId: num(o.objectId),
  name: str(o.name),
  classId: num(o.classId),
  damage: num(o.damage, -1),
  healed: num(o.healed, -1),
  hits: num(o.hits, -1),
  souls: num(o.souls, -1),
  stops: num(o.stops, -1),
  flames: num(o.flames, -1),
  raised: num(o.raised, -1),
  deaths: num(o.deaths, -1),
});

export interface CryptLeaving {
  endsAt: number;
  why: string;
}

const leaving = (v: unknown): CryptLeaving | null =>
  isObject(v) && num(v.endsAt) > 0 ? { endsAt: num(v.endsAt), why: str(v.why) } : null;

const numberMap = (v: unknown): Record<string, number> =>
  Object.fromEntries(Object.entries(obj(v)).map(([k, x]) => [k, num(x)]));

export interface CryptKind {
  id: number;
  key: string;
  model: number;
  scale: number;
  level: number;
  boss: boolean;
  elite: boolean;
}

export interface CryptHello {
  map: number;
  minLevel: number;
  adviceMin: number;
  adviceMax: number;
  recordMaxLevel: number;
  maxPlayers: number;
  entrance: { map: number; x: number; y: number; radius: number };
  bosses: string[];
  kinds: CryptKind[];
  beaten: string[];
  seals: number;
  titles: string[];
  light: boolean;
  showLight: boolean;
  showTitle: boolean;
  againAfterRun: boolean;
  chests: Record<string, number>;
}

function hello(o: Json): CryptHello | null {
  const crypt = Array.isArray(o.dungeons) ? o.dungeons.filter(isObject).find((d) => d.id === "crypt") : undefined;
  if (!crypt) return null;
  const entrance = obj(crypt.entrance);
  return {
    map: num(crypt.map),
    minLevel: num(crypt.minLevel),
    adviceMin: num(crypt.adviceMin),
    adviceMax: num(crypt.adviceMax),
    recordMaxLevel: num(crypt.recordMaxLevel),
    maxPlayers: num(crypt.maxPlayers, 8),
    entrance: { map: num(entrance.map), x: num(entrance.x), y: num(entrance.y), radius: num(entrance.radius, 100) },
    bosses: list(crypt.bosses, (b) => ({ key: str(b.key), order: num(b.order) }))
      .sort((a, b) => a.order - b.order)
      .map((b) => b.key),
    kinds: list(o.kinds, (k) => ({
      id: num(k.id),
      key: str(k.key),
      model: num(k.model),
      scale: num(k.scale, 1),
      level: num(k.level, 1),
      boss: k.boss === true,
      elite: k.elite === true,
    })),
    beaten: strings(o.beaten),
    seals: num(o.seals),
    titles: strings(o.titles),
    light: o.light === true,
    showLight: o.showLight === true,
    showTitle: o.showTitle === true,
    againAfterRun: crypt.chestAgain === "run",
    chests: numberMap(o.chests),
  };
}

function sayArgs(v: unknown): Record<string, string | number> {
  const out: Record<string, string | number> = {};
  for (const [k, x] of Object.entries(obj(v)))
    if (typeof x == "number") out[k] = x;
    else if (typeof x == "string") out[k] = str(x);
  return out;
}

export interface CryptPoint {
  id: string;
  x: number;
  y: number;
  radius: number;
  open: boolean;
}

export interface CryptState {
  startedAt: number;
  closesAt: number;
  players: CryptPlayer[];
  count: number;
  point: string;
  points: CryptPoint[];
  done: string[];
  bosses: CryptBoss[];
  gates: CryptGate[];
  objects: CryptObject[];
  marks: CryptMark[];
  signs: CryptSign[];
  casts: CryptCast[];
  breath: CryptBreath | null;
  potionReadyAt: number;
  leaving: CryptLeaving | null;
  acts: { objectId: number; act: CryptAct }[];
  moments: { id: string; at: number }[];
  using: CryptUsing[];
}

export interface CryptChest {
  boss: string;
  place: { x: number; y: number };
  gold: number;
  items: CryptItem[];
  seals: number;
  first: boolean;
  already: boolean;
  nextUtc: number;
  reason: string;
  full: boolean;
  light: boolean;
  opened: boolean;
}

export interface CryptResult {
  ms: number;
  best: number;
  record: boolean;
  rank: number;
  size: ResultSize;
  serverFirst: boolean;
  counts: boolean;
  why: string;
  deaths: number;
  players: number;
  party: CryptScore[];
  chests: Record<string, number>;
}

export interface CryptOffer {
  id: string;
  cost: number;
  kind: OfferKind;
  items: CryptItem[];
  choose: boolean;
  had: boolean;
}

type At = { now: number };

export type CryptMessage = At &
  (
    | { t: "hello"; hello: CryptHello }
    | { t: "closed" }
    | { t: "room"; endsAt: number }
    | { t: "near"; players: { objectId: number; name: string; classId: number; level: number }[] }
    | { t: "clock"; c: number }
    | { t: "offer"; id: number; endsAt: number; leader: number; members: CryptMember[] }
    | { t: "offerEnd"; id: number; why: string }
    | { t: "refused"; op: string; why: string; readyAt: number }
    | { t: "invite"; open: boolean; inside: number }
    | { t: "left"; why: string }
    | { t: "state"; state: CryptState }
    | { t: "players"; players: CryptPlayer[]; count: number }
    | { t: "point"; id: string }
    | { t: "gate"; gate: CryptGate }
    | { t: "object"; object: CryptObject }
    | { t: "mark"; mark: CryptMark }
    | { t: "markEnd"; objectId: number; kind: MarkKind; id: number; why: string }
    | { t: "breath"; breath: CryptBreath }
    | { t: "run"; startedAt: number }
    | { t: "leaving"; leaving: CryptLeaving | null }
    | { t: "sign"; sign: CryptSign }
    | { t: "signEnd"; id: number; cancelled: boolean; hit: number[]; inside: number }
    | { t: "boss"; boss: CryptBoss }
    | { t: "cast"; cast: CryptCast }
    | { t: "castEnd"; objectId: number; move: string; interrupted: boolean }
    | { t: "act"; objectIds: number[]; act: CryptAct | null }
    | { t: "rise"; objectIds: number[]; endsAt: number; x: number; y: number }
    | { t: "using"; using: CryptUsing }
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
    | { t: "death"; breath: CryptBreath | null; wait: boolean; point: string }
    | { t: "wait"; on: boolean }
    | { t: "potion"; readyAt: number }
    | { t: "chest"; chest: CryptChest }
    | { t: "result"; result: CryptResult }
    | { t: "records"; week: CryptRecords; all: CryptRecords }
    | { t: "seals"; count: number; add: number }
    | { t: "trader"; seals: number; offers: CryptOffer[] }
    | { t: "traded"; offer: string; items: CryptItem[]; seals: number }
    | { t: "look"; objectId: number; light: boolean; title: string }
    | { t: "gm"; lines: string[] }
  );

export function decodeCryptMessage({ id, body }: Frame): CryptMessage | null {
  if (id !== 48440 || body.byteLength <= JSON_AT) return null;
  let json: unknown;
  try {
    json = JSON.parse(new TextDecoder().decode(body.subarray(JSON_AT)));
  } catch {
    return null;
  }
  return isObject(json) ? decodeJson(json) : null;
}

function decodeJson(o: Json): CryptMessage | null {
  const now = num(o.now);
  const id = num(o.id);
  const objectId = num(o.objectId);
  const why = str(o.why);
  switch (o.t) {
    case "hello": {
      const h = hello(o);
      return h && { t: "hello", now, hello: h };
    }
    case "closed":
      return { t: "closed", now };
    case "room":
      return { t: "room", now, endsAt: num(o.endsAt) };
    case "near":
      return {
        t: "near",
        now,
        players: list(o.players, (p) => {
          const name = str(p.name);
          return name ? { objectId: num(p.objectId), name, classId: num(p.classId), level: num(p.level) } : null;
        }).slice(0, 12),
      };
    case "clock":
      return { t: "clock", now, c: num(o.c) };
    case "offer":
      return {
        t: "offer",
        now,
        id,
        endsAt: num(o.endsAt),
        leader: num(o.leader),
        members: list(o.members, member).slice(0, 8),
      };
    case "offerEnd":
      return { t: "offerEnd", now, id, why };
    case "refused":
      return { t: "refused", now, op: str(o.op), why, readyAt: num(o.readyAt) };
    case "invite":
      return { t: "invite", now, open: o.open === true, inside: num(o.inside) };
    case "left":
      return { t: "left", now, why };
    case "state":
      return {
        t: "state",
        now,
        state: {
          startedAt: num(o.startedAt),
          closesAt: num(o.closesAt),
          players: list(o.players, player),
          count: num(o.count, 1),
          point: str(o.point),
          points: list(o.points, (p) => ({
            id: str(p.id),
            x: num(p.x),
            y: num(p.y),
            radius: num(p.radius),
            open: p.open === true,
          })),
          done: strings(o.done),
          bosses: list(o.bosses, boss),
          gates: list(o.gates, gate),
          objects: list(o.objects, object),
          marks: list(o.marks, mark),
          signs: list(o.signs, sign),
          casts: list(o.casts, cast),
          breath: breath(o.breath),
          potionReadyAt: num(o.potionReadyAt),
          leaving: leaving(o.leaving),
          acts: list(o.acts, (a) => {
            const act = oneOf(a.act, ACTS);
            return act && { objectId: num(a.objectId), act };
          }),
          moments: list(o.moments, (m) => ({ id: str(m.id), at: num(m.at) })),
          using: list(o.using, using),
        },
      };
    case "players":
      return { t: "players", now, players: list(o.players, player), count: num(o.count, 1) };
    case "point":
      return { t: "point", now, id: str(o.id) };
    case "gate":
      return { t: "gate", now, gate: gate(o) };
    case "object": {
      const x = object(o);
      return x && { t: "object", now, object: x };
    }
    case "mark": {
      const x = mark(o);
      return x && { t: "mark", now, mark: x };
    }
    case "markEnd": {
      const kind = oneOf(o.kind, MARK_KINDS);
      return kind && { t: "markEnd", now, objectId, kind, id, why };
    }
    case "breath":
      return { t: "breath", now, breath: { left: num(o.left), max: num(o.max) } };
    case "run":
      return { t: "run", now, startedAt: num(o.startedAt) };
    case "leaving":
      return { t: "leaving", now, leaving: leaving(o) };
    case "sign": {
      const x = sign(o);
      return x && { t: "sign", now, sign: x };
    }
    case "signEnd":
      return { t: "signEnd", now, id, cancelled: o.cancelled === true, hit: numbers(o.hit), inside: num(o.inside) };
    case "boss":
      return { t: "boss", now, boss: boss(o) };
    case "cast":
      return { t: "cast", now, cast: cast(o) };
    case "castEnd":
      return { t: "castEnd", now, objectId, move: str(o.move), interrupted: o.interrupted === true };
    case "act":
      return { t: "act", now, objectIds: numbers(o.objectIds), act: oneOf(o.act, ACTS) };
    case "rise":
      return { t: "rise", now, objectIds: numbers(o.objectIds), endsAt: num(o.endsAt), x: num(o.x), y: num(o.y) };
    case "using":
      return { t: "using", now, using: using(o) };
    case "usingEnd":
      return { t: "usingEnd", now, id: str(o.id), by: num(o.by), done: o.done === true, why };
    case "moment":
      return {
        t: "moment",
        now,
        id: str(o.id),
        at: num(o.at),
        ms: num(o.ms),
        objectId,
        place: typeof o.x == "number" && typeof o.y == "number" ? { x: num(o.x), y: num(o.y) } : null,
        facing: typeof o.facing == "number" ? num(o.facing) : null,
      };
    case "pulse":
      return { t: "pulse", now, bossId: num(o.bossId), percent: num(o.percent) };
    case "say":
      return { t: "say", now, key: str(o.key), args: sayArgs(o.args) };
    case "death":
      return { t: "death", now, breath: breath(o.breath), wait: o.wait === true, point: str(o.point) };
    case "wait":
      return { t: "wait", now, on: o.on === true };
    case "potion":
      return { t: "potion", now, readyAt: num(o.readyAt) };
    case "chest": {
      const place = obj(o.place);
      return {
        t: "chest",
        now,
        chest: {
          boss: str(o.boss),
          place: { x: num(place.x), y: num(place.y) },
          gold: num(o.gold),
          items: list(o.items, item),
          seals: num(o.seals),
          first: o.first === true,
          already: o.already === true,
          nextUtc: num(o.nextUtc),
          reason: str(o.reason),
          full: o.full === true,
          light: o.light === true,
          opened: o.opened === true,
        },
      };
    }
    case "result":
      return {
        t: "result",
        now,
        result: {
          ms: num(o.ms),
          best: num(obj(o.best).ms),
          record: o.record === true,
          rank: num(o.rank),
          size: oneOf(o.class, RESULT_SIZES) ?? "party",
          serverFirst: o.serverFirst === true,
          counts: o.counts !== false,
          why,
          deaths: num(o.deaths),
          players: num(o.players, 1),
          party: list(o.party, score).slice(0, 8),
          chests: numberMap(o.chests),
        },
      };
    case "records":
      return { t: "records", now, week: records(o.week), all: records(o.all) };
    case "seals":
      return { t: "seals", now, count: num(o.count), add: num(o.add) };
    case "trader":
      return {
        t: "trader",
        now,
        seals: num(o.seals),
        offers: list(o.offers, (x) => {
          const kind = oneOf(x.kind, OFFER_KINDS);
          return (
            kind && {
              id: str(x.id),
              cost: num(x.cost),
              kind,
              items: list(x.items, item),
              choose: x.choose === true,
              had: x.had === true,
            }
          );
        }),
      };
    case "traded":
      return { t: "traded", now, offer: str(o.offer), items: list(o.items, item), seals: num(o.seals) };
    case "look":
      return { t: "look", now, objectId, light: o.light === true, title: str(o.title) };
    case "gm":
      return { t: "gm", now, lines: Array.isArray(o.lines) ? o.lines.slice(0, 20).map((l) => str(l, 120)) : [] };
    default:
      return null;
  }
}

export function encodeCryptMessage(message: unknown): Frame {
  const json = new TextEncoder().encode(JSON.stringify(message));
  const body = new Uint8Array(JSON_AT + json.length);
  new DataView(body.buffer).setUint32(0, body.byteLength + 4, true);
  body.set(json, JSON_AT);
  return { id: CRYPT_FRAME, body };
}
