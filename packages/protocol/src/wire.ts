import { UTF8_BOM, type Reader, type Vec3 } from "./reader.js";
import { Writer } from "./writer.js";
import type { TextCodec } from "./text-codec.js";

export interface LoginResult {
  result: number;
  token: number;
}
export function decodeLogin(r: Reader): LoginResult {
  return { result: r.i16(4), token: r.u32(6) };
}

export interface Channel {
  worldId: number;
  channelId: number;
  name: string;
  users: number;
  maxUsers: number;
  ip: string;
  port: number;
  open: boolean;
}
export interface WorldListResult {
  result: number;
  world: { worldId: number; name: string; online: boolean };
  channels: Channel[];
}
export function decodeWorldList(r: Reader): WorldListResult {
  return {
    result: r.i16(4),
    world: { worldId: r.u8(8), name: r.text(9, 30), online: r.u8(39) !== 0 },
    channels: r.list(40, r.u8(7), 67, (t) => ({
      worldId: r.u8(t),
      channelId: r.u8(t + 1),
      name: r.text(t + 2, 26),
      users: r.u16(t + 28),
      maxUsers: r.u16(t + 30),
      ip: r.text(t + 32, 32),
      port: r.u16(t + 64),
      open: r.u8(t + 66) !== 0,
    })),
  };
}

export interface GameServer {
  ip: string;
  port: number;
}
export function decodeGameServer(r: Reader): GameServer {
  return { ip: r.text(14, 16), port: r.u16(30) };
}

const EQUIPMENT_SLOTS = 13;
const EQUIPMENT_STRIDE = 64;
const MAX_SLOTS = 5;
const CHARACTER_STRIDE = 887;

export interface Character {
  slot: number;
  tribe: number;
  classId: number;
  name: string;
  level: number;
  gender: number;
  face: number;
  hairStyle: number;
  hairColor: number;
  eye: number;
  bodySize: number;
  mapId: number;
  charId: number;
  equipment: number[];
}
export interface CharacterList {
  result: number;
  characters: Character[];
}
export function decodeCharacterList(r: Reader): CharacterList {
  return {
    result: r.i32(16),
    characters: r.list(25, Math.min(r.u8(24), MAX_SLOTS), CHARACTER_STRIDE, (t) => ({
      slot: r.u8(t),
      tribe: r.u8(t + 1),
      classId: r.u8(t + 2),
      name: r.text(t + 3, 20),
      level: r.u16(t + 23),
      gender: r.u8(t + 25),
      face: r.u8(t + 26),
      hairStyle: r.u8(t + 27),
      hairColor: r.u8(t + 28),
      eye: r.u8(t + 29),
      bodySize: r.u8(t + 30),
      mapId: r.u32(t + 39),
      charId: r.u32(t + 43),
      equipment: r.list(t + 55, EQUIPMENT_SLOTS, EQUIPMENT_STRIDE, (e) => r.u32(e)),
    })),
  };
}

export function encodeLogin(account: string, password: string, encoding: TextCodec): Uint8Array {
  return new Writer(36, encoding).text(4, 16, account).text(20, 16, password).body;
}

export function encodeSelectWorld(worldId: number, channel: number): Uint8Array {
  return new Writer(12).u32(4, worldId).u32(8, channel).body;
}

export function encodeGameServerLogin(token: number): Uint8Array {
  return new Writer(8).u32(4, token).body;
}

export interface NewCharacter {
  name: string;
  tribe: number;
  classId: number;
  stats: { strength: number; condition: number; agility: number; intelligence: number; wisdom: number };
  gender: number;
  face: number;
  hairStyle: number;
  hairColor: number;
  eye: number;
  bodySize: number;
}
export function encodeMakeCharacter(token: number, c: NewCharacter, encoding: TextCodec): Uint8Array {
  return new Writer(46, encoding)
    .u32(4, token)
    .text(8, 20, c.name)
    .u8(28, c.tribe)
    .u8(29, c.classId)
    .u16(30, c.stats.strength)
    .u16(32, c.stats.condition)
    .u16(34, c.stats.agility)
    .u16(36, c.stats.intelligence)
    .u16(38, c.stats.wisdom)
    .u8(40, c.gender)
    .u8(41, c.face)
    .u8(42, c.hairStyle)
    .u8(43, c.hairColor)
    .u8(44, c.eye)
    .u8(45, c.bodySize).body;
}

/** The original message ends after the character id; the password is this project's addition. */
export function encodeDeleteCharacter(uid: number, charId: number, password: string, encoding: TextCodec): Uint8Array {
  return new Writer(40, encoding).header(uid).u32(20, charId).text(24, 16, password).body;
}
export function decodeDeleteCharacter(r: Reader): { charId: number; password: string } {
  // A client from before the password sends 24 bytes: that is a missing password, not a broken message.
  return { charId: r.u32(20), password: r.size < 40 ? "" : r.text(24, 16) };
}

export function encodeSelectCharacter(
  account: string,
  token: number,
  slot: number,
  charId: number,
  encoding: TextCodec,
): Uint8Array {
  return new Writer(46, encoding).text(4, 32, account).u32(36, token).u16(40, slot).u32(42, charId).body;
}

export const Motion = { mode1: 1, mode2: 2, sit: 3, stand: 4, speeds: 5, emote: 6 } as const;

export const WarpType = { loaded: 2, zoneReload: 3, mapReload: 4 } as const;

export const ChatType = { normal: 0, whisper: 1, party: 2, shout: 3, guild: 4, trade: 9 } as const;

const ITEM_STRIDE = 64;
const EFFECT_STRIDE = 24;

export interface WireItem {
  itemId: number;
  count: number;
  durability: number;
  intensify: number;
  quality: number;
}
export function decodeItem(r: Reader, a: number): WireItem | null {
  const itemId = r.u32(a);
  return itemId === 0
    ? null
    : { itemId, count: r.u8(a + 5), durability: r.u16(a + 6), intensify: r.u8(a + 8), quality: r.u8(a + 9) };
}

export const decodeItems = (r: Reader, a: number, count: number): (WireItem | null)[] =>
  r.list(a, count, ITEM_STRIDE, (t) => decodeItem(r, t));

export interface Effect {
  id: number;
  params: [number, number, number];
  remainingMs: number | null;
}
export function decodeEffect(r: Reader, a: number): Effect {
  const remaining = r.u32(a + 20);
  return {
    id: r.i16(a),
    params: [r.i32(a + 2), r.i32(a + 6), r.i32(a + 10)],
    remainingMs: remaining === 4294967295 ? null : remaining,
  };
}

export const decodeEffects = (r: Reader, a: number): Effect[] =>
  r.list(a + 4, Math.min(r.u32(a), 20), EFFECT_STRIDE, (t) => decodeEffect(r, t));

export const faceIndex = (face: number, variant: number): number => (face - 1) * 5 + variant;

export interface Stats {
  classId: number;
  level: number;
  exp: number;
  money: number;
  strength: number;
  condition: number;
  agility: number;
  intelligence: number;
  wisdom: number;
  bonus: number[];
  hp: number;
  mp: number;
  maxHp: number;
  maxMp: number;
  statPoints: number;
  skillPoints: number;
  weight: number;
  maxWeight: number;
  moveSpeed: number;
  attackSpeed: number;
  meleeAttack: [number, number];
  rangedAttack: [number, number];
  magicAttack: [number, number];
  defense: number;
  magicDefense: number;
  weaponRange: number;
}
export function decodeStatsAt(r: Reader, a: number, d: number, b: number): Stats {
  return {
    classId: r.u8(a + 1),
    level: r.u16(a + 2),
    exp: r.i64(a + 4),
    money: r.i64(a + 12),
    strength: r.i16(a + 20),
    condition: r.i16(a + 22),
    agility: r.i16(a + 24),
    intelligence: r.i16(a + 26),
    wisdom: r.i16(a + 28),
    bonus: r.list(b, 5, 2, (t) => r.i16(t)),
    hp: r.u16(a + 30),
    mp: r.u16(a + 32),
    maxHp: r.u16(d + 36),
    maxMp: r.u16(d + 38),
    statPoints: r.u16(a + 34),
    skillPoints: r.u16(a + 37),
    weight: r.i32(a + 67),
    maxWeight: r.u16(d),
    moveSpeed: r.u16(d + 32),
    attackSpeed: r.u16(d + 34),
    meleeAttack: [r.u16(d + 4), r.u16(d + 6)],
    rangedAttack: [r.u16(d + 10), r.u16(d + 12)],
    magicAttack: [r.u16(d + 16), r.u16(d + 18)],
    defense: r.u16(d + 20),
    magicDefense: r.u16(d + 30),
    weaponRange: r.u16(d + 75),
  };
}

export interface QuickSlot {
  type: "skill" | "item" | "empty";
  id: number;
}
export function decodeQuickSlot(raw: number): QuickSlot {
  const kind = raw >>> 30;
  return { type: kind === 2 ? "skill" : kind === 1 ? "item" : "empty", id: raw & 16777215 };
}

export interface LoadPosition {
  mapId: number;
  x: number;
  y: number;
}
export function decodeLoginPosition(r: Reader): LoadPosition {
  return { mapId: r.u32(4), x: r.f32(8), y: r.f32(12) };
}

export interface Appearance {
  gender: number;
  face: number;
  hairStyle: number;
  hairColor: number;
}

export interface MyCharacter {
  charId: number;
  serial: number;
  name: string;
  mapId: number;
  tileX: number;
  tileY: number;
  appearance: Appearance;
  stats: Stats;
  skills: number[];
  quickBar: QuickSlot[];
  equipment: (WireItem | null)[];
  gameSecondOfDay: number;
  dead: boolean;
  sitting: boolean;
}
export function decodeMyCharacter(r: Reader): MyCharacter {
  const stats = decodeStatsAt(r, 80, 159, 243);
  const state = r.u8(1348);
  const clock = r.u32(1340);
  return {
    charId: r.u32(8),
    serial: r.u32(16),
    name: r.text(20, 40),
    mapId: r.u32(60),
    tileX: r.u32(64),
    tileY: r.u32(68),
    appearance: {
      gender: r.u8(119),
      face: faceIndex(r.u8(121), r.u8(122)),
      hairStyle: r.u8(123),
      hairColor: r.u8(124),
    },
    stats: { ...stats, moveSpeed: r.u16(1326), attackSpeed: r.u16(1328) },
    skills: r.list(261, 36, 2, (t) => r.u16(t)).filter((s) => s !== 0),
    quickBar: r.list(333, 40, 4, (t) => decodeQuickSlot(r.u32(t))),
    equipment: decodeItems(r, 493, 13),
    gameSecondOfDay: ((((clock >>> 6) & 63) * 60 + (clock & 63)) * 24) % 86400,
    dead: state === 9 || stats.hp === 0,
    sitting: state === 14,
  };
}

export const decodeStats = (r: Reader): Stats => decodeStatsAt(r, 16, 95, 179);

export interface Vitals {
  objectId: number;
  hp: number;
  mp: number;
  maxHp: number;
  maxMp: number;
}
export function decodeVitals(r: Reader): Vitals {
  return { objectId: r.u32(8), hp: r.u16(20), mp: r.u16(22), maxHp: r.u16(24), maxMp: r.u16(26) };
}

interface MapObjectInfo {
  objectId: number;
  fresh: boolean;
  position: Vec3;
  destination: Vec3;
  hp: number;
  mp: number;
  maxHp: number;
  maxMp: number;
  moveSpeed: number;
  attackSpeed: number;
  dead: boolean;
}

export interface PlayerInfo extends MapObjectInfo {
  name: string;
  classId: number;
  level: number;
  appearance: Appearance;
  sitting: boolean;
  equipment: (WireItem | null)[];
  pkTendency: number;
  effects: Effect[];
}
export function decodePlayer(r: Reader, fresh: boolean): PlayerInfo {
  const state = r.i16(117);
  return {
    objectId: r.u32(60),
    fresh,
    position: r.position(16),
    destination: r.position(32),
    hp: r.u16(48),
    mp: r.u16(50),
    maxHp: r.u16(52),
    maxMp: r.u16(54),
    moveSpeed: r.u16(56),
    attackSpeed: r.u16(58),
    name: r.text(64, 20),
    classId: r.u8(85),
    level: r.u16(86),
    appearance: {
      gender: r.u8(109),
      face: faceIndex(r.u8(111), r.u8(114)),
      hairStyle: r.u8(112),
      hairColor: r.u8(113),
    },
    dead: state === 9 || r.u16(48) === 0,
    sitting: state === 14,
    equipment: decodeItems(r, 120, 13),
    pkTendency: r.i32(956),
    effects: decodeEffects(r, 964),
  };
}

export interface MonsterInfo extends MapObjectInfo {
  templateId: number;
  effects: Effect[];
}
export function decodeMonster(r: Reader, fresh: boolean): MonsterInfo {
  return {
    objectId: r.u32(60),
    fresh,
    templateId: r.u32(64),
    position: r.position(16),
    destination: r.position(32),
    hp: r.u16(48),
    mp: r.u16(50),
    maxHp: r.u16(52),
    maxMp: r.u16(54),
    moveSpeed: r.u16(56),
    attackSpeed: r.u16(58),
    dead: r.u8(69) === 9 || r.u16(48) === 0,
    effects: decodeEffects(r, 70),
  };
}

export interface NpcInfo extends MapObjectInfo {
  templateId: number;
}
export function decodeNpc(r: Reader, fresh: boolean): NpcInfo {
  return {
    objectId: r.u32(16),
    fresh,
    templateId: r.u32(20),
    position: r.position(24),
    destination: r.position(40),
    hp: r.u16(56),
    mp: r.u16(58),
    maxHp: r.u16(60),
    maxMp: r.u16(62),
    moveSpeed: r.u16(64),
    attackSpeed: r.u16(66),
    dead: r.u8(69) === 9,
  };
}

export const decodeDisappear = (r: Reader): { objectId: number } => ({ objectId: r.u32(16) });

export const decodeDeath = (r: Reader): { objectId: number; killerId: number } => ({
  objectId: r.u32(16),
  killerId: r.u32(20),
});

export interface Move {
  objectId: number;
  destination: Vec3;
  current: Vec3;
  directionX: number;
  directionY: number;
}
export function decodeMove(r: Reader): Move {
  return {
    objectId: r.u32(8),
    destination: r.position(16),
    current: r.position(32),
    directionX: r.f32(48),
    directionY: r.f32(52),
  };
}

export function decodeMotion(r: Reader): { objectId: number; motion: number; moveSpeed: number; attackSpeed: number } {
  return { objectId: r.u32(8), motion: r.u8(16), moveSpeed: r.u16(17), attackSpeed: r.u16(19) };
}

export interface Warp {
  charId: number;
  serial: number;
  tileX: number;
  tileY: number;
  type: number;
  mapId: number;
}
export function decodeWarp(r: Reader): Warp {
  return {
    charId: r.u32(8),
    serial: r.u32(16),
    tileX: r.u16(22),
    tileY: r.u16(24),
    type: r.u16(26),
    mapId: r.u16(28),
  };
}

export type Outcome = "none" | "miss" | "block" | "critical" | "multihit" | "hit" | "effect";
export function decodeOutcome(raw: number): Outcome {
  if (raw === 0) return "none";
  switch (raw & 16773120) {
    case 65536:
      return "miss";
    case 131072:
      return "block";
    case 2097152:
      return (raw & 4095) == 2 ? "critical" : (raw & 4095) == 1 ? "multihit" : "hit";
    default:
      return "effect";
  }
}

export interface AttackTarget {
  objectId: number;
  outcome: Outcome;
  value: number;
  hp: number;
  mp: number;
}
export interface Attack {
  kind: "basic" | "skill";
  casterId: number;
  code: number;
  error: number;
  casterHp: number;
  casterMp: number;
  targets: AttackTarget[];
}
export function decodeAttack(r: Reader, kind: "basic" | "skill"): Attack {
  return {
    kind,
    casterId: r.u32(8),
    code: r.u32(16),
    error: r.u32(24),
    casterHp: r.u16(28),
    casterMp: r.u16(30),
    targets: r.list(65, Math.min(r.u8(64), 32), 20, (t) => ({
      objectId: r.u32(t),
      outcome: decodeOutcome(r.u32(t + 4)),
      value: r.u32(t + 8),
      hp: r.u16(t + 12),
      mp: r.u16(t + 14),
    })),
  };
}

export function decodeInjurious(r: Reader): { objectId: number; damage: number; hp: number; mp: number } {
  return { objectId: r.u32(8), damage: r.u32(16), hp: r.u16(20), mp: r.u16(22) };
}

export type EffectOp = "added" | "removed" | "refreshed" | "cleared";
export interface EffectChange {
  objectId: number;
  op: EffectOp;
  effect: Effect;
}
export function decodeEffectChange(r: Reader): EffectChange | null {
  const op = ({ 0: "added", 1: "removed", 2: "refreshed", 7: "cleared" } as Record<number, EffectOp>)[r.u32(16)];
  return op ? { objectId: r.u32(8), op, effect: decodeEffect(r, 20) } : null;
}

export const decodeExp = (r: Reader): { total: number; fromKill: boolean } => ({
  total: r.i64(16),
  fromKill: r.u8(32) === 1,
});

export const decodeLevelUp = (r: Reader): { level: number; statPoints: number } => ({
  level: r.u16(20),
  statPoints: r.u16(30),
});

export function decodeSkillBook(r: Reader): { error: number; skills: number[]; skillPoints: number } {
  return {
    error: r.u32(16),
    skills: r.list(24, 36, 2, (t) => r.u16(t)).filter((s) => s !== 0),
    skillPoints: r.u16(96),
  };
}

export interface Resurrect {
  charId: number;
  error: number;
  type: number;
  casterId: number;
  hp: number;
  mp: number;
  exp: number;
  mapId: number;
}
export function decodeResurrect(r: Reader): Resurrect {
  return {
    charId: r.u32(8),
    error: r.u32(16),
    type: r.u8(24),
    casterId: r.u32(25),
    hp: r.u16(33),
    mp: r.u16(37),
    exp: r.i32(41),
    mapId: r.u32(45),
  };
}

export interface Chat {
  objectId: number;
  type: number;
  sender: string;
  target: string;
  text: string;
}
export function decodeChat(r: Reader): Chat {
  return {
    objectId: r.u32(8),
    type: r.u32(16),
    sender: r.text(24, 32),
    target: r.text(56, 28),
    text: r.freeText(84, 64, r.size - 84),
  };
}

export const decodeAnnounce = (r: Reader): { text: string } => ({ text: r.freeText(16, r.size - 16, r.size - 16) });

/** Five pages of 20; the original had 60, and its captured frames still decode by their length. */
export const BAG_SLOTS = 100;

/** How many bag slots a 34006 of this length holds. */
export const bagSlotsIn = (r: Reader): number => Math.min(BAG_SLOTS, Math.floor((r.size - 24) / ITEM_STRIDE));

export const decodeInventory = (r: Reader): { weight: number; items: (WireItem | null)[] } => ({
  weight: r.i32(20),
  items: decodeItems(r, 24, bagSlotsIn(r)),
});

export interface ItemPlace {
  ownerId: number;
  container: number;
  slot: number;
  item: WireItem | null;
}
export interface ItemChange {
  charId: number;
  op: number;
  error: number;
  from: ItemPlace;
  to: ItemPlace;
}
export function decodeItemChange(r: Reader): ItemChange {
  const place = (a: number): ItemPlace => ({
    ownerId: r.u32(a),
    container: r.u32(a + 8),
    slot: r.u8(a + 12),
    item: decodeItem(r, a + 13),
  });
  return { charId: r.u32(8), op: r.u16(16), error: r.i16(18), from: place(20), to: place(97) };
}

export const decodeRequestFailed = (r: Reader): { messageId: number; code: number } => ({
  messageId: r.u32(16),
  code: r.i32(20),
});

export function encodeWarp(w: Warp): Uint8Array {
  return new Writer(30)
    .header(w.charId)
    .u32(16, w.serial)
    .u16(22, w.tileX)
    .u16(24, w.tileY)
    .u16(26, w.type)
    .u16(28, w.mapId).body;
}

export function encodeMove(m: Move): Uint8Array {
  return new Writer(57)
    .header(m.objectId)
    .position(16, m.destination)
    .position(32, m.current)
    .f32(48, m.directionX)
    .f32(52, m.directionY)
    .u8(56, 1).body;
}

export const encodeMotion = (id: number, motion: number): Uint8Array => new Writer(21).header(id).u8(16, motion).body;

export interface AttackRequest {
  casterId: number;
  code: number;
  hp: number;
  mp: number;
  position: Vec3;
  targets: { objectId: number; hp: number; mp: number }[];
}
export function encodeAttack(a: AttackRequest): Uint8Array {
  const w = new Writer(705)
    .header(a.casterId)
    .u32(16, a.code)
    .u16(28, a.hp)
    .u16(30, a.mp)
    .f32(32, a.position.x)
    .f32(36, a.position.y)
    .position(48, a.position);
  const targets = a.targets.slice(0, 32);
  w.u8(64, targets.length);
  targets.forEach((t, i) => w.u32(65 + i * 20, t.objectId).u16(77 + i * 20, t.hp).u16(79 + i * 20, t.mp));
  return w.body;
}

export function encodeChat(
  id: number,
  type: number,
  sender: string,
  target: string,
  text: string,
  encoding?: TextCodec,
  openText = false,
  chars = 63,
): Uint8Array {
  if (openText && (text.length > 63 || [...text].some((c) => c > "\x7F"))) {
    const utf8 = new TextEncoder().encode([...text].slice(0, chars).join(""));
    return new Writer(Math.max(148, 84 + UTF8_BOM.length + utf8.length + 1), encoding)
      .header(id)
      .u32(16, type)
      .text(24, 20, sender)
      .text(56, 20, target)
      .bytes(84, Uint8Array.from(UTF8_BOM))
      .bytes(84 + UTF8_BOM.length, utf8).body;
  }
  return new Writer(148, encoding).header(id).u32(16, type).text(24, 20, sender).text(56, 20, target).text(84, 64, text)
    .body;
}

export const ProcessRequest = {
  quitGame: 1070,
  returnToCharacterSelect: 1080,
  reviveOnTheSpot: 2002,
  reviveAtReturnPoint: 2003,
} as const;

export const encodeProcessRequest = (id: number, request: number): Uint8Array =>
  new Writer(96).header(id).u32(20, request).body;

export const encodeAcceptResurrect = (id: number, casterId: number): Uint8Array =>
  new Writer(51).header(id).u32(20, 1).u8(24, 3).u32(25, casterId).body;

export const encodeEmpty = (id: number): Uint8Array => new Writer(16).header(id).body;

export const encodePing = (id: number): Uint8Array => new Writer(32).header(id).body;
