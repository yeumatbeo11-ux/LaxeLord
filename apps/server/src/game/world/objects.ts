import type { Item } from "@laxelore/protocol/item-codec.js";
import type { TextCodec } from "@laxelore/protocol/text-codec.js";
import type { Frame } from "@laxelore/protocol/framing.js";
import type { GameSession } from "../../core/session.js";
import type { Patrol } from "./data.js";
import { groundFrame, monsterFrame, nodeFrame, npcFrame, playerFrame, type XY } from "./wire.js";

export const Kind = { player: 1, monster: 2, npc: 3, ground: 4, node: 7 } as const;
export type Kind = (typeof Kind)[keyof typeof Kind];

export const CELL = 25;
export const unitsPerMs = (moveSpeed: number): number => (moveSpeed / 10) * CELL / 1000;

export abstract class MapObject {
  abstract readonly kind: Kind;
  readonly id: number;
  mapId = 0;
  from: XY;
  to: XY;
  start = 0;
  speed = 0;
  sector = Number.NaN;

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
}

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
  attackSpeed: number;
  dead = false;
  diedAt = 0;
  killerId = 0;
  next = 0;
  held = false;
  target: MapObject | undefined;
  reach = 0;
  lastChase = 0;

  constructor(id: number, home: SpawnPoint, at: XY, level: number, v: { hp: number; mp: number; moveSpeed: number; attackSpeed: number }) {
    super(id, at);
    this.templateId = home.templateId;
    this.home = home;
    this.level = level;
    this.hp = this.maxHp = v.hp;
    this.mp = this.maxMp = v.mp;
    this.moveSpeed = v.moveSpeed;
    this.attackSpeed = v.attackSpeed;
    this.speed = unitsPerMs(v.moveSpeed);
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
  partyId = 0;
  readonly droppedAt: number;
  /** Set while someone's pick-up is being written, so nobody else gets the same item. */
  claimed = false;

  constructor(id: number, itemId: number, count: number, at: XY, ownerId: number, now: number) {
    super(id, at);
    this.itemId = itemId;
    this.count = count;
    this.ownerId = ownerId;
    this.droppedAt = now;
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

  constructor(session: GameSession, at: XY, look: PlayerLook) {
    super(session.objectId, at);
    this.session = session;
    this.look = look;
    this.speed = unitsPerMs(look.moveSpeed);
  }

  create(present: boolean, now: number, enc: TextCodec): Frame {
    return playerFrame(present, { objectId: this.id, at: this.at(now), to: this.to, ...this.look }, enc);
  }
}
