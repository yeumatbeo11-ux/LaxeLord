import { Writer } from "@laxelore/protocol/writer.js";
import { ServerMessage } from "@laxelore/protocol/ids.js";
import { writeItem, type Item } from "@laxelore/protocol/item-codec.js";
import type { TextCodec } from "@laxelore/protocol/text-codec.js";
import type { Frame } from "@laxelore/protocol/framing.js";
import type { SavedPoint } from "../../core/schema.js";
import type { Effect } from "../items/data.js";

export const WorldMessage = {
  createPlayer: 33501,
  createMonster: 33502,
  createNpc: 33503,
  itemDrops: 33504,
  nodeAppears: 33505,
  itemLies: 33506,
  playerPresent: 33507,
  monsterPresent: 33508,
  npcPresent: 33509,
  nodeStands: 33510,
  destroy: 33512,
  die: 33515,
  move: 33600,
  jump: 33603,
  warp: 34003,
  money: 34013,
  gates: 48270,
  cross: 48271,
  beside: 48272,
  savePoint: 304101,
  warpToPoint: 304103,
  defaultPoint: 304104,
} as const;

export const WarpKind = { loaded: 2, portal: 4 } as const;

const frame = (id: number, body: Uint8Array): Frame => ({ id, body });

export interface XY {
  x: number;
  y: number;
}

interface Bars {
  hp: number;
  mp: number;
  maxHp: number;
  maxMp: number;
  moveSpeed: number;
  attackSpeed: number;
}

export interface NpcView extends Bars {
  objectId: number;
  templateId: number;
  at: XY;
  to: XY;
  dead: boolean;
}

export function npcFrame(present: boolean, n: NpcView): Frame {
  const w = new Writer(70).header(0).u32(16, n.objectId).u32(20, n.templateId);
  w.f32(24, n.at.x).f32(28, n.at.y).f32(40, n.to.x).f32(44, n.to.y);
  w.u16(56, n.hp).u16(58, n.mp).u16(60, n.maxHp).u16(62, n.maxMp).u16(64, n.moveSpeed).u16(66, n.attackSpeed);
  w.u8(69, n.dead ? 9 : 0);
  return frame(present ? WorldMessage.npcPresent : WorldMessage.createNpc, w.body);
}

export interface MonsterView extends NpcView {
  /** `ms` is what is left of it. */
  effects: Effect[];
}

const EFFECTS_MAX = 20;

export const writeEffect = (w: Writer, a: number, e: Effect): Writer =>
  w.u16(a, e.id & 0xffff).u32(a + 2, e.p0 >>> 0).u32(a + 6, e.p1 >>> 0).u32(a + 10, e.p2 >>> 0).u32(a + 20, e.ms >>> 0);

function writeEffects(w: Writer, a: number, all: Effect[]): void {
  const effects = all.slice(0, EFFECTS_MAX);
  w.u32(a, effects.length);
  effects.forEach((e, i) => writeEffect(w, a + 4 + i * 24, e));
}

export function monsterFrame(present: boolean, m: MonsterView): Frame {
  const w = new Writer(554).header(0).f32(16, m.at.x).f32(20, m.at.y).f32(32, m.to.x).f32(36, m.to.y);
  w.u16(48, m.hp).u16(50, m.mp).u16(52, m.maxHp).u16(54, m.maxMp).u16(56, m.moveSpeed).u16(58, m.attackSpeed);
  w.u32(60, m.objectId).u32(64, m.templateId).u8(69, m.dead ? 9 : 0);
  writeEffects(w, 70, m.effects);
  return frame(present ? WorldMessage.monsterPresent : WorldMessage.createMonster, w.body);
}

export interface PlayerView extends Bars {
  objectId: number;
  at: XY;
  to: XY;
  name: string;
  classId: number;
  level: number;
  gender: number;
  face: number;
  faceVariant: number;
  hairStyle: number;
  hairColor: number;
  state: number;
  equipment: (Item | null)[];
  pk: number;
  /** `ms` is what is left of it. */
  effects: Effect[];
}

export function playerFrame(present: boolean, p: PlayerView, enc: TextCodec): Frame {
  const w = new Writer(1448, enc).header(p.objectId).f32(16, p.at.x).f32(20, p.at.y).f32(32, p.to.x).f32(36, p.to.y);
  w.u16(48, p.hp).u16(50, p.mp).u16(52, p.maxHp).u16(54, p.maxMp).u16(56, p.moveSpeed).u16(58, p.attackSpeed);
  w.u32(60, p.objectId).text(64, 20, p.name).u8(85, p.classId).u16(86, p.level);
  w.u8(109, p.gender).u8(110, 1).u8(111, p.face).u8(112, p.hairStyle).u8(113, p.hairColor).u8(114, p.faceVariant);
  w.u16(117, p.state & 0xffff);
  p.equipment.slice(0, 13).forEach((item, i) => item && writeItem(w, 120 + i * 64, item));
  w.u32(952, p.objectId).u32(956, p.pk >>> 0);
  writeEffects(w, 964, p.effects);
  return frame(present ? WorldMessage.playerPresent : WorldMessage.createPlayer, w.body);
}

export interface NodeView {
  objectId: number;
  templateId: number;
  at: XY;
}

export const nodeFrame = (present: boolean, n: NodeView): Frame =>
  frame(
    present ? WorldMessage.nodeStands : WorldMessage.nodeAppears,
    new Writer(40).header(0).u32(16, n.objectId).u32(20, n.templateId).f32(28, n.at.x).f32(32, n.at.y).body,
  );

export interface GroundView {
  objectId: number;
  itemId: number;
  count: number;
  at: XY;
  ownerId: number;
  partyId: number;
}

export const groundFrame = (dropped: boolean, g: GroundView): Frame =>
  frame(
    dropped ? WorldMessage.itemDrops : WorldMessage.itemLies,
    new Writer(68)
      .header(0)
      .u32(16, g.objectId)
      .u32(20, g.itemId)
      .u32(24, g.count)
      .f32(44, g.at.x)
      .f32(48, g.at.y)
      .u32(60, g.ownerId)
      .u32(64, g.partyId).body,
  );

export const destroyFrame = (objectId: number): Frame =>
  frame(ServerMessage.DestroyMapObject, new Writer(20).header(objectId).u32(16, objectId).body);

export const dieFrame = (objectId: number, killerId: number): Frame =>
  frame(ServerMessage.DieMapObject, new Writer(24).header(0).u32(16, objectId).u32(20, killerId).body);

export function moveFrame(objectId: number, to: XY, at: XY, flag: number, id: number = WorldMessage.move): Frame {
  const dx = to.x - at.x;
  const dy = to.y - at.y;
  const len = Math.hypot(dx, dy);
  const w = new Writer(57).header(objectId).f32(16, to.x).f32(20, to.y).f32(32, at.x).f32(36, at.y);
  if (len > 0) w.f32(48, dx / len).f32(52, dy / len);
  return frame(id, w.u8(56, flag).body);
}

export const gateFrame = (id: number, charId: number, mapId: number, result: number): Frame =>
  frame(id, new Writer(24).header(charId).u32(16, mapId).u32(20, result).body);

export const besideFrame = (fromMap: number, inner: Frame): Frame =>
  frame(
    WorldMessage.beside,
    new Writer(24 + inner.body.length).header(0).u32(16, fromMap).u32(20, inner.id).bytes(24, inner.body).body,
  );

const COPY_STEP = 1_000_000;
/** The id inside the server of the nth private copy of a map; the client and the DB only ever know the map itself. */
export const copyOf = (mapId: number, n: number): number => mapId + n * COPY_STEP;
export const isCopy = (mapId: number): boolean => mapId >= COPY_STEP;
export const baseMap = (mapId: number): number => mapId % COPY_STEP;

export const warpFrame = (charId: number, tileX: number, tileY: number, kind: number, mapId: number): Frame =>
  frame(
    WorldMessage.warp,
    new Writer(30).header(charId).u32(16, charId).u16(22, tileX).u16(24, tileY).u16(26, kind).u16(28, baseMap(mapId) & 0xffff).body,
  );

/** What a slot of the return points holds now; map 0 is an empty one. */
export const pointFrame = (charId: number, slot: number, p: SavedPoint, enc: TextCodec): Frame =>
  frame(
    WorldMessage.savePoint,
    new Writer(70, enc).header(charId).u8(24, slot).u8(25, p.unlocked ? 1 : 0).u32(26, p.mapId).u32(30, p.tileX).u32(34, p.tileY).text(38, 32, p.name).body,
  );

export const defaultPointFrame = (charId: number, slot: number, result = 0): Frame =>
  frame(WorldMessage.defaultPoint, new Writer(25).header(charId).u32(20, result).u8(24, slot).body);

export const moneyFrame = (charId: number, total: number): Frame =>
  frame(
    WorldMessage.money,
    new Writer(84).header(charId).u32(24, 1).u32(28, total >>> 0).u32(32, Math.floor(total / 2 ** 32)).body,
  );
