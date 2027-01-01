import { Writer } from "@laxelore/protocol/writer.js";
import { ServerMessage } from "@laxelore/protocol/ids.js";
import type { Frame } from "@laxelore/protocol/framing.js";
import type { DerivedStats } from "../../core/wire.js";
import type { CharacterRow } from "../../core/session.js";
import type { Effect } from "../items/data.js";
import { writeEffect, type XY } from "../world/wire.js";

const frame = (id: number, body: Uint8Array): Frame => ({ id, body });
const u64 = (w: Writer, a: number, v: number): Writer => w.u32(a, v >>> 0).u32(a + 4, Math.floor(v / 2 ** 32));

export const CombatMessage = { gauge: 34051, skillBook: 34015, resisted: 48220 } as const;

export const Outcome = { none: 0, hit: 0x200000, combo: 0x200001, critical: 0x200002, miss: 0x10000, block: 0x20000 } as const;

export const ATTACK_SIZE = 705;
/** What fits into the message; how many a blow may have is in the protocol's combat-rules.ts. */
export const MAX_TARGETS = 32;

export interface TargetResult {
  objectId: number;
  outcome: number;
  value: number;
  hp: number;
  mp: number;
}

export function attackReply(f: Frame, error: number, hp: number, mp: number, targets: TargetResult[] | null): Frame {
  const body = new Uint8Array(ATTACK_SIZE - 4);
  body.set(f.body.subarray(0, body.length));
  const v = new DataView(body.buffer);
  const at = (a: number): number => a - 4;
  v.setUint32(at(24), error >>> 0, true);
  v.setUint16(at(28), hp, true);
  v.setUint16(at(30), mp, true);
  if (targets) {
    v.setUint8(at(64), targets.length);
    targets.forEach((t, i) => {
      const a = 65 + i * 20;
      v.setUint32(at(a), t.objectId, true);
      v.setUint32(at(a + 4), t.outcome >>> 0, true);
      v.setUint32(at(a + 8), t.value >>> 0, true);
      v.setUint16(at(a + 12), t.hp, true);
      v.setUint16(at(a + 14), t.mp, true);
    });
  }
  return frame(f.id, body);
}

export const useItemReply = (charId: number, code: number, error: number, hp: number, mp: number): Frame =>
  frame(ServerMessage.UseItem, new Writer(ATTACK_SIZE).header(charId).u32(16, code).u32(24, error >>> 0).u16(28, hp).u16(30, mp).body);

export function monsterAttack(monsterId: number, hp: number, mp: number, at: XY, t: TargetResult): Frame {
  const w = new Writer(ATTACK_SIZE).header(monsterId).u16(28, hp).u16(30, mp).f32(32, at.x).f32(36, at.y).f32(48, at.x).f32(52, at.y).u8(64, 1);
  w.u32(65, t.objectId).u32(69, t.outcome).u32(73, t.value).u16(77, t.hp).u16(79, t.mp);
  return frame(ServerMessage.UseItem, w.body);
}

export const expFrame = (charId: number, total: number, fromKill: boolean): Frame =>
  frame(ServerMessage.UpdateExp, u64(new Writer(36).header(charId), 16, total).u8(32, fromKill ? 1 : 0).body);

export const gaugeFrame = (charId: number, value: number): Frame =>
  frame(CombatMessage.gauge, new Writer(20).header(charId).u32(16, value).body);

export function levelFrame(charId: number, level: number, own?: { exp: number; statPoints: number }): Frame {
  const w = new Writer(35).header(charId).u16(20, level);
  if (own) u64(w, 22, own.exp).u16(30, own.statPoints);
  return frame(ServerMessage.UpdateLevel, w.body);
}

export const EffectOp = { added: 0, removed: 1, refreshed: 2 } as const;

export function effectFrame(objectId: number, op: number, e: Effect, remainingMs: number): Frame {
  const w = new Writer(52).header(objectId).u32(16, op);
  if (op === EffectOp.removed) w.u16(20, e.id & 0xffff);
  else writeEffect(w, 20, { ...e, ms: remainingMs });
  return frame(ServerMessage.UpdateEffect, w.body);
}

/** Damage that is no blow. */
export const injuryFrame = (objectId: number, damage: number, hp: number, mp: number): Frame =>
  frame(ServerMessage.UpdateInjurious, new Writer(24).header(objectId).u32(16, damage).u16(20, hp).u16(22, mp).body);

/** As readHoldLimit of the client's host/effects.ts takes it: at 0 percent it writes "Immune", else "Resisted". */
export const resistedFrame = (objectId: number, effectId: number, percent: number): Frame =>
  frame(CombatMessage.resisted, new Writer(24).header(objectId).u32(16, objectId).u16(20, effectId).u16(22, percent).body);

export function skillBookFrame(charId: number, skills: number[], skillPoints: number): Frame {
  const w = new Writer(98).header(charId);
  skills.slice(0, 36).forEach((s, i) => w.u16(24 + i * 2, s));
  return frame(CombatMessage.skillBook, w.u16(96, skillPoints).body);
}

/** Type 1 on the spot, 2 at the return point, 3 only offers it, by the caster. */
export const resurrectFrame = (charId: number, type: number, hp: number, mp: number, exp: number, mapId: number, casterId = 0): Frame =>
  frame(
    ServerMessage.Resurrect,
    new Writer(52).header(charId).u8(24, type).u32(25, casterId).u16(33, hp).u16(37, mp).u32(41, exp >>> 0).u32(45, mapId).body,
  );

export function charUiFrame(c: CharacterRow, d: DerivedStats, weight: number): Frame {
  const w = new Writer(197).header(c.id);
  const a = 16;
  w.u8(a + 1, c.classId).u16(a + 2, c.level);
  u64(w, a + 4, c.exp);
  u64(w, a + 12, c.money);
  [c.strength, c.condition, c.agility, c.intelligence, c.wisdom].forEach((s, i) => w.u16(a + 20 + i * 2, s));
  w.u16(a + 30, Math.min(c.hp, d.maxHp)).u16(a + 32, Math.min(c.mp, d.maxMp)).u16(a + 34, c.statPoints).u16(a + 37, c.skillPoints);
  w.u8(a + 39, c.gender).u8(a + 40, 1).u8(a + 41, c.face).u8(a + 42, c.faceVariant).u8(a + 43, c.hairStyle).u8(a + 44, c.hairColor);
  w.u32(a + 67, weight).u32(a + 71, c.tendency >>> 0);
  c.bonus.slice(0, 5).forEach((s, i) => w.u16(179 + i * 2, s & 0xffff));
  const x = 95;
  w.u16(x, d.maxWeight).u16(x + 4, d.meleeAttack[0]).u16(x + 6, d.meleeAttack[1]);
  w.u16(x + 10, d.rangedAttack[0]).u16(x + 12, d.rangedAttack[1]);
  w.u16(x + 16, d.magicAttack[0]).u16(x + 18, d.magicAttack[1]);
  w.u16(x + 20, d.defense).u16(x + 30, d.magicDefense);
  w.u16(x + 32, d.moveSpeed).u16(x + 34, d.attackSpeed).u16(x + 36, d.maxHp).u16(x + 38, d.maxMp);
  w.u16(x + 75, d.weaponRange);
  return frame(ServerMessage.UpdateCharUi, w.body);
}
