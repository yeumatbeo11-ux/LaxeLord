import { emoteById, emoteCode } from "../../data/emotes.js";
import { deathMs } from "../bodies.js";
import type { AnimName, Entity } from "./entity.js";

export const MONSTER_SEQ = { idle: 1, idle2: 2, walk: 6, run: 8, hit: 10, hitHeavy: 11, attack: 13, die: 16 } as const;

export const HUMAN_SEQ = {
  die: 7,
  dead: 8,
  hit: 5002,
  hitHeavy: 5001,
  sitDown: 3071,
  sit: 3072,
  getUp: 3073,
  collect: 10,
  jump: 36,
  air: 37,
  land: 38,
} as const;

export const JUMP_MS = 612;
const JUMP_RISE_MS = 400;
const LAND_MS = 830;
const RISE_MS = 450;
const SIT_MS = 1333;
const PICK_MS = 650;
const WALK_BELOW = 21;
const ATTACK_MAX_MS = 1150;
const HIT_MS = 700;
const DIE_MS = 2e3;
const LONG_IDLE_MS = 2e3;
const EMOTE_WAIT_MS = 5e3;
const PICK_AGAIN_MS = 600;
const HUMAN_IDLE_GAP = 12e4;
const LONG_IDLE_GAP = 6600;
const MONSTER_IDLE_GAP = 4e3;
export const MONSTER_ATTACK = MONSTER_SEQ.attack;

export const skillMs = (hit: number, clip: number | undefined): number => clip ?? (hit < 400 ? 2e3 : hit + 333);

export const attackMs = (speed: number, clip: number = ATTACK_MAX_MS): number => (speed > 0 ? Math.min(clip, speed) : clip);

export function setAnim(e: Entity, anim: AnimName, seq: number, now: number): void {
  if (e.anim !== anim || e.animSeq !== seq) {
    e.anim = anim;
    e.animSeq = seq;
    e.animRate = 1;
    e.animStartMs = now;
  }
}

export function play(e: Entity, anim: AnimName, seq: number, now: number, ms: number): void {
  e.anim = anim;
  e.animSeq = seq;
  e.animRate = 1;
  e.animMute = false;
  e.animStartMs = now;
  e.actionEndMs = now + ms;
}

export const jumping = (e: Entity, now: number): boolean => now - e.jumpStartMs < JUMP_MS;

export function startJump(e: Entity, now: number): boolean {
  if (
    e.kind !== "player" ||
    !e.alive ||
    e.gathering ||
    jumping(e, now) ||
    (now < e.actionEndMs && (e.anim === "attack" || e.anim === "skill"))
  ) {
    return false;
  }
  e.jumpStartMs = now;
  e.actionEndMs = 0;
  e.sitting = false;
  return true;
}

export function sitDown(e: Entity, now: number): void {
  if (e.human && e.alive && !e.sitting) {
    e.sitting = true;
    e.walking = e.gathering = false;
    e.actionEndMs = 0;
    e.emoteNext = 0;
    setAnim(e, "sit", HUMAN_SEQ.sitDown, now);
  }
}

export function getUp(e: Entity, now: number): void {
  if (!e.sitting) return;
  e.sitting = false;
  if (!e.alive || e.walking || e.anim !== "sit") return;
  const sat = e.animSeq === HUMAN_SEQ.sitDown ? Math.min(SIT_MS, now - e.animStartMs) : SIT_MS;
  play(e, "sit", HUMAN_SEQ.getUp, now - (SIT_MS - sat), SIT_MS);
}

export function flinch(e: Entity, heavy: boolean, now: number): void {
  if (
    !e.alive ||
    e.walking ||
    e.sitting ||
    e.gathering ||
    jumping(e, now) ||
    (now < e.actionEndMs && e.anim !== "appear" && e.anim !== "gather" && e.anim !== "rise" && e.anim !== "sit")
  ) {
    return;
  }
  const seq = e.human ? HUMAN_SEQ : MONSTER_SEQ;
  play(e, "hit", heavy ? seq.hitHeavy : seq.hit, now, HIT_MS);
}

export function longIdleOnce(e: Entity, now: number): void {
  const seq = e.longIdle;
  if (seq === 0 || e.form !== 0 || e.dead || e.sitting || e.walking) return;
  play(e, "appear", seq, now, LONG_IDLE_MS);
}

export function riseAppear(e: Entity, modelId: number | undefined, now: number): void {
  const ms = deathMs(modelId);
  if (ms !== 0 && e.kind === "monster" && !e.dead && !e.walking) play(e, "appear", 50, now, ms);
}

export function queueEmote(e: Entity, id: number, now: number): void {
  if (e.human && e.alive && emoteById(id)) {
    e.emoteNext = id;
    e.emoteUntilMs = now + EMOTE_WAIT_MS;
    playEmote(e, now);
  }
}

export function playEmote(e: Entity, now: number): void {
  const emote = emoteById(e.emoteNext);
  const free = now >= e.actionEndMs || e.actionEndMs === Infinity;
  if (!emote || e.walking || jumping(e, now) || (!free && (e.anim === "attack" || e.anim === "skill" || e.anim === "emote"))) {
    return;
  }
  const inTime = now <= e.emoteUntilMs;
  e.emoteNext = 0;
  if (inTime) {
    e.sitting = e.gathering = false;
    play(e, "emote", emoteCode(emote.id), now, emote.loops ? Infinity : emote.ms[+(e.sex === 2)]!);
  }
}

export function startDying(e: Entity, now: number): void {
  e.emoteNext = 0;
  setAnim(e, "die", e.human ? HUMAN_SEQ.die : MONSTER_SEQ.die, now);
}

export function lieDead(e: Entity, now: number): void {
  e.anim = "dead";
  e.animSeq = e.human ? HUMAN_SEQ.dead : MONSTER_SEQ.die;
  e.animStartMs = now - 6e4;
}

export function setGathering(e: Entity, on: boolean, now: number, at?: { x: number; y: number }): void {
  if (e.gathering === on || e.kind !== "player" || !e.alive) return;
  e.gathering = on;
  if (on) {
    e.walking = e.sitting = false;
    if (at) e.facing = Math.atan2(at.y - e.pos.y, at.x - e.pos.x);
    e.actionEndMs = 0;
    if (e.human) setAnim(e, "gather", HUMAN_SEQ.collect, now);
  } else if (!e.walking && e.human) play(e, "rise", HUMAN_SEQ.collect, now, RISE_MS);
}

export function pickUp(e: Entity, now: number): void {
  e.pickUntilMs = 0;
  if (e.walking && e.human) e.pickUntilMs = now + PICK_AGAIN_MS;
  if (!e.human || !e.alive || e.walking || e.sitting || e.gathering || jumping(e, now)) return;
  if (e.anim === "gather") e.actionEndMs = now + PICK_MS;
  else if (now >= e.actionEndMs || e.anim === "rise" || e.anim === "appear" || e.anim === "sit") {
    play(e, "gather", HUMAN_SEQ.collect, now, PICK_MS);
  }
}

export function animate(e: Entity, now: number, random: () => number): void {
  if (e.dead) {
    if (e.anim !== "die" || now - e.animStartMs < DIE_MS) return;
    if (e.human) setAnim(e, "dead", HUMAN_SEQ.dead, now);
    else e.anim = "dead";
    return;
  }
  if (e.emoteNext !== 0) playEmote(e, now);
  if (e.pickUntilMs !== 0 && !e.walking) {
    if (now <= e.pickUntilMs) pickUp(e, now);
    else e.pickUntilMs = 0;
  }
  if (now < e.actionEndMs) return;
  const sinceJump = now - e.jumpStartMs;
  if (e.human && sinceJump < (e.walking || e.sitting || e.gathering ? JUMP_MS : JUMP_MS + LAND_MS)) {
    setAnim(e, "jump", sinceJump < JUMP_RISE_MS ? HUMAN_SEQ.jump : sinceJump < JUMP_MS ? HUMAN_SEQ.air : HUMAN_SEQ.land, now);
  } else if (e.walking && !e.gliding) {
    if (e.walks) {
      setAnim(e, "walk", e.style.walk, now);
      return;
    }
    if (e.human) setAnim(e, "run", e.style.run, now);
    else if (e.moveSpeed < WALK_BELOW) setAnim(e, "walk", MONSTER_SEQ.walk, now);
    else setAnim(e, "run", MONSTER_SEQ.run, now);
  } else if (e.gathering && e.human) setAnim(e, "gather", HUMAN_SEQ.collect, now);
  else if (e.sitting) {
    if (e.anim !== "sit" || e.animSeq !== HUMAN_SEQ.sitDown || now - e.animStartMs >= SIT_MS) setAnim(e, "sit", HUMAN_SEQ.sit, now);
  } else if (e.anim === "gather") play(e, "rise", HUMAN_SEQ.collect, now, RISE_MS);
  else if (e.anim !== "idle") {
    setAnim(e, "idle", e.style.idle, now);
    e.idleSinceMs = now;
    e.nextIdleMs = now + (e.human ? HUMAN_IDLE_GAP : MONSTER_IDLE_GAP * (0.5 + random()));
  } else if (!(now < e.nextIdleMs || !e.holds.canAct(now))) {
    if (e.human) {
      const seq = e.longIdle;
      const r = random();
      if (seq !== 0) setAnim(e, "idle", seq + (r < 0.9 ? 0 : r < 0.98 ? 1 : 2), now);
      e.nextIdleMs = now + LONG_IDLE_GAP;
    } else {
      setAnim(e, "idle", random() < 0.2 ? MONSTER_SEQ.idle2 : MONSTER_SEQ.idle, now);
      e.nextIdleMs = now + MONSTER_IDLE_GAP;
    }
  }
}

export function restartAnim(e: Entity, now: number, random: () => number): void {
  e.anim = "appear";
  e.actionEndMs = 0;
  animate(e, now, random);
}
