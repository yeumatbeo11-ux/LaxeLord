import { MAX_AREA_TARGETS } from "@laxelore/protocol/combat-rules.js";
import type { Skill } from "../../data/game-data.js";
import { lookAlike } from "../../data/own.js";
import type { ServerMsgOf } from "@laxelore/protocol/messages.js";
import { attackMs, play, skillMs } from "./anim.js";
import type { Entity } from "./entity.js";
import { skillFlight, type Movement } from "./movement.js";
import type { Sim } from "./sim.js";

type AttackMsg = ServerMsgOf<"attack">;

const MONSTER_ATTACK_MS = new Map(
  Object.entries({
    1167: [10010, 10011, 10012, 10013, 10014, 10020, 10021, 10022, 10023, 10240, 10243, 20160, 20161],
    1333: [
      10050, 10051, 10052, 10053, 10060, 10061, 10062, 10063, 10110, 10111, 10112, 10113, 10140, 10141, 10142, 10143,
      10153, 10157, 10163, 10167, 10170, 10171, 10172, 10173, 10190, 10191, 10193, 10194, 10241, 10244, 10251, 10254,
      10261, 10263, 10265, 10267, 10270, 10271, 10280, 10281, 10290, 10291, 10292, 10293, 10301, 10302, 10303, 10305,
      10306, 10307, 10320, 10321, 20180, 20220,
    ],
    1500: [10080, 10081, 10082, 10083, 10152, 10156, 10162, 10166, 10382, 10385],
    1233: [10090, 10091, 10092, 10093, 20100],
    1667: [10130, 10131, 10132, 10133],
    2e3: [10150, 10154, 10160, 10164, 10380, 10383],
    2200: [10192, 10195],
    1200: [10200, 10201],
    1833: [10212, 10215],
    3267: [10242, 10245],
    1267: [10300, 10304],
  }).flatMap(([ms, ids]) => ids.map((id): [number, number] => [id, Number(ms)])),
);

export const attackRate = (templateId: number, attackSpeed: number): number =>
  attackSpeed > 0 ? Math.max(1, (MONSTER_ATTACK_MS.get(lookAlike(templateId)) ?? 0) / attackSpeed) : 1;

const SWING_SLACK = 50;
const reachShare = (target: Entity): number => (target.walking ? 0.4 : 0.9);
const WAY_GAP_MS = 200;
const MAX_WAYS = 5;
const AFTER_SWING_MS = 200;
const CASTERS = new Set([7, 0]);
const TOO_SOON = 1;
const TOO_SOON_TRIES = 3;
const ASK_TIMEOUT_MS = 3e3;
const STAND_MS = 500;
const ERROR_TEXTS: Record<number, string> = {
  54: "targetMissing",
  210: "notEnoughHp",
  211: "notEnoughMp",
  218: "notEnoughGauge",
  1805: "formNoSkills",
};
const SHOT_REACH = 15;

export const arrivalMs = (shot: { atMs: number; speed: number }, from: Entity, to: Entity): number =>
  shot.atMs + (Math.max(0, from.distanceTo(to.pos.x, to.pos.y) - SHOT_REACH) / shot.speed) * 1e3;

interface BasicAsk {
  loop: number;
  atMs: number;
  code: number;
  landsMs: number;
}

interface CastAsk {
  code: number;
  baseId: number;
  cost: number;
  atMs: number;
  loop: number;
}

export class Attacks {
  world: Sim;
  me: Entity;
  movement: Movement;
  rangeCells: () => number;
  coolsUntil: (code: number) => number;
  selected: () => number | null;
  loopTarget = 0;
  loop = 0;
  swinging = false;
  lastSwing = false;
  swingAtMs = 0;
  strikeAtMs = 0;
  landsMs = 0;
  tooSoon = 0;
  lastSwingMs = -Infinity;
  busyUntilMs = 0;
  cast: Skill | null = null;
  castTarget = 0;
  standUntilMs = 0;
  stays = false;
  toldFor = 0;
  basicAsked: BasicAsk[] = [];
  castsAsked: CastAsk[] = [];
  newWayAtMs = 0;
  wayFor = { x: 0, y: 0 };
  ways = 0;

  constructor(
    world: Sim,
    me: Entity,
    movement: Movement,
    rangeCells: () => number,
    coolsUntil: (code: number) => number,
    selected: () => number | null,
  ) {
    this.world = world;
    this.me = me;
    this.movement = movement;
    this.rangeCells = rangeCells;
    this.coolsUntil = coolsUntil;
    this.selected = selected;
  }

  get target(): number {
    return this.cast ? this.castTarget : this.loopTarget;
  }

  get busy(): boolean {
    return this.target !== 0 || this.swinging || this.basicAsked.length > 0 || this.castsAsked.length > 0;
  }

  get casting(): boolean {
    return this.cast !== null || this.castsAsked.length > 0 || this.standing;
  }

  get standing(): boolean {
    return this.standUntilMs !== 0;
  }

  attack(target: Entity): void {
    this.cast = null;
    this.lastSwing = false;
    if (this.loopTarget === target.id) return;
    this.cancel();
    if (this.movement.mode === "stick" || this.movement.wantsOn) this.movement.release();
    this.loopTarget = target.id;
    this.startWay();
  }

  useSkill(skill: Skill, target: Entity): void {
    if (this.castsAsked.some((c) => c.baseId === skill.baseId)) return;
    const refused = this.refusal(skill);
    if (refused) this.instead(skill, target, refused);
    else {
      this.cast = skill;
      this.castTarget = target.id;
      this.startWay();
      this.stays = false;
      if (this.standing) this.movement.forgetClick();
      else this.stepCast(skill);
    }
  }

  /** The swing under way still lands; a skill on its way is kept. */
  endLoop(): void {
    if (this.swinging) this.lastSwing = true;
    else if (this.cast) this.loopTarget = 0;
    else if (this.loopTarget !== 0) this.cancel();
  }

  cancel(): void {
    this.lastSwing = false;
    this.loopTarget = 0;
    this.loop++;
    this.cast = null;
    this.toldFor = this.tooSoon = 0;
    this.dropSwing();
    if (this.movement.mode === "approach") this.movement.halt();
  }

  turnAway(): void {
    const cast = this.standing ? this.cast : null;
    this.cancel();
    this.cast = cast;
    this.stays = true;
  }

  breakOff(): void {
    this.cancel();
    this.standUntilMs = 0;
    this.movement.forgetClick();
    this.movement.goOn(false);
  }

  forget(): void {
    this.cancel();
    this.standUntilMs = 0;
    this.basicAsked.length = this.castsAsked.length = 0;
    this.lastSwingMs = -Infinity;
    this.busyUntilMs = 0;
  }

  step(): void {
    const now = this.world.timeMs;
    while (this.basicAsked.length > 0 && now - this.basicAsked[0]!.atMs > ASK_TIMEOUT_MS) this.basicAsked.shift();
    while (this.castsAsked.length > 0 && now - this.castsAsked[0]!.atMs > ASK_TIMEOUT_MS) this.castsAsked.shift();
    if (this.standing) {
      if (now < this.standUntilMs) return;
      this.stoodLongEnough(this.castsAsked.length > 0);
    }
    if (this.cast) this.stepCast(this.cast);
    else if (this.loopTarget !== 0) this.stepLoop(now);
  }

  stoodLongEnough(resume: boolean): void {
    const { cast } = this;
    this.standUntilMs = 0;
    if (cast) {
      const target = this.world.find(this.castTarget);
      if (target && (target === this.me || this.inReach(target, this.rangeOf(cast)))) this.stepCast(cast);
      else if (this.stays) this.cast = null;
      if (this.standing) return;
    }
    this.movement.goOn(resume);
  }

  weaponChanged(): void {
    this.dropSwing();
  }

  asked(code: number): boolean {
    return code === 0 || code === this.me.weapon || this.basicAsked[0]?.code === code;
  }

  basicAnswered(msg: AttackMsg): number {
    const ask = this.basicAsked.shift();
    if (msg.error === 0) {
      this.tooSoon = 0;
      if (msg.targets[0]?.outcome === "multihit") this.strikeTwice();
      return ask ? Math.max(0, ask.landsMs - this.world.timeMs) : 0;
    }
    if (
      !(
        this.loopTarget === 0 ||
        (ask && ask.loop !== this.loop) ||
        (msg.error === TOO_SOON && ++this.tooSoon < TOO_SOON_TRIES)
      )
    ) {
      this.cancel();
      this.explain(msg.error);
    }
    return 0;
  }

  strikeTwice(): void {
    const { near } = this.me.style;
    if (!near || this.swinging || this.me.walking || this.me.anim !== "attack") return;
    play(this.me, "attack", near, this.world.timeMs, attackMs(this.me.attackSpeed, this.world.data.clipMs(near)));
    this.busyUntilMs = this.me.actionEndMs;
  }

  skillAnswered(msg: AttackMsg, skill: Skill | undefined): number {
    const index = this.castsAsked.findIndex((c) => c.code === msg.code);
    const ask = index >= 0 ? this.castsAsked.splice(index, 1)[0] : undefined;
    if (msg.error !== 0) {
      this.explain(msg.error, "skillRefused");
      if (ask && this.standing) this.stoodLongEnough(true);
      return 0;
    }
    if (!skill) return 0;
    const { data } = this.world;
    const now = this.world.timeMs;
    const seq = data.skillAnim(skill.baseId, this.me.style.stance);
    const hit = data.hitMs(seq);
    const stand = data.standMs(seq);
    if (stand > 0) {
      this.movement.pause(true);
      this.standUntilMs = now + stand;
    } else if (this.me.walking && !skillFlight(seq)) return hit;
    this.movement.leaveOff();
    const target = msg.targets[0] && this.world.find(msg.targets[0].targetId);
    if (target && target !== this.me) this.me.turnTo(target.pos.x, target.pos.y);
    this.dropSwing();
    play(this.me, "skill", seq, now, skillMs(hit, data.clipMs(seq)));
    this.busyUntilMs = this.me.actionEndMs;
    if (ask?.loop === this.loop) this.goOn(msg, skill);
    return hit;
  }

  goOn(msg: AttackMsg, skill: Skill): void {
    if ((skill.target !== "enemy" && skill.target !== "area") || CASTERS.has(this.me.classId % 8)) return;
    const hit = msg.targets.find((t) => t.targetId === this.selected());
    const target = hit && this.world.find(hit.targetId);
    if (
      !hit ||
      !target?.alive ||
      hit.hp <= 0 ||
      (hit.value <= 0 && hit.outcome !== "miss") ||
      this.cast ||
      this.loopTarget === target.id ||
      this.movement.mode === "stick" ||
      this.movement.wantsOn ||
      (skill.target === "area" && this.me.distanceTo(target.pos.x, target.pos.y) > this.reach(this.rangeCells()))
    ) {
      return;
    }
    this.loop++;
    this.loopTarget = target.id;
    this.startWay();
  }

  explain(error: number, fallback?: string): void {
    const key = ERROR_TEXTS[error] ?? fallback;
    if (key) this.world.emit({ t: "systemText", key });
  }

  refusal(skill: Skill): string | null {
    if (this.coolsUntil(skill.code) > this.world.timeMs) return "skillCooldown";
    let mp = this.me.mp;
    for (const c of this.castsAsked) mp -= c.cost;
    return mp < skill.costMp ? "notEnoughMp" : null;
  }

  instead(skill: Skill, target: Entity, refused: string): void {
    if ((skill.target === "enemy" || skill.target === "area") && target !== this.me && target.asleepUntilMs <= this.world.timeMs) {
      if (!(this.castsFromAfar || this.movement.wantsOn || (this.cast && this.castTarget === target.id))) this.attack(target);
      if (refused === "skillCooldown" || this.toldFor === target.id) return;
      this.toldFor = target.id;
    }
    this.world.emit({ t: "systemText", key: refused, args: [skill.name] });
  }

  get castsFromAfar(): boolean {
    const { classId, style } = this.me;
    return CASTERS.has(classId % 8) && (style.kind === "staff" || style.kind === "");
  }

  stepCast(skill: Skill): void {
    const target = this.world.find(this.castTarget);
    if (!target || (skill.target === "dead" ? !target.dead : !target.alive)) {
      this.cast = null;
      if (this.movement.mode === "approach") this.movement.halt();
      return;
    }
    const range = this.rangeOf(skill);
    if (target !== this.me && !this.inReach(target, range)) {
      this.approach(target, range);
      return;
    }
    this.cast = null;
    const refused = this.refusal(skill);
    const stands = this.world.data.standMs(this.world.data.skillAnim(skill.baseId, this.me.style.stance)) > 0;
    if ((refused || !stands) && this.movement.mode !== "stick") this.movement.halt();
    if (refused) this.instead(skill, target, refused);
    else {
      this.toldFor = 0;
      this.dropSwing();
      if (stands) {
        this.movement.pause();
        this.standUntilMs = this.world.timeMs + STAND_MS;
      }
      this.castsAsked.push({
        code: skill.code,
        baseId: skill.baseId,
        cost: skill.costMp,
        atMs: this.world.timeMs,
        loop: this.loop,
      });
      if (skill.target === "area") this.ask(true, skill.code, this.around(skill.areaCells * 25, target));
      else this.ask(true, skill.code, [target]);
    }
  }

  stepLoop(now: number): void {
    const target = this.world.find(this.loopTarget);
    if (!target?.alive) {
      this.cancel();
      return;
    }
    const reach = this.reach(this.rangeCells());
    if (this.swinging) {
      if (now < this.strikeAtMs) return;
      this.swingOver();
      this.busyUntilMs = Math.max(now + AFTER_SWING_MS, this.me.anim === "attack" && this.landsMs > now ? this.me.actionEndMs : 0);
      if (this.me.distanceTo(target.pos.x, target.pos.y) > reach + SWING_SLACK) return;
      this.lastSwingMs = this.swingAtMs;
      this.basicAsked.push({ loop: this.loop, atMs: now, code: this.me.weapon, landsMs: this.landsMs });
      this.ask(false, this.me.weapon, [target]);
      return;
    }
    if (now < this.busyUntilMs || this.castsAsked.length > 0) return;
    if (!this.inReach(target, reach)) {
      this.approach(target, reach);
      return;
    }
    this.movement.halt();
    if (now < this.lastSwingMs + (this.me.attackSpeed || 1e3)) return;
    if (this.me.sitting) {
      this.me.sitting = false;
      this.world.send({ t: "changeMotion", charId: this.me.id, motion: 4 });
    }
    this.me.turnTo(target.pos.x, target.pos.y);
    this.me.aimId = target.id;
    const { data } = this.world;
    const { attacks } = this.me.style;
    const seq = attacks[this.me.swings++ % attacks.length]!;
    const { form, attackSpeed } = this.me;
    const shot = form ? undefined : data.shot(seq);
    const rate = form ? attackRate(form, attackSpeed) : 1;
    play(this.me, "attack", seq, now, rate > 1 ? attackSpeed : attackMs(attackSpeed, form ? undefined : data.clipMs(seq)));
    this.me.animRate = rate;
    this.swinging = true;
    this.swingAtMs = now;
    this.strikeAtMs = now + (shot ? shot.atMs : form ? data.hitMs(seq, form) / rate : data.hitMs(seq));
    this.landsMs = shot ? now + arrivalMs(shot, this.me, target) : this.strikeAtMs;
  }

  swingOver(): void {
    this.swinging = false;
    if (this.lastSwing) this.loopTarget = 0;
    this.lastSwing = false;
  }

  dropSwing(): void {
    if (!this.swinging) return;
    this.swingOver();
    if (this.me.anim === "attack") this.me.actionEndMs = this.world.timeMs;
  }

  ask(skill: boolean, code: number, targets: Entity[]): void {
    const { me, world } = this;
    this.movement.tell(true);
    const casterPos = { x: me.pos.x, y: me.pos.y, z: 0 };
    world.send({
      t: "attack",
      skill,
      casterId: me.id,
      code,
      casterHp: me.hp,
      casterMp: me.mp,
      casterPos,
      targets: targets.map(({ id, hp, mp }) => ({ targetId: id, hp, mp })),
    });
  }

  /** The nearest first, but before them all the one the player chose: the server takes no more than these. */
  around(radius: number, chosen: Entity): Entity[] {
    const { x, y } = this.me.pos;
    return this.world
      .monsters()
      .filter((m) => m.alive && m.distanceTo(x, y) <= radius && !this.apart(m))
      .sort((a, b) => Number(b === chosen) - Number(a === chosen) || a.distanceTo(x, y) - b.distanceTo(x, y))
      .slice(0, MAX_AREA_TARGETS);
  }

  rangeOf(skill: Skill): number {
    return skill.target === "area" ? skill.areaCells * 25 : this.reach(skill.rangeCells);
  }

  reach(cells: number): number {
    return Math.max(1, cells < 0 ? this.rangeCells() : cells) * 25;
  }

  inReach(target: Entity, range: number): boolean {
    const approaching = this.movement.mode === "approach";
    return !this.apart(target) && this.me.distanceTo(target.pos.x, target.pos.y) <= (approaching ? range * reachShare(target) : range);
  }

  apart(target: Entity): boolean {
    return this.world.terrain?.apart?.(target.land) ?? false;
  }

  startWay(): void {
    this.newWayAtMs = 0;
    this.wayFor.x = this.wayFor.y = Infinity;
    this.ways = 0;
  }

  approach(target: Entity, range: number): void {
    const { me, movement, world } = this;
    const { x, y } = target.pos;
    if (movement.held) return;
    const moved = Math.hypot(x - this.wayFor.x, y - this.wayFor.y) > 25;
    if (movement.mode === "approach" && me.walking && (!moved || world.timeMs < this.newWayAtMs)) return;
    const d = me.distanceTo(x, y);
    const k = target.walking || this.apart(target) ? 1 : (d - range * reachShare(target) + 2) / d;
    this.wayFor.x = x;
    this.wayFor.y = y;
    this.newWayAtMs = world.timeMs + WAY_GAP_MS;
    this.ways = moved ? 1 : this.ways + 1;
    if (
      !(
        this.ways <= MAX_WAYS &&
        (movement.walkTo(me.pos.x + (x - me.pos.x) * k, me.pos.y + (y - me.pos.y) * k, "approach") ||
          (k < 1 && movement.walkTo(x, y, "approach")))
      )
    ) {
      this.cancel();
      world.emit({ t: "systemText", key: "targetUnreachable" });
    }
  }
}
