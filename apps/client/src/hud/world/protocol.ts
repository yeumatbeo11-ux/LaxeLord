import { Reader } from "@laxelore/protocol/reader.js";
import { Writer } from "@laxelore/protocol/writer.js";
import {
  decodeLevelUp,
  decodeMyCharacter,
  decodeNpc,
  decodeRequestFailed,
  decodeStats,
  decodeVitals,
  decodeWarp,
} from "@laxelore/protocol/wire.js";
import type { QuestDef } from "./data.js";

export const WorldOpcode = {
  initMChar: 31021,
  createNpc: 33503,
  createNpcPresent: 33509,
  destroyMapObject: 33512,
  createGate: 33513,
  createGatePresent: 33514,
  warp: 34003,
  updateMoney: 34013,
  process: 34017,
  updateCharUi: 34022,
  updateHpMp: 34023,
  updateLevel: 34026,
  questBook: 34030,
  questProgress: 34031,
  errorCode: 34050,
  selectTarget: 34065,
  releaseTarget: 34066,
  updatePromote: 9432,
  dungeon: 48440,
  classQuests: 310001,
  savePoint: 304101,
  removePoint: 304102,
  warpToPoint: 304103,
  defaultPoint: 304104,
} as const;

export const ProcessKind = { complete: 800, accept: 801, abandon: 803, offer: 807 } as const;

export const WarpType = { loaded: 2, portal: 4, walked: 48 } as const;

export const NO_CHOICE = 4294967295;

export interface QuestBlock {
  what: number;
  targets: [number, number, number];
  remaining: [number, number, number];
  text: number;
  npc: number;
}

export interface ReturnPoint {
  slot: number;
  unlocked: boolean;
  mapId: number;
  tileX: number;
  tileY: number;
  name: string;
}

export type WorldMessage =
  | {
      t: "init";
      charId: number;
      serial: number;
      name: string;
      mapId: number;
      tileX: number;
      tileY: number;
      dead: boolean;
      classId: number;
      level: number;
      money: number;
      points: ReturnPoint[];
      defaultPoint: number;
    }
  | { t: "npc"; objectId: number; templateId: number; x: number; y: number }
  | { t: "gate"; objectId: number; templateId: number; x: number; y: number }
  | { t: "gone"; objectId: number }
  | { t: "questBook"; completed: number[]; active: { questId: number; block: QuestBlock }[] }
  | { t: "questProgress"; questId: number; block: QuestBlock }
  | { t: "process"; objectId: number; result: number; subtype: number; npcTemplate: number; questId: number; arg: number }
  | { t: "promote"; classId: number; objectId: number }
  | { t: "charUi"; classId: number; level: number; money: number }
  | { t: "level"; objectId: number; level: number }
  | { t: "hp"; objectId: number; hp: number }
  | { t: "warp"; type: number; mapId: number; tileX: number; tileY: number }
  | { t: "money"; total: number }
  | { t: "error"; messageId: number; code: number }
  | { t: "pointSaved"; result: number; point: ReturnPoint }
  | { t: "pointRemoved"; result: number; slot: number }
  | { t: "pointDefault"; result: number; slot: number };

export const readQuestBlock = (r: Reader, a: number): QuestBlock => ({
  what: r.u32(a),
  targets: [r.u32(a + 4), r.u32(a + 12), r.u32(a + 20)],
  remaining: [r.i32(a + 8), r.i32(a + 16), r.i32(a + 24)],
  text: r.u32(a + 28),
  npc: r.u32(a + 32),
});

export const readPoint = (r: Reader, a: number, slot: number): ReturnPoint => ({
  slot,
  unlocked: r.u8(a) !== 0,
  mapId: r.u32(a + 1),
  tileX: r.u32(a + 5),
  tileY: r.u32(a + 9),
  name: r.text(a + 13, 32),
});

export function decodeWorldMessage(packet: { id: number; body: Uint8Array }): WorldMessage | null {
  const r = new Reader(packet);
  switch (packet.id) {
    case WorldOpcode.initMChar: {
      const { charId, serial, name, mapId, tileX, tileY, dead, stats } = decodeMyCharacter(r);
      return {
        t: "init",
        charId,
        serial,
        name,
        mapId,
        tileX,
        tileY,
        dead,
        classId: stats.classId,
        level: stats.level,
        money: stats.money,
        points: Array.from({ length: 9 }, (_, i) => readPoint(r, 1388 + i * 45, i)),
        defaultPoint: r.u8(1793),
      };
    }
    case WorldOpcode.createNpc:
    case WorldOpcode.createNpcPresent: {
      const { objectId, templateId, position } = decodeNpc(r, true);
      return { t: "npc", objectId, templateId, x: position.x, y: position.y };
    }
    case WorldOpcode.createGate:
    case WorldOpcode.createGatePresent:
      return { t: "gate", objectId: r.u32(16), templateId: r.u32(20), x: r.f32(28), y: r.f32(32) };
    case WorldOpcode.destroyMapObject:
      return { t: "gone", objectId: r.u32(16) };
    case WorldOpcode.questBook: {
      const bits = r.bytes(1145, 128);
      const completed: number[] = [];
      bits.forEach((byte, i) => {
        for (let bit = 0; bit < 8; bit++) if ((byte >> bit) & 1) completed.push(1e4 + (i * 8 + bit) * 10);
      });
      return {
        t: "questBook",
        completed,
        active: r
          .list(20, 25, 45, (a) => ({ questId: r.u32(a), block: readQuestBlock(r, a + 9) }))
          .filter((quest) => quest.questId !== 0),
      };
    }
    case WorldOpcode.questProgress:
      return { t: "questProgress", questId: r.u32(16), block: readQuestBlock(r, 20) };
    case WorldOpcode.process:
      return {
        t: "process",
        objectId: r.u32(8),
        result: r.i32(16),
        subtype: r.u32(20),
        npcTemplate: r.u32(56),
        questId: r.u32(88),
        arg: r.u32(92),
      };
    case WorldOpcode.updatePromote:
      return { t: "promote", classId: r.u16(4), objectId: r.u32(6) };
    case WorldOpcode.updateCharUi: {
      const { classId, level, money } = decodeStats(r);
      return { t: "charUi", classId, level, money };
    }
    case WorldOpcode.updateLevel:
      return { t: "level", objectId: r.u32(8), level: decodeLevelUp(r).level };
    case WorldOpcode.updateHpMp: {
      const { objectId, hp } = decodeVitals(r);
      return { t: "hp", objectId, hp };
    }
    case WorldOpcode.warp: {
      const { type, mapId, tileX, tileY } = decodeWarp(r);
      return { t: "warp", type, mapId, tileX, tileY };
    }
    case WorldOpcode.updateMoney:
      return r.i32(16) === 0 && r.u32(24) === 1 ? { t: "money", total: r.i64(28) } : null;
    case WorldOpcode.errorCode:
      return { t: "error", ...decodeRequestFailed(r) };
    case WorldOpcode.savePoint:
      return { t: "pointSaved", result: r.i32(20), point: readPoint(r, 25, r.u8(24)) };
    case WorldOpcode.removePoint:
      return { t: "pointRemoved", result: r.i32(20), slot: r.u8(24) };
    case WorldOpcode.defaultPoint:
      return { t: "pointDefault", result: r.i32(20), slot: r.u8(24) };
    default:
      return null;
  }
}

export const QUEST_DO: Record<string, number> = { kill: 1400, boss: 1500, collect: 1600, tame: 4910 };

export interface ClassQuestJson {
  id: number;
  class: number;
  level: number;
  title: string;
  goal: string;
  start: number;
  end: number;
  exp: number;
  money: number;
  items: [number, number][];
  pick: number[];
  promotes?: boolean;
  after?: number;
  next?: number;
  do?: string;
  need?: [number, number][];
  give: [number, number][];
  offer: string;
  progress: string;
  notyet: string;
  complete: string;
}

export function readClassQuests({ id, body }: { id: number; body: Uint8Array }): { quests: QuestDef[]; story: Record<string, string[]> } | null {
  if ((id !== WorldOpcode.classQuests && id !== WorldOpcode.dungeon) || body.byteLength <= 12) return null;
  let quests: unknown;
  try {
    quests = (JSON.parse(new TextDecoder().decode(body.subarray(12))) as { quests?: unknown }).quests;
  } catch {
    return null;
  }
  return Array.isArray(quests) ? convertClassQuests(quests as ClassQuestJson[]) : null;
}

export function convertClassQuests(quests: ClassQuestJson[]): { quests: QuestDef[]; story: Record<string, string[]> } {
  return {
    quests: quests.map(
      (q) =>
        ({
          id: q.id,
          class: q.class,
          level: q.level,
          title: q.title,
          goal: q.goal,
          start: q.start,
          end: q.end,
          reward: {
            exp: q.exp,
            money: q.money,
            ...(q.items.length && { items: q.items }),
            ...(q.pick.length && { pick: q.pick.map((item) => [item, 1] as [number, number]) }),
            ...(q.promotes && { promotes: true }),
          },
          ...(q.after && { after: q.after }),
          ...(q.next && { next: q.next }),
          ...(q.do && { what: QUEST_DO[q.do], need: q.need }),
          ...(q.give.length && { bring: q.give }),
        }) as QuestDef,
    ),
    story: Object.fromEntries(quests.map((q) => [q.id, [q.offer, q.progress, q.notyet, q.complete]])),
  };
}

const processBody = (subtype: number, questId: number): Writer => new Writer(96).header(0).u32(20, subtype).u32(88, questId);

export const acceptQuestMessage = (npcTemplate: number, questId: number): { id: number; body: Uint8Array } => ({
  id: WorldOpcode.process,
  body: processBody(ProcessKind.accept, questId).u32(56, npcTemplate).body,
});

export const completeQuestMessage = (
  serial: number,
  npcTemplate: number,
  questId: number,
  choice: number = NO_CHOICE,
): { id: number; body: Uint8Array } => ({
  id: WorldOpcode.process,
  body: processBody(ProcessKind.complete, questId).u32(24, serial).u32(56, npcTemplate).u32(92, choice).body,
});

export const abandonQuestMessage = (serial: number, questId: number): { id: number; body: Uint8Array } => ({
  id: WorldOpcode.process,
  body: processBody(ProcessKind.abandon, questId).u32(24, serial).body,
});

export const selectTargetMessage = (objectId: number): { id: number; body: Uint8Array } => ({
  id: WorldOpcode.selectTarget,
  body: new Writer(16).header(objectId).body,
});

export const releaseTargetMessage = (objectId: number): { id: number; body: Uint8Array } => ({
  id: WorldOpcode.releaseTarget,
  body: new Writer(16).header(objectId).body,
});

export const travelMessage = (charId: number, serial: number, from: number, to: number): { id: number; body: Uint8Array } => ({
  id: WorldOpcode.warp,
  body: new Writer(30).header(charId).u32(16, serial).u16(22, from).u16(24, to).u16(26, WarpType.portal).body,
});

const pointMessage =
  (id: number) =>
  (charId: number, slot: number): { id: number; body: Uint8Array } => ({
    id,
    body: new Writer(25).header(charId).u8(24, slot).body,
  });

export const removePointMessage = pointMessage(WorldOpcode.removePoint);
export const warpToPointMessage = pointMessage(WorldOpcode.warpToPoint);
export const defaultPointMessage = pointMessage(WorldOpcode.defaultPoint);

export function savePointMessage(
  charId: number,
  point: { mapId: number; tileX: number; tileY: number; name: string },
): { id: number; body: Uint8Array } {
  const w = new Writer(70).header(charId);
  return { id: WorldOpcode.savePoint, body: w.u32(26, point.mapId).u32(30, point.tileX).u32(34, point.tileY).text(38, 32, point.name).body };
}
