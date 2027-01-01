import { randomBytes } from "node:crypto";
import { Writer } from "@laxelore/protocol/writer.js";
import { ServerMessage, OPEN_TEXT } from "@laxelore/protocol/ids.js";
import { writeItem, type Item } from "@laxelore/protocol/item-codec.js";
import type { TextCodec } from "@laxelore/protocol/text-codec.js";
import { BAG_SLOTS } from "@laxelore/protocol/wire.js";
import type { Frame } from "@laxelore/protocol/framing.js";

const frame = (id: number, body: Uint8Array): Frame => ({ id, body });


export const keyNotice = (id: number): Frame => frame(id, new Uint8Array(randomBytes(2)));

export const loginResult = (result: number, token: number): Frame =>
  frame(ServerMessage.LogIn, new Writer(10).u16(4, result & 0xffff).u32(6, token).body);

export interface WorldInfo {
  worldId: number;
  name: string;
  channelName: string;
  users: number;
  maxUsers: number;
  ip: string;
  port: number;
}

export function worldList(result: number, w: WorldInfo, enc: TextCodec): Frame {
  const body = new Writer(107, enc)
    .u16(4, result & 0xffff)
    .u8(6, 1)
    .u8(7, result === 0 ? 1 : 0)
    .u8(8, w.worldId)
    .text(9, 30, w.name)
    .u8(39, 1)
    .u8(40, w.worldId)
    .u8(41, 1)
    .text(42, 26, w.channelName)
    .u16(68, w.users)
    .u16(70, w.maxUsers)
    .text(72, 32, w.ip)
    .u16(104, w.port)
    .u8(106, 1).body;
  return frame(ServerMessage.WorldList, body);
}

export const gameServerConnect = (ip: string, port: number, enc: TextCodec): Frame =>
  frame(ServerMessage.GameServerConnect, new Writer(32, enc).text(14, 16, ip).u16(30, port).body);


export const EQUIPMENT_SLOTS = 13;
const LIST_SLOTS = 5;
const LIST_STRIDE = 887;

export interface ListedCharacter {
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

export function characterList(uid: number, result: number, chars: ListedCharacter[], enc: TextCodec): Frame {
  const w = new Writer(25 + LIST_SLOTS * LIST_STRIDE, enc);
  w.header(uid).u32(16, result >>> 0).u8(24, Math.min(chars.length, LIST_SLOTS));
  chars.slice(0, LIST_SLOTS).forEach((c, i) => {
    const t = 25 + i * LIST_STRIDE;
    w.u8(t, c.slot).u8(t + 1, c.tribe).u8(t + 2, c.classId).text(t + 3, 20, c.name).u16(t + 23, c.level);
    w.u8(t + 25, c.gender).u8(t + 26, c.face).u8(t + 27, c.hairStyle).u8(t + 28, c.hairColor);
    w.u8(t + 29, c.eye).u8(t + 30, c.bodySize).u32(t + 39, c.mapId).u32(t + 43, c.charId);
    c.equipment.slice(0, EQUIPMENT_SLOTS).forEach((id, k) => w.u32(t + 55 + k * 64, id));
  });
  return frame(ServerMessage.InitCharList, w.body);
}

export const makeCharacterResult = (uid: number, result: number, charId: number, classId: number): Frame =>
  frame(ServerMessage.MakeCharacter, new Writer(28).header(uid).u32(16, result).u32(20, charId).u32(24, classId).body);

export const deleteCharacterResult = (uid: number, result: number, charId: number): Frame =>
  frame(ServerMessage.DeleteCharacter, new Writer(24).header(uid).u32(16, result).u32(20, charId).body);

export const userLoginPos = (mapId: number, x: number, y: number): Frame =>
  frame(ServerMessage.UserLoginPos, new Writer(24).u32(4, mapId).f32(8, x).f32(12, y).body);

export const logout = (reason: number): Frame => frame(ServerMessage.Logout, new Writer(8).u8(4, reason).body);


export interface DerivedStats {
  maxWeight: number;
  meleeAttack: [number, number];
  rangedAttack: [number, number];
  magicAttack: [number, number];
  defense: number;
  magicDefense: number;
  moveSpeed: number;
  attackSpeed: number;
  maxHp: number;
  maxMp: number;
  weaponRange: number;
}

export interface SavedPointView {
  unlocked: boolean;
  mapId: number;
  tileX: number;
  tileY: number;
  name: string;
}

export interface MyCharacterView {
  charId: number;
  name: string;
  mapId: number;
  tileX: number;
  tileY: number;
  classId: number;
  level: number;
  exp: number;
  money: number;
  stats: [number, number, number, number, number];
  bonus: number[];
  hp: number;
  mp: number;
  statPoints: number;
  skillPoints: number;
  gender: number;
  face: number;
  faceVariant: number;
  hairStyle: number;
  hairColor: number;
  tendency: number;
  weight: number;
  derived: DerivedStats;
  skills: number[];
  quickBar: number[];
  equipment: (Item | null)[];
  state: number;
  recipes: number[];
  points: SavedPointView[];
  defaultPoint: number;
}

const BIG = (w: Writer, a: number, v: number): Writer => w.u32(a, v >>> 0).u32(a + 4, Math.floor(v / 2 ** 32));

function writeStats(w: Writer, c: MyCharacterView, a: number, d: number, b: number): void {
  w.u8(a + 1, c.classId).u16(a + 2, c.level);
  BIG(w, a + 4, c.exp);
  BIG(w, a + 12, c.money);
  c.stats.forEach((s, i) => w.u16(a + 20 + i * 2, s));
  w.u16(a + 30, c.hp).u16(a + 32, c.mp).u16(a + 34, c.statPoints).u16(a + 37, c.skillPoints);
  w.u32(a + 67, c.weight);
  c.bonus.slice(0, 5).forEach((s, i) => w.u16(b + i * 2, s & 0xffff));
  const x = c.derived;
  w.u16(d, x.maxWeight).u16(d + 4, x.meleeAttack[0]).u16(d + 6, x.meleeAttack[1]);
  w.u16(d + 10, x.rangedAttack[0]).u16(d + 12, x.rangedAttack[1]);
  w.u16(d + 16, x.magicAttack[0]).u16(d + 18, x.magicAttack[1]);
  w.u16(d + 20, x.defense).u16(d + 30, x.magicDefense);
  w.u16(d + 32, x.moveSpeed).u16(d + 34, x.attackSpeed).u16(d + 36, x.maxHp).u16(d + 38, x.maxMp);
  w.u16(d + 75, x.weaponRange);
}

export function gameClock(now = new Date()): number {
  return ((now.getUTCHours() & 63) << 6) | (now.getUTCMinutes() & 63);
}

const PATTERN_BYTES = 35;

export function patternBits(bits: number[]): Uint8Array {
  const out = new Uint8Array(PATTERN_BYTES);
  for (const bit of bits) if (bit >> 3 < PATTERN_BYTES) out[bit >> 3]! |= 1 << (bit & 7);
  return out;
}

export function initMChar(c: MyCharacterView, enc: TextCodec, now = new Date()): Frame {
  const w = new Writer(1892, enc);
  w.header(c.charId).u32(16, c.charId).text(20, 40, c.name).u32(60, c.mapId).u32(64, c.tileX).u32(68, c.tileY);
  writeStats(w, c, 80, 159, 243);
  w.u8(119, c.gender).u8(120, 1).u8(121, c.face).u8(122, c.faceVariant).u8(123, c.hairStyle).u8(124, c.hairColor);
  w.u32(151, c.tendency >>> 0);
  c.skills.slice(0, 36).forEach((s, i) => w.u16(261 + i * 2, s));
  c.quickBar.slice(0, 40).forEach((q, i) => w.u32(333 + i * 4, q >>> 0));
  c.equipment.slice(0, EQUIPMENT_SLOTS).forEach((item, i) => item && writeItem(w, 493 + i * 64, item));
  w.u16(1326, c.derived.moveSpeed).u16(1328, c.derived.attackSpeed).u32(1340, gameClock(now)).u8(1348, c.state).bytes(1349, patternBits(c.recipes));
  c.points.slice(0, 9).forEach((p, i) => {
    const a = 1388 + i * 45;
    w.u8(a, p.unlocked ? 1 : 0).u32(a + 1, p.mapId).u32(a + 5, p.tileX).u32(a + 9, p.tileY).text(a + 13, 32, p.name);
  });
  w.u8(1793, c.defaultPoint);
  return frame(ServerMessage.InitMChar, w.body);
}

export const hpMp = (objectId: number, hp: number, mp: number, maxHp: number, maxMp: number): Frame =>
  frame(ServerMessage.UpdateHpMp, new Writer(28).header(objectId).u16(20, hp).u16(22, mp).u16(24, maxHp).u16(26, maxMp).body);

export const changeMotion = (objectId: number, motion: number, moveSpeed: number, attackSpeed: number): Frame =>
  frame(ServerMessage.ChangeMotion, new Writer(21).header(objectId).u8(16, motion).u16(17, moveSpeed).u16(19, attackSpeed).body);

export function inventory(charId: number, weight: number, items: (Item | null)[]): Frame {
  const w = new Writer(24 + BAG_SLOTS * 64).header(charId).u32(20, weight);
  items.slice(0, BAG_SLOTS).forEach((item, i) => item && writeItem(w, 24 + i * 64, item));
  return frame(34006, w.body);
}

export interface ActiveQuest {
  questId: number;
  block?: Uint8Array;
}

export function questBook(charId: number, active: ActiveQuest[], completed: number[]): Frame {
  const w = new Writer(1273).header(charId);
  active.slice(0, 25).forEach((q, i) => {
    w.u32(20 + i * 45, q.questId);
    if (q.block) w.bytes(29 + i * 45, q.block.subarray(0, 36));
  });
  const bits = new Uint8Array(128);
  for (const id of completed) {
    const n = (id - 10000) / 10;
    if (Number.isInteger(n) && n >= 0 && n < 1024) bits[n >> 3]! |= 1 << (n & 7);
  }
  w.bytes(1145, bits);
  return frame(34030, w.body);
}

export const friendList = (charId: number): Frame => frame(34070, new Writer(1528).header(charId).body);

export function jsonFrame(id: number, objectId: number, payload: unknown): Frame {
  const json = new TextEncoder().encode(JSON.stringify(payload));
  const w = new Writer(16 + json.length).header(objectId).bytes(16, json);
  return frame(id, w.body);
}

const JSON_AT = 12;
export type Json = Record<string, unknown>;

/** Undefined for anything but an object with an "op". */
export function readRequest({ body }: Frame): (Json & { op: string }) | undefined {
  try {
    const o: unknown = JSON.parse(new TextDecoder().decode(body.subarray(JSON_AT)));
    return typeof o === "object" && o !== null && typeof (o as Json).op === "string" ? (o as Json & { op: string }) : undefined;
  } catch {
    return undefined;
  }
}

export function announce(text: string, enc: TextCodec): Frame {
  const bytes = enc.encode(text);
  return frame(ServerMessage.Announce, new Writer(16 + bytes.length + 1, enc).header(0).bytes(16, bytes).body);
}

export const openText = (chars: number, playersFight: boolean): Frame =>
  frame(OPEN_TEXT, new Writer(24).header(0).u32(16, chars).u32(20, playersFight ? 1 : 0).body);

export const eatOffer = (ms: number): Frame => frame(48350, new Writer(24).header(0).u32(16, ms).body);

export const errorCode = (objectId: number, messageId: number, code: number): Frame =>
  frame(ServerMessage.ReceiveErrorCode, new Writer(24).header(objectId).u32(16, messageId).u32(20, code >>> 0).body);
