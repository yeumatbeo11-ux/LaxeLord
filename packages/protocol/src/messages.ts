import { Reader } from "./reader.js";
import { ClientMessage, ServerMessage } from "./ids.js";
import type { Frame } from "./framing.js";
import {
  decodeAnnounce,
  decodeAttack,
  decodeChat,
  decodeDeath,
  decodeDisappear,
  decodeEffectChange,
  decodeExp,
  decodeInjurious,
  decodeLevelUp,
  decodeMonster,
  decodeMotion,
  decodeMove,
  decodeMyCharacter,
  decodeNpc,
  decodePlayer,
  decodeQuickSlot,
  decodeRequestFailed,
  decodeResurrect,
  decodeSkillBook,
  decodeStats,
  decodeVitals,
  decodeWarp,
  encodeAcceptResurrect,
  encodeAttack,
  encodeChat,
  encodeEmpty,
  encodeMotion,
  encodeMove,
  encodeProcessRequest,
  type Appearance,
  type Effect,
  type EffectOp,
  type Outcome,
  type QuickSlot,
  type Stats,
  type WireItem,
} from "./wire.js";

const SKILL_PLACE = 33601;
const DESTROY_OBJECT_2 = 33511;
const CHANGE_ACTION = 34064;
const EMOTE = 34056;

export interface Vitals {
  curHp: number;
  curMp: number;
  maxHp: number;
  maxMp: number;
}
export interface XY {
  x: number;
  y: number;
}
export interface MsgAppearance {
  sex: number;
  face: number;
  hairStyle: number;
  hairColor: number;
  eye: number;
  bodySize: number;
}
export interface MsgEffect {
  id: number;
  p0: number;
  p1: number;
  p2: number;
  remainingMs: number | null;
}
export interface Blocks extends Vitals {
  classId: number;
  level: number;
  exp: number;
  money: number;
  stats: number[];
  statPoints: number;
  skillPoints: number;
  moveSpeed: number;
  attackSpeed: number;
  weaponRangeCells: number;
}
export type QuickEntry = QuickSlot & { slot: number };
export interface MapObjectBase extends Vitals {
  appears: boolean;
  objectId: number;
  dead: boolean;
  pos: XY;
  dest: XY;
  moveSpeed: number;
}

const vitals = (v: { hp: number; mp: number; maxHp: number; maxMp: number }): Vitals => ({
  curHp: v.hp,
  curMp: v.mp,
  maxHp: v.maxHp,
  maxMp: v.maxMp,
});
const itemIds = (items: (WireItem | null)[]): number[] => items.map((i) => i?.itemId ?? 0);
const appearance = ({ gender, face, hairStyle, hairColor }: Appearance): MsgAppearance => ({
  sex: gender,
  face,
  hairStyle,
  hairColor,
  eye: 1,
  bodySize: 0,
});
const effect = ({ id, params: [p0, p1, p2], remainingMs }: Effect): MsgEffect => ({ id, p0, p1, p2, remainingMs });
const quickEntry = (raw: number): QuickEntry => ({ slot: (raw >>> 24) & 63, ...decodeQuickSlot(raw) });
const blocks = (s: Stats): Blocks => ({
  classId: s.classId,
  level: s.level,
  exp: s.exp,
  money: s.money,
  stats: [s.strength, s.condition, s.agility, s.intelligence, s.wisdom],
  ...vitals(s),
  statPoints: s.statPoints,
  skillPoints: s.skillPoints,
  moveSpeed: s.moveSpeed,
  attackSpeed: s.attackSpeed,
  weaponRangeCells: s.weaponRange,
});
const mapObject = (o: {
  fresh: boolean;
  objectId: number;
  dead: boolean;
  position: XY;
  destination: XY;
  moveSpeed: number;
  hp: number;
  mp: number;
  maxHp: number;
  maxMp: number;
}): MapObjectBase => ({
  appears: o.fresh,
  objectId: o.objectId,
  dead: o.dead,
  pos: { x: o.position.x, y: o.position.y },
  dest: { x: o.destination.x, y: o.destination.y },
  moveSpeed: o.moveSpeed,
  ...vitals(o),
});

const EQUIPMENT_CONTAINER = 3;
const OP_DROP = 2;
const OP_PICK_UP = 9;
const PLACES = [20, 97];
const PLACE = { container: 8, slot: 12, itemId: 13 };

export interface EquipChange {
  slot: number;
  itemId: number;
}

export type ServerMsg =
  | { t: "unknown"; id: number; size: number }
  | { t: "warp"; charId: number; tileX: number; tileY: number; type: number; mapId: number }
  | {
      t: "initMChar";
      charId: number;
      name: string;
      appearance: MsgAppearance;
      mapId: number;
      tileX: number;
      tileY: number;
      blocks: Blocks;
      skillBook: number[];
      quick: QuickEntry[];
      equip: number[];
      gameSecondOfDay: number;
      dead: boolean;
      sitting: boolean;
    }
  | { t: "pickedUp"; objectId: number }
  | { t: "updateEquip"; objectId: number; changes: EquipChange[]; weaponSet: number | null }
  | { t: "skillPlace"; objectId: number; pos: XY }
  | { t: "updateCharUI"; objectId: number; blocks: Blocks }
  | ({ t: "updateHpMp"; objectId: number } & Vitals)
  | (MapObjectBase & {
      t: "createPlayer";
      name: string;
      classId: number;
      level: number;
      appearance: MsgAppearance;
      sitting: boolean;
      attackSpeed: number;
      equip: number[];
      effects: MsgEffect[];
    })
  | (MapObjectBase & { t: "createMonster"; templateId: number; attackSpeed: number; effects: MsgEffect[] })
  | (MapObjectBase & { t: "createNpc"; templateId: number })
  | { t: "destroyObject"; objectId: number }
  | { t: "dieObject"; deadId: number; killerId: number }
  | { t: "setTargetPos"; jump: boolean; objectId: number; dest: XY; cur: XY; dirX: number; dirY: number }
  | { t: "changeMotion"; objectId: number; motion: number; moveSpeed: number; attackSpeed: number }
  | { t: "emote"; objectId: number; emote: number }
  | { t: "changeAction"; objectId: number; moveMode: number; moveSpeed: number; attackSpeed: number }
  | {
      t: "attack";
      skill: boolean;
      casterId: number;
      code: number;
      error: number;
      casterHp: number;
      casterMp: number;
      targets: { targetId: number; outcome: Outcome; value: number; hp: number; mp: number }[];
    }
  | { t: "updateExp"; charId: number; totalExp: number; fromKill: boolean }
  | { t: "updateLevel"; charId: number; level: number; statPoints: number }
  | { t: "updateSkillBook"; error: number; skillBook: number[]; skillPoints: number }
  | { t: "updateEffect"; objectId: number; op: EffectOp; effect: MsgEffect }
  | { t: "updateInjurious"; objectId: number; damage: number; hp: number }
  | {
      t: "resurrect";
      charId: number;
      error: number;
      type: number;
      casterId: number;
      hp: number;
      mp: number;
      exp: number;
      mapId: number;
    }
  | { t: "updateQuick"; error: number; op: number; a: QuickEntry; b: QuickEntry }
  | { t: "chat"; charId: number; type: number; sender: string; target: string; text: string }
  | { t: "announce"; text: string }
  | { t: "requestFailed"; messageId: number; code: number };

export type ServerMsgOf<T extends ServerMsg["t"]> = Extract<ServerMsg, { t: T }>;

function decodeItemUpdate(r: Reader): ServerMsg | null {
  const op = r.u16(16);
  const weaponSet = op === 0 || op === 1 ? op : null;
  if (r.i16(18) !== 0 || op === OP_DROP) return null;
  if (op === OP_PICK_UP) return { t: "pickedUp", objectId: r.u32(8) };
  const changes =
    weaponSet === null
      ? PLACES.filter((a) => r.u32(a + PLACE.container) === EQUIPMENT_CONTAINER).map((a) => ({
          slot: r.u8(a + PLACE.slot),
          itemId: r.u32(a + PLACE.itemId),
        }))
      : [];
  return weaponSet === null && changes.length === 0
    ? null
    : { t: "updateEquip", objectId: r.u32(8), changes, weaponSet };
}

export function decodeMessage(frame: Frame): ServerMsg {
  const r = new Reader(frame);
  const unknown: ServerMsg = { t: "unknown", id: frame.id, size: r.size };
  switch (frame.id) {
    case ServerMessage.Warp: {
      const { charId, tileX, tileY, type, mapId } = decodeWarp(r);
      return { t: "warp", charId, tileX, tileY, type, mapId };
    }
    case ServerMessage.InitMChar: {
      const me = decodeMyCharacter(r);
      return {
        t: "initMChar",
        charId: me.charId,
        name: me.name,
        appearance: appearance(me.appearance),
        mapId: me.mapId,
        tileX: me.tileX,
        tileY: me.tileY,
        blocks: blocks(me.stats),
        skillBook: me.skills,
        quick: me.quickBar.map((q, slot) => ({ slot, ...q })),
        equip: itemIds(me.equipment),
        gameSecondOfDay: me.gameSecondOfDay,
        dead: me.dead,
        sitting: me.sitting,
      };
    }
    case ServerMessage.UpdateItem:
      return decodeItemUpdate(r) ?? unknown;
    case SKILL_PLACE:
      return { t: "skillPlace", objectId: r.u32(8), pos: { x: r.f32(16), y: r.f32(20) } };
    case ServerMessage.UpdateCharUi:
      return { t: "updateCharUI", objectId: r.u32(8), blocks: blocks(decodeStats(r)) };
    case ServerMessage.UpdateHpMp: {
      const v = decodeVitals(r);
      return { t: "updateHpMp", objectId: v.objectId, ...vitals(v) };
    }
    case ServerMessage.CreatePlayer:
    case ServerMessage.CreatePlayerPresent: {
      const p = decodePlayer(r, frame.id === ServerMessage.CreatePlayer);
      return {
        t: "createPlayer",
        ...mapObject(p),
        name: p.name,
        classId: p.classId,
        level: p.level,
        appearance: appearance(p.appearance),
        sitting: p.sitting,
        attackSpeed: p.attackSpeed,
        equip: itemIds(p.equipment),
        effects: p.effects.map(effect),
      };
    }
    case ServerMessage.CreateMonster:
    case ServerMessage.CreateMonsterPresent: {
      const m = decodeMonster(r, frame.id === ServerMessage.CreateMonster);
      return {
        t: "createMonster",
        ...mapObject(m),
        templateId: m.templateId,
        attackSpeed: m.attackSpeed,
        effects: m.effects.map(effect),
      };
    }
    case ServerMessage.CreateNpc:
    case ServerMessage.CreateNpcPresent: {
      const n = decodeNpc(r, frame.id === ServerMessage.CreateNpc);
      return { t: "createNpc", ...mapObject(n), templateId: n.templateId };
    }
    case ServerMessage.DestroyMapObject:
    case DESTROY_OBJECT_2:
      return { t: "destroyObject", ...decodeDisappear(r) };
    case ServerMessage.DieMapObject: {
      const { objectId, killerId } = decodeDeath(r);
      return { t: "dieObject", deadId: objectId, killerId };
    }
    case ServerMessage.SetTargetPos:
    case ServerMessage.SetJump: {
      const { objectId, destination, current, directionX, directionY } = decodeMove(r);
      return {
        t: "setTargetPos",
        jump: frame.id === ServerMessage.SetJump,
        objectId,
        dest: { x: destination.x, y: destination.y },
        cur: { x: current.x, y: current.y },
        dirX: directionX,
        dirY: directionY,
      };
    }
    case ServerMessage.ChangeMotion:
      return { t: "changeMotion", ...decodeMotion(r) };
    case EMOTE:
      return { t: "emote", objectId: r.u32(8), emote: r.u8(16) };
    case CHANGE_ACTION:
      return {
        t: "changeAction",
        objectId: r.u32(8),
        moveMode: r.u8(16),
        moveSpeed: r.u16(17),
        attackSpeed: r.u16(19),
      };
    case ServerMessage.UseItem:
    case ServerMessage.UseSkill: {
      const skill = frame.id === ServerMessage.UseSkill;
      const { casterId, code, error, casterHp, casterMp, targets } = decodeAttack(r, skill ? "skill" : "basic");
      return {
        t: "attack",
        skill,
        casterId,
        code,
        error,
        casterHp,
        casterMp,
        targets: targets.map(({ objectId, ...rest }) => ({ targetId: objectId, ...rest })),
      };
    }
    case ServerMessage.UpdateExp: {
      const { total, fromKill } = decodeExp(r);
      return { t: "updateExp", charId: r.u32(8), totalExp: total, fromKill };
    }
    case ServerMessage.UpdateLevel:
      return { t: "updateLevel", charId: r.u32(8), ...decodeLevelUp(r) };
    case ServerMessage.UpdateSkillBook: {
      const { error, skills, skillPoints } = decodeSkillBook(r);
      return { t: "updateSkillBook", error, skillBook: skills, skillPoints };
    }
    case ServerMessage.UpdateEffect: {
      const change = decodeEffectChange(r);
      return change
        ? { t: "updateEffect", objectId: change.objectId, op: change.op, effect: effect(change.effect) }
        : unknown;
    }
    case ServerMessage.UpdateInjurious: {
      const { objectId, damage, hp } = decodeInjurious(r);
      return { t: "updateInjurious", objectId, damage, hp };
    }
    case ServerMessage.Resurrect: {
      const { charId, error, type, casterId, hp, mp, exp, mapId } = decodeResurrect(r);
      return { t: "resurrect", charId, error, type, casterId, hp, mp, exp, mapId };
    }
    case ServerMessage.UpdateQuick:
      return {
        t: "updateQuick",
        error: r.u32(20),
        op: r.u32(24),
        a: quickEntry(r.u32(28)),
        b: quickEntry(r.u32(32)),
      };
    case ServerMessage.Chat: {
      const { objectId, ...rest } = decodeChat(r);
      return { t: "chat", charId: objectId, ...rest };
    }
    case ServerMessage.Announce:
      return { t: "announce", ...decodeAnnounce(r) };
    case ServerMessage.ReceiveErrorCode:
      return { t: "requestFailed", ...decodeRequestFailed(r) };
    default:
      return unknown;
  }
}

export type ClientMsg =
  | { t: "setTargetPos"; jump: boolean; objectId: number; dest: XYZ; cur: XYZ; dirX: number; dirY: number }
  | { t: "changeMotion"; charId: number; motion: number }
  | { t: "emote"; charId: number; emote: number }
  | {
      t: "attack";
      skill: boolean;
      casterId: number;
      code: number;
      casterHp: number;
      casterMp: number;
      casterPos: XYZ;
      targets: { targetId: number; hp: number; mp: number }[];
    }
  | { t: "selectTarget"; targetId: number }
  | { t: "releaseTarget"; targetId: number }
  | { t: "acceptRise"; charId: number; casterId: number }
  | { t: "processRequest"; objectId: number; subtype: number }
  | { t: "chat"; charId: number; type: number; target: string; text: string };

export interface XYZ {
  x: number;
  y: number;
  z: number;
}

export function encodeMessage(msg: ClientMsg, myName: string, openText = false, chatChars?: number): Frame | undefined {
  switch (msg.t) {
    case "setTargetPos":
      return {
        id: msg.jump ? ClientMessage.SetJump : ClientMessage.SetTargetPos,
        body: encodeMove({
          objectId: msg.objectId,
          destination: msg.dest,
          current: msg.cur,
          directionX: msg.dirX,
          directionY: msg.dirY,
        }),
      };
    case "changeMotion":
      return { id: ClientMessage.ChangeMotion, body: encodeMotion(msg.charId, msg.motion) };
    case "emote":
      return { id: EMOTE, body: encodeMotion(msg.charId, msg.emote) };
    case "attack":
      return {
        id: msg.skill ? ClientMessage.UseSkill : ClientMessage.UseItem,
        body: encodeAttack({
          casterId: msg.casterId,
          code: msg.code,
          hp: msg.casterHp,
          mp: msg.casterMp,
          position: msg.casterPos,
          targets: msg.targets.map(({ targetId, hp, mp }) => ({ objectId: targetId, hp, mp })),
        }),
      };
    case "selectTarget":
      return { id: ClientMessage.SelectTarget, body: encodeEmpty(msg.targetId) };
    case "releaseTarget":
      return { id: ClientMessage.ReleaseTarget, body: encodeEmpty(msg.targetId) };
    case "acceptRise":
      return { id: ClientMessage.Resurrect, body: encodeAcceptResurrect(msg.charId, msg.casterId) };
    case "processRequest":
      return { id: ClientMessage.ProcessRequest, body: encodeProcessRequest(msg.objectId, msg.subtype) };
    case "chat":
      return {
        id: ClientMessage.Chat,
        body: encodeChat(msg.charId, msg.type, myName, msg.target, msg.text, undefined, openText, chatChars),
      };
  }
}
