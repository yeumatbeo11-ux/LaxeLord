import type { Item } from "@laxelore/protocol/item-codec.js";
import type { TextCodec } from "@laxelore/protocol/text-codec.js";
import type { Frame } from "@laxelore/protocol/framing.js";
import type { GameSession } from "../../core/session.js";
import type { Effect } from "../items/data.js";
import { customMonsters, type CustomMonster, type LevelDrop } from "../monsters/index.js";
import type { Patrol } from "./data.js";
import { groundFrame, monsterFrame, nodeFrame, npcFrame, playerFrame, type XY } from "./wire.js";

export const Kind = { player: 1, monster: 2, npc: 3, ground: 4, node: 7 } as const;
export type Kind = (typeof Kind)[keyof typeof Kind];

export const CELL = 25;
/** Share of its speed a player may average; the rest is clock drift between client and server. */
const PACE = 1.25;
/** A client that was put back tells its next place from exactly there. */
const BACK_AT = 1;
export const unitsPerMs = (moveSpeed: number): number => (moveSpeed / 10) * CELL / 1000;

/** Stunned, frozen and asleep; rooted can still act. As in Holds of the client's sim/entity.ts. */
export const STUNS: readonly number[] = [16060, 16080, 16090];
export const HOLDS: readonly number[] = [...STUNS, 16070];

export interface Buff {
  effect: Effect;
  until: number;
  /** When a poison or the like next takes HP. */
  next: number;
  /** Who did it to an enemy; undefined for a help. */
  by?: GameSession;
}

const dist = (a: XY, b: XY): number => Math.hypot(a.x - b.x, a.y - b.y);

/** From `p` to the nearest point of the line a-b. */
function offPath(p: XY, a: XY, b: XY): number {
  const [dx, dy] = [b.x - a.x, b.y - a.y];
  const k = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy || 1)));
  return dist(p, { x: a.x + dx * k, y: a.y + dy * k });
}

export abstract class MapObject {
  abstract readonly kind: Kind;
  readonly id: number;
  mapId = 0;
  from: XY;
  to: XY;
  start = 0;
  speed = 0;
  sector = Number.NaN;
  /** By effect id. Who meets it later sees them too. */
  buffs: Map<number, Buff> = new Map();

  constructor(id: number, at: XY) {
    this.id = id;
    this.from = { ...at };
    this.to = { ...at };
  }

  at(now: number): XY {
    const dx = this.to.x - this.from.x;
    const dy = this.to.y - this.from.y;
    const len = Math.hypot(dx, dy);
    if (len === 0 || this.speed <= 0) return { ...this.to };
    const k = Math.min(1, ((now - this.start) * this.speed) / len);
    return { x: this.from.x + dx * k, y: this.from.y + dy * k };
  }

  moving(now: number): boolean {
    const p = this.at(now);
    return p.x !== this.to.x || p.y !== this.to.y;
  }

  has(effectId: number, now: number): boolean {
    return now < (this.buffs.get(effectId)?.until ?? 0);
  }

  /** It can do nothing at all. */
  stunned(now: number): boolean {
    return this.buffs.size > 0 && STUNS.some((id) => this.has(id, now));
  }

  /** It cannot leave its place. */
  rooted(now: number): boolean {
    return this.buffs.size > 0 && HOLDS.some((id) => this.has(id, now));
  }

  protected effectsLeft(now: number): Effect[] {
    return [...this.buffs.values()].filter((b) => now < b.until).map((b) => ({ ...b.effect, ms: b.until - now }));
  }

  arrives(): number {
    const len = Math.hypot(this.to.x - this.from.x, this.to.y - this.from.y);
    return this.speed > 0 ? this.start + len / this.speed : this.start;
  }

  moveTo(to: XY, now: number, from = this.at(now)): void {
    this.from = { ...from };
    this.to = { ...to };
    this.start = now;
  }

  place(at: XY, now: number): void {
    this.moveTo(at, now, at);
  }

  abstract create(present: boolean, now: number, enc: TextCodec): Frame;
}

export class NpcObject extends MapObject {
  readonly kind = Kind.npc;
  readonly templateId: number;
  readonly patrol: Patrol | undefined;
  hp = 100;
  mp = 100;
  maxHp = 100;
  maxMp = 100;
  next = 0;
  point = -1;

  constructor(id: number, templateId: number, at: XY, patrol?: Patrol) {
    super(id, at);
    this.templateId = templateId;
    this.patrol = patrol;
  }

  create(present: boolean, now: number): Frame {
    const moving = this.moving(now);
    return npcFrame(present, {
      objectId: this.id,
      templateId: this.templateId,
      at: this.at(now),
      to: this.to,
      hp: this.hp,
      mp: this.mp,
      maxHp: this.maxHp,
      maxMp: this.maxMp,
      moveSpeed: moving ? NPC_WALK : NPC_STAND,
      attackSpeed: 1000,
      dead: false,
    });
  }
}

export const NPC_WALK = 18;
export const NPC_STAND = 60;

export interface SpawnPoint {
  templateId: number;
  x: number;
  y: number;
  radius: number;
  fixed: boolean;
  /** Not spawned again after it dies. */
  once?: boolean;
  /** What it drops besides the drops of its kind. */
  loot?: readonly LevelDrop[];
  /** What it is, instead of what its template says; as for the monsters of the crypt. */
  own?: MonsterStats;
  /** From how many cells away it attacks first, instead of what its template says. */
  aggro?: number;
}

export type MonsterStats = Pick<CustomMonster, "level" | "hp" | "atk" | "def" | "exp" | "gold" | "drops">;

export class MonsterObject extends MapObject {
  readonly kind = Kind.monster;
  readonly templateId: number;
  readonly level: number;
  readonly home: SpawnPoint;
  hp: number;
  mp: number;
  maxHp: number;
  maxMp: number;
  moveSpeed: number;
  /** `moveSpeed` when nothing slows it. */
  readonly pace: number;
  attackSpeed: number;
  dead = false;
  diedAt = 0;
  killerId = 0;
  next = 0;
  held = false;
  target: MapObject | undefined;
  /** Where its chase began: the leash counts from here, until it is back and wanders again. */
  anchor: XY | undefined;
  reach = 0;
  lastChase = 0;
  /** The damage each player did to it since it last had full HP. */
  readonly hurt = new Map<PlayerObject, number>();
  /** After it gave up, until then a hit starts no new chase. */
  calmUntil = 0;
  /** When it next compares who hurts it most. */
  nextTurn = 0;
  /** Until then it neither walks nor hits, as while it casts. */
  busyUntil = 0;

  constructor(id: number, home: SpawnPoint, at: XY, level: number, v: { hp: number; mp: number; moveSpeed: number; attackSpeed: number }) {
    super(id, at);
    this.templateId = home.templateId;
    this.home = home;
    this.level = level;
    this.hp = this.maxHp = v.hp;
    this.mp = this.maxMp = v.mp;
    this.moveSpeed = this.pace = v.moveSpeed;
    this.attackSpeed = v.attackSpeed;
    this.speed = unitsPerMs(v.moveSpeed);
  }

  /** Undefined for one whose numbers come from its level. */
  get stats(): MonsterStats | undefined {
    return this.home.own ?? customMonsters.get(this.templateId);
  }

  setMoveSpeed(moveSpeed: number, now: number): void {
    this.moveTo(this.to, now);
    this.moveSpeed = moveSpeed;
    this.speed = unitsPerMs(moveSpeed);
  }

  create(present: boolean, now: number): Frame {
    return monsterFrame(present, {
      objectId: this.id,
      templateId: this.templateId,
      at: this.at(now),
      to: this.to,
      hp: this.dead ? 0 : this.hp,
      mp: this.mp,
      maxHp: this.maxHp,
      maxMp: this.maxMp,
      moveSpeed: this.moveSpeed,
      attackSpeed: this.attackSpeed,
      dead: this.dead,
      effects: this.effectsLeft(now),
    });
  }
}

export class NodeObject extends MapObject {
  readonly kind = Kind.node;
  readonly templateId: number;

  constructor(id: number, templateId: number, at: XY) {
    super(id, at);
    this.templateId = templateId;
  }

  create(present: boolean, now: number): Frame {
    return nodeFrame(present, { objectId: this.id, templateId: this.templateId, at: this.at(now) });
  }
}

export class GroundObject extends MapObject {
  readonly kind = Kind.ground;
  readonly itemId: number;
  readonly count: number;
  ownerId: number;
  /** Everybody of this party may take it as well as the owner; 0 for the owner alone. */
  readonly partyId: number;
  readonly droppedAt: number;
  /** Set while someone's pick-up is being written, so nobody else gets the same item. */
  claimed = false;
  /** What a player dropped with more to it than id and count: enhancement, wear, options. */
  readonly item: Item | undefined;

  constructor(id: number, itemId: number, count: number, at: XY, ownerId: number, now: number, partyId = 0, item?: Item) {
    super(id, at);
    this.itemId = itemId;
    this.count = count;
    this.ownerId = ownerId;
    this.partyId = partyId;
    this.droppedAt = now;
    this.item = item;
  }

  create(_present: boolean, now: number): Frame {
    return this.frame(false, now);
  }

  frame(dropped: boolean, now: number): Frame {
    return groundFrame(dropped, {
      objectId: this.id,
      itemId: this.itemId,
      count: this.count,
      at: this.at(now),
      ownerId: this.ownerId,
      partyId: this.partyId,
    });
  }
}

export interface PlayerLook {
  name: string;
  classId: number;
  level: number;
  gender: number;
  face: number;
  faceVariant: number;
  hairStyle: number;
  hairColor: number;
  state: number;
  pk: number;
  hp: number;
  mp: number;
  maxHp: number;
  maxMp: number;
  moveSpeed: number;
  attackSpeed: number;
  equipment: (Item | null)[];
}

export class PlayerObject extends MapObject {
  readonly kind = Kind.player;
  readonly session: GameSession;
  look: PlayerLook;
  /** Told right after it appears to somebody, and to itself on a new map; by what it is about. */
  readonly also = new Map<"ride" | "guild" | "weapons", Frame>();
  /** When it last came to a map, or by a teleport to another place on the same one. */
  arrivedAt = -Infinity;
  /** When it was last put back, until its client tells a place from there. */
  putBackAt: number | undefined;
  private readonly maxSlack: number;
  private slack: number;
  private leap = { reach: 0, until: 0 };

  constructor(session: GameSession, at: XY, look: PlayerLook, maxSlack: number) {
    super(session.objectId, at);
    this.session = session;
    this.look = look;
    this.speed = unitsPerMs(look.moveSpeed);
    this.maxSlack = this.slack = maxSlack;
  }

  /** How far from `from` it may be by now. Time spent standing only refills the slack. */
  private allowance(now: number): number {
    const pace = this.speed * PACE;
    const walked = Math.min(now, this.arrives()) - this.start;
    return pace * walked + Math.min(this.maxSlack, this.slack + pace * (now - this.start - walked));
  }

  private settle(left: number): void {
    this.slack = Math.max(0, Math.min(this.maxSlack, left));
  }

  /**
   * Takes the place and goal the client tells, or returns false and changes nothing.
   * The place may be anywhere on the path walked so far: a client that lags or stutters is behind the server.
   */
  claim(to: XY, now: number, at: XY): boolean {
    const left = this.allowance(now) - dist(this.from, at);
    const off = offPath(at, this.from, this.at(now));
    if (left < 0 || off > (this.putBackAt === undefined ? this.maxSlack : BACK_AT)) {
      const { reach, until } = this.leap;
      if (now >= until || left + reach < 0 || off > this.maxSlack + reach) return false;
      this.leap.until = 0;
    }
    super.moveTo(to, now, at);
    this.settle(left);
    this.putBackAt = undefined;
    return true;
  }

  /** The server moving it: only the way it had walked by itself counts. */
  override moveTo(to: XY, now: number, from = this.at(now)): void {
    this.settle(this.allowance(now) - dist(this.from, this.at(now)));
    this.putBackAt = undefined;
    super.moveTo(to, now, from);
  }

  putBack(at: XY, now: number): void {
    this.place(at, now);
    this.slack = this.leap.until = 0;
    this.putBackAt = now;
  }

  /** What it walked so far counts at the speed it had. */
  setMoveSpeed(moveSpeed: number, now: number): void {
    this.moveTo(this.to, now);
    this.look.moveSpeed = moveSpeed;
    this.speed = unitsPerMs(moveSpeed);
  }

  /** One skill that carries it to its target, up to `reach` farther than it could walk. */
  allowLeap(reach: number, until: number): void {
    this.leap = { reach, until };
  }

  create(present: boolean, now: number, enc: TextCodec): Frame {
    return playerFrame(present, { objectId: this.id, at: this.at(now), to: this.to, ...this.look, effects: this.effectsLeft(now) }, enc);
  }
}
