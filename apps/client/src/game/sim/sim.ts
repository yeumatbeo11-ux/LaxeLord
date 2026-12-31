import type { GameData, Skill } from "../../data/game-data.js";
import { emoteById } from "../../data/emotes.js";
import type { ClientMsg, MsgAppearance, MsgEffect, QuickEntry, ServerMsg, ServerMsgOf, Blocks } from "@laxelore/protocol/messages.js";
import type { EffectOp } from "@laxelore/protocol/wire.js";
import {
  MONSTER_ATTACK,
  animate,
  attackMs,
  flinch,
  getUp,
  jumping,
  lieDead,
  longIdleOnce,
  pickUp,
  play,
  queueEmote,
  restartAnim,
  riseAppear,
  setGathering,
  sitDown,
  skillMs,
  startDying,
  startJump,
} from "./anim.js";
import { Attacks, arrivalMs, attackRate } from "./attacks.js";
import { Entity, PLAIN_STYLE, onHeld, type EntityKind, type Look, type WalkGround } from "./entity.js";
import { DelayedHits, type DelayedHit } from "./hits.js";
import { Movement, fly, flightMove, inFlight, pushTo, startFlight } from "./movement.js";
import { FIGHT_MEMORY_MS, NearestPicker, type PickOptions } from "./targeting.js";

interface XY {
  x: number;
  y: number;
}

export interface SimTerrain extends WalkGround {
  lastWalkable(from: XY, to: XY): XY;
  way?(from: XY, to: XY): XY[] | null | undefined;
  told?(from: XY, to: XY): XY;
  shows?(from: XY, land: number, pos: XY, eye?: XY): boolean;
  of?(land: number): SimTerrain | null | undefined;
  apart?(land: number): boolean;
}

export interface Turn {
  point(p: XY): XY;
  direction(d: XY): XY;
  angle: number;
}

export type Appearance = MsgAppearance & { costume?: number };

export interface HoldLimit {
  t: "holdLimit";
  objectId: number;
  effect?: number;
  percent: number;
}

export type SimMsg = ServerMsg | HoldLimit;
export type AfterBlow = ServerMsgOf<"updateEffect"> | ServerMsgOf<"updateInjurious"> | HoldLimit;

export type DamageKind = "hit" | "crit" | "miss" | "block";

export type SimEvent =
  | { t: "systemText"; key: string; args?: string[] }
  | { t: "targetChanged"; id: number | null }
  | { t: "chat"; type: number; sender: string; text: string }
  | { t: "notice"; text: string }
  | { t: "selfVitals" }
  | { t: "selfStats" }
  | { t: "selfDied"; killerName: string }
  | { t: "selfRevived" }
  | { t: "mapChange"; mapId: number; tileX: number; tileY: number }
  | { t: "spawn"; id: number }
  | { t: "despawn"; id: number }
  | { t: "effect"; id: number; op: EffectOp; effect: MsgEffect }
  | { t: "damage"; targetId: number; casterId: number; value: number; kind: DamageKind }
  | { t: "itemUsed"; id: number }
  | { t: "cooldown"; code: number; ms: number }
  | { t: "riseOffered"; by: string }
  | { t: "expGain"; amount: number }
  | { t: "othersLevelUp"; id: number }
  | { t: "levelUp"; level: number }
  | { t: "resisted"; id: number; immune: boolean };

export type Intent =
  | { t: "chat"; text: string }
  | { t: "revive"; here: boolean }
  | { t: "acceptRise" }
  | { t: "moveTo"; x: number; y: number }
  | { t: "moveDir"; dx: number; dy: number }
  | { t: "turn"; by: number; view: number }
  | { t: "stop" }
  | { t: "jump" }
  | { t: "select"; id: number | null }
  | ({ t: "selectNearest" } & PickOptions)
  | { t: "attack" }
  | { t: "endAttack" }
  | { t: "useSkill"; code: number }
  | { t: "emote"; id: number }
  | { t: "pace"; walk: boolean }
  | { t: "rest"; on: boolean };

export interface SelfState {
  id: number;
  name: string;
  blocks: Blocks;
  skillBook: number[];
  quick: QuickEntry[];
  targetId: number | null;
  cooldownEndsMs: Map<number, number>;
  effects: MsgEffect[];
  held?: boolean;
  stands?: boolean;
}

export interface Me {
  entity: Entity;
  state: SelfState;
  movement: Movement;
  attacks: Attacks;
  effectEnds: Map<number, number>;
}

const WEAPON_SLOTS = [2, 4];
const OFFHAND_SLOTS = [1, 3];
const SHIELD_FAMILY = 1191;
const WARP_SAME_MAP = 2;
const REVIVE_AT_RETURN = 2003;
const REVIVE_HERE = 2002;
const SNAP_DISTANCE = 500;
const WALK_SLACK = 15;
const BACKSTEP_SHARE = 0.25;
const BACKSTEP_SPEED = 2.5;
const NEWCOMER_PROTECTION = 19990;
const ITEM_CODES = 5e6;
const HIDE_EFFECT = 11080;
const AREA_ANYWHERE = 305;
const FORM_EFFECT = 13020;
const COSTUME_EFFECT = 13e3;
const SLEEP_EFFECT = 16090;
const EFFECT_GRACE_MS = 1600;
const REVIVE_GAP_MS = 1e3;
const TURN_QUIET_MS = 300;
const STOP_QUIET_MS = 1500;
const DAMAGE_KIND: Record<Exclude<ServerMsgOf<"attack">["targets"][number]["outcome"], "none">, DamageKind> = {
  hit: "hit",
  critical: "crit",
  multihit: "crit",
  miss: "miss",
  block: "block",
  effect: "hit",
};
const SAME_SPOT = 125;

function shiftIncoming(msg: SimMsg, turn: Turn): SimMsg {
  switch (msg.t) {
    case "createPlayer":
    case "createMonster":
    case "createNpc":
      return { ...msg, pos: turn.point({ ...msg.pos }), dest: turn.point({ ...msg.dest }) };
    case "setTargetPos": {
      const dir = turn.direction({ x: msg.dirX, y: msg.dirY });
      return { ...msg, dest: turn.point({ ...msg.dest }), cur: turn.point({ ...msg.cur }), dirX: dir.x, dirY: dir.y };
    }
    case "skillPlace":
      return { ...msg, pos: turn.point({ ...msg.pos }) };
    default:
      return msg;
  }
}

const EMPTY: never[] = [];
const finite = (p: XY): boolean => Number.isFinite(p.x) && Number.isFinite(p.y);

export class Sim {
  data: GameData;
  own: Partial<Appearance> | undefined;
  timeMs = 0;
  terrain: SimTerrain | null = null;
  me: Me | null = null;
  away = false;
  arrivedMs = -Infinity;
  mapId = 0;
  byId = new Map<number, Entity>();
  all: Entity[] = [];
  hits = new DelayedHits();
  nearest = new NearestPicker();
  messages = 0;
  reviveAskedMs = -Infinity;
  riseBy = 0;
  later: Intent | null = null;
  outbox: ClientMsg[] = [];
  events: SimEvent[] = [];
  seed = 49734321;
  turned: Turn | null = null;
  duelOpponent: number | null = null;

  constructor(data: GameData, own?: Partial<Appearance>) {
    this.data = data;
    this.own = own;
  }

  get self(): SelfState | null {
    return this.me?.state ?? null;
  }

  entities(): Entity[] {
    const { terrain, me } = this;
    return terrain?.shows && me
      ? this.all.filter((e) => e === me.entity || terrain.shows!(me.entity.pos, e.land, e.pos))
      : this.all;
  }

  under(e: Entity): SimTerrain | null {
    return e.id === this.me?.state.id ? this.terrain : (this.terrain?.of?.(e.land) ?? this.terrain);
  }

  entity(id: number): Entity | undefined {
    return this.byId.get(id);
  }

  find(id: number): Entity | undefined {
    return this.byId.get(id);
  }

  monsters(): Entity[] {
    return this.all.filter((e) => e.kind === "monster");
  }

  gather(id: number, on: boolean, at?: XY): void {
    const e = this.byId.get(id);
    if (e) setGathering(e, on, this.timeMs, at);
  }

  cast(id: number, seq: number, ms: number): void {
    const e = this.byId.get(id);
    const now = this.timeMs;
    if (!e?.alive || e.kind !== "player") return;
    if (ms <= 0) {
      if (now < e.holds.casting) e.actionEndMs = Math.min(e.actionEndMs, now);
      e.holds.casting = 0;
    } else {
      if (e.isSelf && this.me) {
        this.me.attacks.breakOff();
        this.me.movement.release();
        this.me.movement.tell(true);
        this.me.movement.quiet(STOP_QUIET_MS);
      } else e.walking = false;
      e.sitting = e.gathering = false;
      e.emoteNext = 0;
      e.holds.casting = now + ms;
      play(e, "skill", seq, now, ms);
    }
  }

  send(msg: ClientMsg): void {
    this.outbox.push(msg);
  }

  emit(event: SimEvent): void {
    this.events.push(event);
  }

  drainOutbox(): ClientMsg[] {
    if (this.outbox.length === 0) return EMPTY;
    const out = this.outbox;
    this.outbox = [];
    return out;
  }

  drainEvents(): SimEvent[] {
    if (this.events.length === 0) return EMPTY;
    const out = this.events;
    this.events = [];
    return out;
  }

  reset(terrain: SimTerrain | null): void {
    this.leaveMap();
    this.terrain = terrain;
    this.away = false;
  }

  perform(id: number, seq: number, ms: number, rate: number, mute = false, skipMs = 0): void {
    const e = this.byId.get(id);
    if (!e?.alive || e.human) return;
    play(e, "skill", seq, this.timeMs, ms);
    e.animRate = rate;
    e.animMute = mute;
    if (skipMs && rate) e.animStartMs -= (skipMs / Math.abs(rate)) * 1e3;
  }

  ground(terrain: SimTerrain | null): void {
    this.terrain = terrain;
  }

  tellPlace(): void {
    this.me?.movement.tellPlace();
  }

  applyFrom(msg: SimMsg, mapId: number, turn: Turn): void {
    const was = this.mapId;
    this.mapId = mapId;
    this.turned = turn;
    try {
      this.apply(shiftIncoming(msg, turn));
    } finally {
      this.mapId = was;
      this.turned = null;
    }
  }

  step(): void {
    this.timeMs += 20;
    const now = this.timeMs;
    const terrain = this.terrain;
    const mine = this.me?.entity;
    for (let i = 0; i < this.all.length; i++) {
      const e = this.all[i]!;
      e.prevPos.x = e.pos.x;
      e.prevPos.y = e.pos.y;
      e.prevPos.z = e.pos.z;
      if (e.flight && terrain && fly(e, this, this.under(e)!, this.leaves)) this.landed(e);
      if (e.walking && e !== mine && terrain && !inFlight(e)) e.advance(this.under(e)!, false);
    }
    if (this.me && this.byId.has(this.me.state.id)) {
      if (this.me.entity.alive && !inFlight(this.me.entity)) {
        this.me.movement.hold((this.me.state.held = !this.me.entity.holds.canWalk(now)));
        if (!this.canTurn(this.me)) this.me.movement.quiet(TURN_QUIET_MS);
        this.me.attacks.step();
        this.me.state.stands = this.me.attacks.standing;
        this.me.movement.step();
      }
      this.endEffects(this.me);
    }
    this.hits.due(now, this.land);
    for (let i = 0; i < this.all.length; i++) {
      const e = this.all[i]!;
      if (e.protected && now >= e.protectedUntilMs + EFFECT_GRACE_MS) e.protected = false;
      animate(e, now, this.random);
    }
  }

  get steered(): boolean {
    const { me } = this;
    return me !== null && me.entity.alive && me.movement.mode === "stick" && !me.movement.held;
  }

  /** Nothing the player asked for is under way, so auto attack may act. */
  get idle(): boolean {
    const { me } = this;
    if (!me || this.away) return false;
    const { entity: e, attacks } = me;
    return e.alive && !e.walking && !e.sitting && !inFlight(e) && !attacks.busy && !attacks.standing && e.holds.canAct(this.timeMs);
  }

  /** A blow of the player's own is under way: a skill now would cut it off. */
  get swinging(): boolean {
    return this.me?.attacks.swinging === true;
  }

  /** The player's character is free to begin a skill, also while fighting; one skill at a time. */
  get mayCast(): boolean {
    const { me } = this;
    if (!me || this.away) return false;
    const { entity: e, attacks } = me;
    const performs = e.anim === "skill" && this.timeMs < e.actionEndMs;
    return e.alive && e.form === 0 && !e.sitting && !inFlight(e) && !attacks.casting && !performs && e.holds.canAct(this.timeMs);
  }

  /** A living monster struck the player a moment ago. */
  get attacked(): boolean {
    return this.all.some((e) => this.struckBy(e));
  }

  struckBy(e: Entity): boolean {
    return e.kind === "monster" && e.alive && e.fights === this.me?.state.id && this.timeMs - e.foughtMs < FIGHT_MEMORY_MS;
  }

  /** Would this skill go off at the selected enemy from here, with this weapon? Unlike useSkill it tells the player nothing. */
  reaches(code: number): boolean {
    const { me } = this;
    if (!me) return false;
    const skill = this.known(me, code);
    const target = this.selected(me);
    return skill !== undefined && this.wields(me.entity, skill) && this.hostile(target) && me.attacks.inReach(target, me.attacks.rangeOf(skill));
  }

  intent(intent: Intent): void {
    const me = this.me;
    if (!me || this.away || !this.byId.has(me.state.id)) return;
    if (intent.t === "chat") {
      const text = intent.text.trim();
      if (text) this.send({ t: "chat", charId: me.state.id, type: 0, target: "", text });
    } else if (intent.t === "revive") {
      if (!me.entity.dead || this.timeMs - this.reviveAskedMs < REVIVE_GAP_MS) return;
      this.reviveAskedMs = this.timeMs;
      this.send({ t: "processRequest", objectId: me.state.id, subtype: intent.here ? REVIVE_HERE : REVIVE_AT_RETURN });
    } else if (intent.t === "acceptRise") {
      if (me.entity.dead && this.riseBy !== 0) this.send({ t: "acceptRise", charId: me.state.id, casterId: this.riseBy });
      this.riseBy = 0;
    } else if (me.entity.alive && !this.waitsForLanding(me, intent)) {
      if (
        !me.entity.holds.canAct(this.timeMs) &&
        (intent.t === "attack" ||
          intent.t === "useSkill" ||
          intent.t === "emote" ||
          (intent.t === "rest" && intent.on && this.timeMs < me.entity.holds.casting))
      ) {
        this.emit({ t: "systemText", key: "cannotAct" });
      } else {
        switch (intent.t) {
          case "moveTo":
            if (!finite(intent)) return;
            me.attacks.turnAway();
            if (me.movement.held) return;
            me.movement.walkTo(intent.x, intent.y, "click");
            this.rest(me, false);
            break;
          case "moveDir": {
            const len = Math.hypot(intent.dx, intent.dy);
            if (!(len > 0) || !Number.isFinite(len)) {
              me.movement.letGo();
              return;
            }
            me.attacks.turnAway();
            me.movement.steer(intent.dx, intent.dy);
            this.rest(me, false);
            break;
          }
          case "turn":
            if (intent.by !== 0 && Number.isFinite(intent.by) && Number.isFinite(intent.view) && this.canTurn(me)) {
              me.movement.turn(intent.by, intent.view);
            }
            break;
          case "stop":
            me.attacks.cancel();
            me.movement.release();
            me.movement.tell(true);
            me.movement.quiet(STOP_QUIET_MS);
            break;
          case "jump":
            if (!me.movement.held && !me.attacks.standing && startJump(me.entity, this.timeMs)) me.movement.jumped();
            break;
          case "select":
            this.select(intent.id);
            break;
          case "selectNearest":
            this.selectNearest(me, intent);
            break;
          case "attack": {
            const target = this.enemy(me);
            if (target?.alive) me.attacks.attack(target);
            break;
          }
          case "endAttack":
            me.attacks.endLoop();
            break;
          case "useSkill":
            this.useSkill(me, intent.code);
            break;
          case "emote":
            if (!emoteById(intent.id)) return;
            me.attacks.cancel();
            me.movement.tell(true);
            me.movement.tellFacing(true);
            me.movement.quiet(STOP_QUIET_MS);
            this.send({ t: "emote", charId: me.state.id, emote: intent.id });
            break;
          case "pace":
            this.send({ t: "changeMotion", charId: me.state.id, motion: intent.walk ? 1 : 2 });
            break;
          case "rest":
            this.rest(me, intent.on);
        }
      }
    }
  }

  waitsForLanding(me: Me, intent: Intent): boolean {
    if (
      !inFlight(me.entity) ||
      (intent.t === "moveDir" && intent.dx === 0 && intent.dy === 0 && this.later?.t !== "moveDir")
    ) {
      return false;
    }
    if (intent.t !== "moveTo" && intent.t !== "moveDir" && intent.t !== "attack" && intent.t !== "useSkill") {
      return intent.t === "jump" || intent.t === "rest" || intent.t === "turn";
    }
    this.later = intent;
    return true;
  }

  leaves = (e: Entity, to: XY): void => {
    if (e.isSelf) this.me?.movement.flies(to);
  };

  landed(e: Entity): void {
    const then = e.flight?.then;
    const { later } = this;
    e.flight = null;
    if (then) this.moveOther(then);
    if (e.isSelf) {
      this.later = null;
      if (later) this.intent(later);
    }
  }

  rest(me: Me, on: boolean): void {
    const e = me.entity;
    if (on === e.sitting || (on && (jumping(e, this.timeMs) || me.attacks.standing))) return;
    if (on) {
      me.attacks.cancel();
      me.movement.release();
      me.movement.tell(true);
      me.movement.tellFacing(true);
      me.movement.quiet(STOP_QUIET_MS);
    } else getUp(e, this.timeMs);
    this.send({ t: "changeMotion", charId: me.state.id, motion: on ? 3 : 4 });
  }

  canTurn({ entity: e, movement, attacks }: Me): boolean {
    const acting = this.timeMs < e.actionEndMs && e.anim !== "hit" && e.anim !== "appear" && e.anim !== "sit";
    return (
      !e.walking &&
      e.holds.canAct(this.timeMs) &&
      movement.mode !== "stick" &&
      !e.sitting &&
      !e.gathering &&
      !acting &&
      e.emoteNext === 0 &&
      !attacks.busy
    );
  }

  selected(me: Me): Entity | undefined {
    return me.state.targetId === null ? undefined : this.byId.get(me.state.targetId);
  }

  hostile(e: Entity | undefined): e is Entity {
    return e !== undefined && !e.dead && (e.kind === "monster" || (e.id === this.duelOpponent && !e.isSelf));
  }

  enemy(me: Me): Entity | undefined {
    const target = this.selected(me);
    if (this.hostile(target)) return target;
    this.emit({ t: "systemText", key: "targetInappropriate" });
    return undefined;
  }

  useSkill(me: Me, code: number): void {
    if (me.entity.form !== 0) {
      this.emit({ t: "systemText", key: "formNoSkills" });
      return;
    }
    const skill = this.known(me, code);
    if (!skill || skill.passive) {
      this.emit({ t: "systemText", key: "skillUnavailable" });
      return;
    }
    if (!this.wields(me.entity, skill)) {
      this.emit({ t: "systemText", key: "wrongWeapon", args: [skill.name, ...skill.weapons!] });
      return;
    }
    const target = this.targetOf(me, skill);
    if (target && (target.alive || skill.target === "dead")) me.attacks.useSkill(skill, target);
  }

  known(me: Me, code: number): Skill | undefined {
    const base = Math.floor(code / 10);
    const learned = me.state.skillBook.find((c) => c !== 0 && Math.floor(c / 10) === base);
    if (learned !== undefined) return this.data.skill(learned);
    const loose = this.data.skill(code);
    return loose?.gauge ? loose : undefined;
  }

  wields(e: Entity, { weapons }: Skill): boolean {
    return !weapons || weapons.includes(e.style.kind) || (weapons.includes("shield") && this.hasShield(e));
  }

  hasShield({ look }: Entity): boolean {
    return look !== null && Math.floor((look.equip[OFFHAND_SLOTS[look.weaponSet]!] ?? 0) / 1e3) === SHIELD_FAMILY;
  }

  targetOf(me: Me, skill: Skill): Entity | undefined {
    const selected = this.selected(me);
    switch (skill.target) {
      case "enemy":
        return this.enemy(me);
      case "area": {
        if (this.hostile(selected)) return selected;
        const { x, y } = me.entity.pos;
        if (
          skill.baseId === AREA_ANYWHERE ||
          this.monsters().some((m) => m.alive && m.distanceTo(x, y) <= skill.areaCells * 25)
        ) {
          return me.entity;
        }
        this.emit({ t: "systemText", key: "nobodyInReach" });
        return undefined;
      }
      case "ally":
        return selected?.kind === "player" && selected.alive && selected.id !== this.duelOpponent ? selected : me.entity;
      case "dead":
        if (selected?.kind === "player" && selected.dead) return selected;
        this.emit({ t: "systemText", key: "deadPlayerFirst" });
        return undefined;
      default:
        return me.entity;
    }
  }

  select(id: number | null): void {
    const me = this.me!;
    const was = me.state.targetId;
    const target = id === null ? undefined : this.byId.get(id);
    if (!((id === null || (target && !target.isSelf && (target.alive || target.kind === "player"))) && was !== id)) return;
    if (me.attacks.target !== 0 && me.attacks.target !== id && me.attacks.target !== me.state.id) me.attacks.turnAway();
    me.state.targetId = id;
    if (id === null) {
      if (was !== null) this.send({ t: "releaseTarget", targetId: was });
    } else this.send({ t: "selectTarget", targetId: id });
    this.emit({ t: "targetChanged", id });
  }

  selectNearest(me: Me, options: PickOptions): void {
    const id = this.nearest.press(
      this.timeMs,
      me.state.targetId,
      this.all.filter(
        (e) =>
          e.kind === "monster" &&
          e.alive &&
          !options.passOver?.(e.id) &&
          (this.terrain?.shows?.(me.entity.pos, e.land, e.pos, me.entity.pos) ?? true),
      ),
      me.entity,
      options,
    );
    if (id !== null) this.select(id);
  }

  apply(msg: SimMsg): void {
    this.messages++;
    switch (msg.t) {
      case "initMChar":
        this.enter(msg);
        break;
      case "warp":
        this.warp(msg);
        break;
      case "createPlayer": {
        const e = this.create(msg, "player");
        if (!e) break;
        e.name = msg.name;
        e.classId = msg.classId;
        e.level = msg.level;
        e.sitting = msg.sitting;
        e.attackSpeed = msg.attackSpeed;
        this.dress(e, msg.appearance, msg.equip);
        this.add(e, msg, msg.appears);
        this.showEffects(e.id, msg.effects);
        break;
      }
      case "createMonster": {
        const e = this.create(msg, "monster");
        const template = this.data.monster(msg.templateId);
        if (!e) break;
        e.templateId = msg.templateId;
        e.name = template?.name ?? "";
        e.level = template?.level ?? 0;
        e.attackSpeed = msg.attackSpeed;
        this.add(e, msg, msg.appears);
        if (msg.appears && this.near(e)) riseAppear(e, template?.modelId, this.timeMs);
        this.showEffects(e.id, msg.effects);
        break;
      }
      case "createNpc": {
        const e = this.create(msg, "npc");
        if (!e) break;
        e.templateId = msg.templateId;
        e.name = this.data.npc(msg.templateId)?.name ?? "";
        const pose = this.data.npcPose(this.mapId, msg.templateId);
        const { x: dx, y: dy } = this.turned?.direction({ x: pose.dx, y: pose.dy }) ?? { x: pose.dx, y: pose.dy };
        e.facing = pose.facing + (this.turned?.angle ?? 0);
        if ((dx || dy) && this.byId.get(e.id) !== e) e.place(msg.pos.x + dx, msg.pos.y + dy, this.under(e));
        this.add(e, { dest: { x: msg.dest.x + dx, y: msg.dest.y + dy } }, msg.appears);
        break;
      }
      case "updateEquip": {
        const e = this.byId.get(msg.objectId) ?? (msg.objectId === this.me?.state.id ? this.me.entity : undefined);
        if (e?.look) this.changeEquip(e, e.look, msg);
        break;
      }
      case "destroyObject":
        if (msg.objectId !== this.me?.state.id) this.remove(msg.objectId);
        break;
      case "dieObject":
        this.die(msg.deadId, msg.killerId);
        break;
      case "setTargetPos":
        this.moveOther(msg);
        break;
      case "skillPlace": {
        const e = this.byId.get(msg.objectId);
        if (e && finite(msg.pos)) pushTo(e, msg.pos, this.timeMs);
        break;
      }
      case "changeMotion": {
        const e = this.changeSpeed(msg.objectId, msg.moveSpeed, msg.attackSpeed);
        if (msg.motion === 1 || msg.motion === 2) e.walks = msg.motion === 1;
        if (msg.motion === 4) getUp(e, this.timeMs);
        else if (msg.motion === 3) {
          if (e.isSelf && (e.walking || e.gathering || jumping(e, this.timeMs) || this.me!.attacks.busy)) {
            if (e.alive) this.send({ t: "changeMotion", charId: e.id, motion: 4 });
          } else sitDown(e, this.timeMs);
        }
        break;
      }
      case "changeAction":
        this.changeSpeed(msg.objectId, msg.moveSpeed, msg.attackSpeed);
        break;
      case "updateHpMp":
        this.setVitals(msg.objectId, msg);
        break;
      case "updateInjurious":
        this.injure(msg);
        break;
      case "holdLimit":
        this.resisted(msg);
        break;
      case "attack":
        this.attack(msg);
        break;
      case "resurrect":
        this.resurrect(msg);
        break;
      case "updateEffect":
        this.updateEffect(msg);
        break;
      case "pickedUp": {
        const e = this.byId.get(msg.objectId);
        if (e) pickUp(e, this.timeMs);
        break;
      }
      case "emote": {
        const e = this.byId.get(msg.objectId);
        if (e) queueEmote(e, msg.emote, this.timeMs);
        break;
      }
      case "chat":
        this.emit({ t: "chat", type: msg.type, sender: msg.sender, text: msg.text });
        break;
      case "announce":
        this.emit({ t: "notice", text: msg.text });
        break;
      case "requestFailed":
        this.emit({ t: "systemText", key: "requestFailed", args: [String(msg.messageId), String(msg.code)] });
        break;
      case "updateCharUI":
      case "updateExp":
      case "updateLevel":
      case "updateSkillBook":
      case "updateQuick":
        if (this.me) this.updateSelf(this.me, msg);
    }
  }

  enter(msg: ServerMsgOf<"initMChar">): void {
    this.leaveMap();
    this.mapId = msg.mapId;
    this.away = false;
    const { blocks } = msg;
    const e = new Entity(msg.charId, "player");
    e.isSelf = true;
    e.name = msg.name;
    e.classId = blocks.classId;
    e.sitting = msg.sitting;
    this.dress(e, { ...msg.appearance, ...this.own }, msg.equip);
    const state: SelfState = {
      id: msg.charId,
      name: msg.name,
      blocks: { ...blocks },
      skillBook: [...msg.skillBook],
      quick: msg.quick.map((q) => ({ ...q })),
      targetId: null,
      cooldownEndsMs: new Map(),
      effects: [],
    };
    const movement = new Movement(this, e);
    const attacks = new Attacks(
      this,
      e,
      movement,
      () => state.blocks.weaponRangeCells,
      (code) => state.cooldownEndsMs.get(code) ?? 0,
      () => state.targetId,
    );
    this.me = { entity: e, state, movement, attacks, effectEnds: new Map() };
    this.takeBlocks(this.me, state.blocks);
    e.dead = msg.dead;
    this.arrive(this.me, msg.tileX, msg.tileY);
    this.emit({ t: "selfVitals" });
    this.emit({ t: "selfStats" });
    if (e.dead) this.emit({ t: "selfDied", killerName: "" });
  }

  warp(msg: ServerMsgOf<"warp">): void {
    const me = this.me;
    if (me && msg.charId !== me.state.id) return;
    if (msg.type === WARP_SAME_MAP) {
      if (me && !this.away) this.arrive(me, msg.tileX, msg.tileY);
    } else {
      this.leaveMap();
      this.mapId = msg.mapId;
      this.away = true;
      this.emit({ t: "mapChange", mapId: msg.mapId, tileX: msg.tileX, tileY: msg.tileY });
    }
  }

  arrive(me: Me, tileX: number, tileY: number): void {
    const e = me.entity;
    this.arrivedMs = this.timeMs;
    e.flight = this.later = null;
    e.place(tileX * 25, tileY * 25, this.terrain);
    me.attacks.forget();
    me.movement.placed();
    if (!this.byId.has(e.id)) this.insert(e);
    if (e.dead) lieDead(e, this.timeMs);
    else {
      restartAnim(e, this.timeMs, this.random);
      longIdleOnce(e, this.timeMs);
    }
  }

  leaveMap(): void {
    if (this.me) {
      const { attacks, movement, entity: e, state } = this.me;
      e.walking = e.sitting = false;
      e.flight = this.later = null;
      attacks.forget();
      movement.placed();
      e.dying = false;
      e.hitsOnTheWay = 0;
      e.afterBlow = null;
      if (state.targetId !== null) {
        state.targetId = null;
        this.emit({ t: "targetChanged", id: null });
      }
    }
    this.hits.clear();
    for (const e of this.all) this.emit({ t: "despawn", id: e.id });
    this.all.length = 0;
    this.byId.clear();
  }

  create(
    msg: ServerMsgOf<"createPlayer"> | ServerMsgOf<"createMonster"> | ServerMsgOf<"createNpc">,
    kind: EntityKind,
  ): Entity | null {
    if (this.away || msg.objectId === this.me?.state.id || !finite(msg.pos)) return null;
    const old = this.terrain?.told && this.byId.get(msg.objectId);
    const same = old && old.kind === kind && old.dead === msg.dead && old.distanceTo(msg.pos.x, msg.pos.y) < SAME_SPOT;
    if (!same) this.remove(msg.objectId);
    const e = same ? old : new Entity(msg.objectId, kind);
    e.moveSpeed = msg.moveSpeed;
    e.hp = msg.curHp;
    e.mp = msg.curMp;
    e.maxHp = msg.maxHp;
    e.maxMp = msg.maxMp;
    e.dead = msg.dead;
    e.vitalsFrom = this.messages;
    e.land = this.mapId;
    if (!same) e.place(msg.pos.x, msg.pos.y, this.under(e));
    return e;
  }

  add(e: Entity, msg: { dest: XY }, appears: boolean): void {
    if (this.byId.get(e.id) === e) {
      if (e.dead || inFlight(e)) return;
      if (finite(msg.dest) && e.distanceTo(msg.dest.x, msg.dest.y) > WALK_SLACK) e.walkTo(msg.dest.x, msg.dest.y, 1, false);
    } else {
      if (e.dead) lieDead(e, this.timeMs);
      else {
        if (finite(msg.dest) && e.distanceTo(msg.dest.x, msg.dest.y) > 1) e.walkTo(msg.dest.x, msg.dest.y, 1, false);
        restartAnim(e, this.timeMs, this.random);
        if (appears) longIdleOnce(e, this.timeMs);
      }
      this.insert(e);
    }
  }

  near({ pos }: Entity): boolean {
    return !!this.me && this.timeMs - this.arrivedMs > 3e3 && this.me.entity.distanceTo(pos.x, pos.y) < 1e3;
  }

  insert(e: Entity): void {
    this.byId.set(e.id, e);
    this.all.push(e);
    this.emit({ t: "spawn", id: e.id });
  }

  remove(id: number): void {
    const e = this.byId.get(id);
    if (!e) return;
    if (this.me?.state.targetId === id) this.select(null);
    this.byId.delete(id);
    this.all.splice(this.all.indexOf(e), 1);
    this.emit({ t: "despawn", id });
  }

  dress(e: Entity, appearance: Appearance, equip: number[]): void {
    e.sex = appearance.sex;
    if (e.look && e.look.classId === e.classId && equip.every((id, i) => id === e.look!.equip[i])) return;
    this.wear(e, { ...appearance, classId: e.classId, equip: [...equip], weaponSet: 0 });
  }

  wear(e: Entity, look: Look): void {
    e.look = look;
    e.weapon = look.equip[WEAPON_SLOTS[look.weaponSet]!] ?? 0;
    e.style = e.form === 0 ? this.data.fight(look.equip, look.weaponSet) : PLAIN_STYLE;
    e.longIdle = this.data.longIdle(look.classId);
  }

  changeEquip(e: Entity, look: Look, msg: ServerMsgOf<"updateEquip">): void {
    const equip = [...look.equip];
    const { style, weapon } = e;
    for (const { slot, itemId } of msg.changes) equip[slot] = itemId;
    this.wear(e, { ...look, equip, weaponSet: msg.weaponSet ?? look.weaponSet });
    if (e.weapon !== weapon && e.isSelf) this.me?.attacks.weaponChanged();
    if (e.style !== style && e.anim === "idle") restartAnim(e, this.timeMs, this.random);
  }

  showEffects(id: number, effects: MsgEffect[]): void {
    for (const effect of effects) this.hides(id, "added", effect);
    for (const effect of effects) {
      this.sleeps(id, "added", effect);
      this.disguises(id, "added", effect);
      if (!this.protects(id, "added", effect)) {
        this.holds(id, "added", effect);
        this.emit({ t: "effect", id, op: "added", effect });
      }
    }
  }

  moveOther(msg: ServerMsgOf<"setTargetPos">): void {
    const e = this.byId.get(msg.objectId);
    if (!e || e.isSelf || !e.alive || !finite(msg.dest) || !finite(msg.cur)) return;
    e.land = this.mapId;
    const ground = this.under(e);
    if (flightMove(e, msg, ground, this.timeMs)) return;
    const { dest, cur } = msg;
    if (e.distanceTo(cur.x, cur.y) > SNAP_DISTANCE) e.place(cur.x, cur.y, ground);
    if (msg.jump) {
      startJump(e, this.timeMs);
      return;
    }
    const far = e.distanceTo(dest.x, dest.y);
    const told = Math.hypot(dest.x - cur.x, dest.y - cur.y);
    if (far < 0.5) {
      e.walking = false;
      return;
    }
    const backstep =
      e.kind === "player" &&
      far <= e.moveSpeed * BACKSTEP_SPEED * BACKSTEP_SHARE &&
      (dest.x - e.pos.x) * Math.cos(e.facing) + (dest.y - e.pos.y) * Math.sin(e.facing) < far * -0.9;
    if ((told < 0.5 && (far <= WALK_SLACK || backstep)) || (told < 1.5 && !e.holds.canWalk(this.timeMs))) {
      e.walkTo(dest.x, dest.y, 1, true);
      return;
    }
    const catchUp = e.kind === "player" ? 1 : told > 0 ? far / told : Infinity;
    e.walkTo(dest.x, dest.y, catchUp > 1.5 ? 2 : Math.max(1, catchUp), false);
  }

  changeSpeed(id: number, moveSpeed: number, attackSpeed: number): Entity {
    const e = this.byId.get(id) ?? NOBODY;
    e.moveSpeed = moveSpeed;
    e.attackSpeed = attackSpeed;
    if (e.isSelf && this.me) {
      this.me.state.blocks.moveSpeed = moveSpeed;
      this.me.state.blocks.attackSpeed = attackSpeed;
    }
    return e;
  }

  setVitals(id: number, v: { curHp: number; curMp: number; maxHp: number; maxMp: number }): void {
    const e = this.byId.get(id) ?? (id === this.me?.state.id ? this.me.entity : undefined);
    if (!e) return;
    if (v.maxHp !== 0) e.maxHp = v.maxHp;
    if (v.maxMp !== 0) e.maxMp = v.maxMp;
    this.setHp(e, v.curHp, v.curMp, this.messages);
  }

  setHp(e: Entity, hp: number, mp: number, from: number): void {
    e.hp = hp;
    e.mp = mp;
    e.vitalsFrom = from;
    if (!e.isSelf || !this.me) return;
    const blocks = this.me.state.blocks;
    blocks.curHp = hp;
    blocks.curMp = mp;
    blocks.maxHp = e.maxHp;
    blocks.maxMp = e.maxMp;
    this.emit({ t: "selfVitals" });
  }

  injure(msg: ServerMsgOf<"updateInjurious">): void {
    const e = this.byId.get(msg.objectId);
    if (!e || this.waits(e, msg)) return;
    this.setHp(e, msg.hp, e.mp, this.messages);
    if (msg.damage > 0) this.emit({ t: "damage", targetId: e.id, casterId: 0, value: msg.damage, kind: "hit" });
  }

  attack(msg: ServerMsgOf<"attack">): void {
    const caster = this.byId.get(msg.casterId);
    let delay = 0;
    if (caster?.isSelf && this.me) {
      this.setHp(caster, msg.casterHp, msg.casterMp, this.messages);
      if (msg.skill) {
        const skill = this.data.skill(msg.code);
        delay = this.me.attacks.skillAnswered(msg, skill);
        if (msg.error === 0 && skill && skill.cooldownMs > 0) {
          this.me.state.cooldownEndsMs.set(msg.code, this.timeMs + skill.cooldownMs);
          this.emit({ t: "cooldown", code: msg.code, ms: skill.cooldownMs });
        }
      } else if (this.me.attacks.asked(msg.code)) delay = this.me.attacks.basicAnswered(msg);
    } else if (caster && msg.error === 0) {
      if (caster.hitsOnTheWay === 0) this.setHp(caster, msg.casterHp, msg.casterMp, this.messages);
      delay = this.showAttack(caster, msg);
    }
    if (msg.error !== 0) return;
    if (!msg.skill && msg.code >= ITEM_CODES && caster?.kind === "player") this.emit({ t: "itemUsed", id: caster.id });
    const first = msg.targets[0] && this.byId.get(msg.targets[0].targetId);
    if (caster && !caster.isSelf && caster.alive && msg.targets[0]) {
      caster.fights = msg.targets[0].targetId;
      caster.foughtMs = this.timeMs;
    }
    if (msg.skill && caster?.kind === "player" && caster.alive && first && first !== caster) {
      startFlight(caster, this.data.skillAnim(Math.floor(msg.code / 10), caster.style.stance), first, this.timeMs);
    }
    if (delay > 0 && msg.skill && caster) {
      delay = this.arrival(caster, this.data.skillAnim(Math.floor(msg.code / 10), caster.style.stance), msg) ?? delay;
    }
    for (const target of msg.targets) {
      const e = this.byId.get(target.targetId);
      if (e) {
        e.hitsOnTheWay++;
        this.hits.add(this.timeMs + delay, msg.casterId, target, this.messages);
      }
    }
    if (delay === 0) this.hits.due(this.timeMs, this.land);
  }

  arrival(caster: Entity, seq: number, msg: ServerMsgOf<"attack">): number | undefined {
    const shot = caster.human ? this.data.shot(seq) : undefined;
    const target = msg.targets[0] && this.byId.get(msg.targets[0].targetId);
    return shot && target && target !== caster ? arrivalMs(shot, caster, target) : undefined;
  }

  showAttack(e: Entity, msg: ServerMsgOf<"attack">): number {
    if (!e.alive) return 0;
    const human = e.human;
    const templateId = e.form || e.templateId;
    if (e.kind === "player" && !msg.skill && msg.code !== 0 && msg.code !== e.weapon) return 0;
    const first = msg.targets[0];
    const target = first && this.byId.get(first.targetId);
    if (target && target !== e) e.turnTo(target.pos.x, target.pos.y);
    if (!msg.skill) e.aimId = first?.targetId ?? 0;
    e.sitting = false;
    const skill = msg.skill && human ? this.data.skill(msg.code) : undefined;
    let seq: number = MONSTER_ATTACK;
    if (skill) seq = this.data.skillAnim(skill.baseId, e.style.stance);
    else if (human) {
      const { attacks, critical, near } = e.style;
      seq =
        first?.outcome === "critical"
          ? critical
          : first?.outcome === "multihit" && near
            ? near
            : attacks[e.swings++ % attacks.length]!;
    }
    const rate = human ? 1 : attackRate(templateId, e.attackSpeed);
    const hit = human ? this.data.hitMs(seq) : this.data.hitMs(seq, templateId) / rate;
    const clip = human ? this.data.clipMs(seq) : undefined;
    e.gathering = false;
    play(
      e,
      msg.skill ? "skill" : "attack",
      seq,
      this.timeMs,
      skill ? skillMs(hit, clip) : rate > 1 ? e.attackSpeed : attackMs(e.attackSpeed, clip),
    );
    e.animRate = rate;
    return this.arrival(e, seq, msg) ?? hit;
  }

  waits(e: Entity, msg: AfterBlow): boolean {
    if (e.isSelf || e.hitsOnTheWay === 0) return false;
    (e.afterBlow ??= []).push(msg);
    return true;
  }

  land = (hit: DelayedHit): void => {
    const e = this.byId.get(hit.targetId);
    if (!e) return;
    if (e.hitsOnTheWay > 0) e.hitsOnTheWay--;
    if (hit.from > e.vitalsFrom) this.setHp(e, hit.hp, hit.mp, hit.from);
    if (hit.outcome !== "none") {
      const kind = DAMAGE_KIND[hit.outcome];
      this.emit({ t: "damage", targetId: hit.targetId, casterId: hit.casterId, value: hit.value, kind });
      if (hit.value > 0 && (kind === "hit" || kind === "crit")) flinch(e, kind === "crit", this.timeMs);
    }
    if (e.afterBlow) {
      const { afterBlow, hitsOnTheWay } = e;
      e.afterBlow = null;
      e.hitsOnTheWay = 0;
      for (const msg of afterBlow) {
        if (msg.t === "updateEffect") this.updateEffect(msg);
        else if (msg.t === "holdLimit") this.resisted(msg);
        else this.injure(msg);
      }
      e.hitsOnTheWay = hitsOnTheWay;
    }
    if (e.dying && e.hitsOnTheWay === 0) this.fallDead(e);
  };

  die(id: number, killerId: number): void {
    const e = this.byId.get(id);
    if (!e?.alive) return;
    e.walking = false;
    e.holds.clear();
    e.killerName = this.byId.get(killerId)?.name ?? "";
    e.dying = true;
    if (e.isSelf && this.me) {
      this.me.attacks.forget();
      this.me.movement.placed();
    }
    if (e.hitsOnTheWay === 0) this.fallDead(e);
  }

  fallDead(e: Entity): void {
    e.dying = false;
    e.dead = true;
    e.sitting = false;
    if (e.hp !== 0) this.setHp(e, 0, e.mp, this.messages);
    startDying(e, this.timeMs);
    e.gathering = false;
    if (e.kind !== "player" && this.me?.state.targetId === e.id) this.select(null);
    if (e.isSelf) this.emit({ t: "selfDied", killerName: e.killerName });
  }

  resurrect(msg: ServerMsgOf<"resurrect">): void {
    const mine = this.me?.state.id === msg.charId;
    const e = mine ? this.me!.entity : this.byId.get(msg.charId);
    if (mine && msg.error === 0 && msg.type === 3 && e!.dead) {
      this.riseBy = msg.casterId;
      this.emit({ t: "riseOffered", by: this.byId.get(msg.casterId)?.name ?? "" });
      return;
    }
    if (!e || msg.error !== 0 || (msg.type !== 1 && msg.type !== 2)) return;
    const wasDown = !e.alive;
    e.dead = e.dying = false;
    this.setHp(e, msg.hp, msg.mp, this.messages);
    if (wasDown) restartAnim(e, this.timeMs, this.random);
    if (mine) {
      this.reviveAskedMs = -Infinity;
      this.riseBy = 0;
      this.me!.state.blocks.exp = msg.exp;
      this.emit({ t: "selfStats" });
      if (wasDown) this.emit({ t: "selfRevived" });
    }
  }

  takeBlocks(me: Me, blocks: Blocks): void {
    const e = me.entity;
    me.state.blocks = blocks;
    e.classId = blocks.classId;
    if (e.look && e.look.classId !== e.classId) this.wear(e, { ...e.look, classId: e.classId });
    e.level = blocks.level;
    e.moveSpeed = blocks.moveSpeed;
    e.attackSpeed = blocks.attackSpeed;
    e.hp = blocks.curHp;
    e.mp = blocks.curMp;
    e.maxHp = blocks.maxHp;
    e.maxMp = blocks.maxMp;
    e.vitalsFrom = this.messages;
  }

  updateSelf(
    me: Me,
    msg:
      | ServerMsgOf<"updateCharUI">
      | ServerMsgOf<"updateExp">
      | ServerMsgOf<"updateLevel">
      | ServerMsgOf<"updateSkillBook">
      | ServerMsgOf<"updateQuick">,
  ): void {
    const { state } = me;
    switch (msg.t) {
      case "updateCharUI":
        if (msg.objectId !== state.id) return;
        this.takeBlocks(me, { ...msg.blocks });
        this.emit({ t: "selfVitals" });
        break;
      case "updateExp": {
        if (msg.charId !== state.id) return;
        const gained = msg.totalExp - state.blocks.exp;
        state.blocks.exp = msg.totalExp;
        if (msg.fromKill && gained > 0) this.emit({ t: "expGain", amount: gained });
        break;
      }
      case "updateLevel": {
        if (msg.charId !== state.id) {
          const other = this.byId.get(msg.charId);
          if (other && msg.level > other.level) this.emit({ t: "othersLevelUp", id: other.id });
          if (other) other.level = msg.level;
          return;
        }
        const up = msg.level > state.blocks.level;
        state.blocks.level = me.entity.level = msg.level;
        state.blocks.statPoints = msg.statPoints;
        if (up) this.emit({ t: "levelUp", level: msg.level });
        break;
      }
      case "updateSkillBook":
        if (msg.error !== 0) {
          this.emit({ t: "systemText", key: "learnFailed", args: [String(msg.error)] });
          return;
        }
        state.skillBook = [...msg.skillBook];
        state.blocks.skillPoints = msg.skillPoints;
        this.followLevels(state);
        break;
      case "updateQuick":
        if (msg.error !== 0) return;
        this.setQuick(state.quick, msg.a);
        if (msg.op === 0) this.setQuick(state.quick, msg.b);
    }
    this.emit({ t: "selfStats" });
  }

  followLevels(state: SelfState): void {
    for (const code of state.skillBook) {
      if (code === 0) continue;
      const base = Math.floor(code / 10);
      for (const q of state.quick) if (q.type === "skill" && Math.floor(q.id / 10) === base) q.id = code;
      for (const [old, ends] of [...state.cooldownEndsMs]) {
        if (old !== code && Math.floor(old / 10) === base) {
          state.cooldownEndsMs.delete(old);
          state.cooldownEndsMs.set(code, ends);
        }
      }
    }
  }

  setQuick(quick: QuickEntry[], entry: QuickEntry): void {
    const i = quick.findIndex((q) => q.slot === entry.slot);
    if (i >= 0) quick[i] = { ...entry };
    else quick.push({ ...entry });
  }

  resisted(msg: HoldLimit): void {
    const e = this.byId.get(msg.objectId);
    if (e && !this.waits(e, msg)) this.emit({ t: "resisted", id: e.id, immune: msg.percent === 0 });
  }

  protects(id: number, op: EffectOp, effect: MsgEffect): boolean {
    if (effect.id !== NEWCOMER_PROTECTION) return false;
    const { remainingMs } = effect;
    const e = this.byId.get(id);
    if (e) {
      e.protected = op !== "removed";
      e.protectedUntilMs = remainingMs === null ? Infinity : this.timeMs + remainingMs;
    }
    this.emit({ t: "effect", id, op, effect });
    return true;
  }

  disguises(id: number, op: EffectOp, effect: MsgEffect): void {
    const e = this.byId.get(id) ?? (id === this.me?.state.id ? this.me.entity : undefined);
    if (!e?.look || (op !== "cleared" && effect.id !== FORM_EFFECT && effect.id !== COSTUME_EFFECT)) return;
    const on = op === "added" || op === "refreshed";
    const { costume = 0, ...look } = e.look;
    const form =
      op !== "cleared" && effect.id !== FORM_EFFECT ? e.form : on && this.data.monster(effect.p1) ? effect.p1 : 0;
    const dress = op !== "cleared" && effect.id !== COSTUME_EFFECT ? costume : on ? effect.p2 : 0;
    if (form === e.form && dress === costume) return;
    const changed = form !== e.form;
    e.form = form;
    this.wear(e, { ...look, ...(dress !== 0 && { costume: dress }) });
    if (changed) {
      e.sitting = false;
      e.emoteNext = 0;
      e.animRate = 1;
      if (e.isSelf) this.me?.attacks.weaponChanged();
      if (e.dead) lieDead(e, this.timeMs);
      else restartAnim(e, this.timeMs, this.random);
    }
  }

  sleeps(id: number, op: EffectOp, effect: MsgEffect): void {
    const e = this.byId.get(id);
    if (!e || (op !== "cleared" && effect.id !== SLEEP_EFFECT)) return;
    e.asleepUntilMs = op === "added" || op === "refreshed" ? this.timeMs + (effect.remainingMs ?? Infinity) : 0;
  }

  hides(id: number, op: EffectOp, effect: MsgEffect): void {
    const e = id === this.me?.state.id ? this.me.entity : this.byId.get(id);
    if (e && (op === "cleared" || effect.id === HIDE_EFFECT)) e.hidden = op !== "cleared" && op !== "removed";
  }

  holds(id: number, op: EffectOp, effect: MsgEffect): void {
    const me = this.me;
    const mine = id === me?.state.id;
    const e = mine ? me!.entity : this.byId.get(id);
    if (!e) return;
    const endMs = effect.remainingMs === null ? Infinity : this.timeMs + effect.remainingMs + EFFECT_GRACE_MS;
    if (!e.holds.apply(op, effect, endMs)) return;
    onHeld(e, this.timeMs);
    if (mine) {
      if (!e.holds.canAct(this.timeMs)) me!.attacks.breakOff();
      me!.movement.hold((me!.state.held = true));
    }
  }

  updateEffect(msg: ServerMsgOf<"updateEffect">): void {
    this.sleeps(msg.objectId, msg.op, msg.effect);
    this.disguises(msg.objectId, msg.op, msg.effect);
    if (msg.op !== "cleared" && this.protects(msg.objectId, msg.op, msg.effect)) return;
    const me = this.me;
    if (msg.objectId === me?.state.id) {
      const list = me.state.effects;
      if (msg.op === "cleared") {
        list.length = 0;
        me.effectEnds.clear();
      } else {
        const i = list.findIndex((f) => f.id === msg.effect.id);
        me.effectEnds.delete(msg.effect.id);
        if (msg.op === "removed") {
          if (i >= 0) list.splice(i, 1);
        } else {
          if (i >= 0) list[i] = msg.effect;
          else list.push(msg.effect);
          if (msg.effect.remainingMs !== null) {
            me.effectEnds.set(msg.effect.id, this.timeMs + msg.effect.remainingMs + EFFECT_GRACE_MS);
          }
        }
      }
    } else {
      const e = this.byId.get(msg.objectId);
      if (!e || this.waits(e, msg)) return;
    }
    this.hides(msg.objectId, msg.op, msg.effect);
    this.holds(msg.objectId, msg.op, msg.effect);
    this.emit({ t: "effect", id: msg.objectId, op: msg.op, effect: msg.effect });
  }

  endEffects(me: Me): void {
    const list = me.state.effects;
    for (let i = list.length - 1; i >= 0; i--) {
      const effect = list[i]!;
      if ((me.effectEnds.get(effect.id) ?? Infinity) > this.timeMs) continue;
      list.splice(i, 1);
      me.effectEnds.delete(effect.id);
      this.hides(me.state.id, "removed", effect);
      this.emit({ t: "effect", id: me.state.id, op: "removed", effect });
    }
  }

  random = (): number => {
    this.seed = (Math.imul(this.seed, 1664525) + 1013904223) >>> 0;
    return this.seed / 4294967296;
  };
}

const NOBODY = new Entity(0, "npc");

export const createSim = (data: GameData, own?: Partial<Appearance>): Sim => new Sim(data, own);

export type { Entity };
