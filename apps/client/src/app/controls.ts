import { BUFF_AGAIN_MS, CAST_AGAIN_MS, CURES, LOOK_EVERY_MS, PASS_OVER_MS, autoAttackStep, autoSkillSlot } from "./auto-attack.js";
import { ATTACK_WITHIN } from "./auto-config.js";
import { quickSkills } from "./hud-state.js";
import type { Intent, Sim } from "../game/sim/sim.js";
import type { PickOptions } from "../game/sim/targeting.js";
import type { GameData, Skill } from "../data/game-data.js";
import { gaugeLevel, isGaugeSkill } from "../game/gauge.js";
import type { InputEvent } from "../input/input.js";
import type { UiEvent } from "../ui/context.js";
import type { AppHost } from "./app.js";

const TURN_SPEED = 2.5;
const MAX_FRAME_MS = 100;
const CAST_REFUSALS = new Set(["skillRefused", "notEnoughHp", "notEnoughMp", "notEnoughGauge", "formNoSkills"]);

export type Pick =
  | { t: "ground"; x: number; y: number }
  | { t: "thing"; id: number }
  | { t: "entity"; id: number }
  | { t: "none" };

export interface ControlsCamera {
  orbit(dx: number, dy: number): void;
  zoom(notches: number): void;
  turn(by: number): void;
  cameraYaw(): number;
  pick(x: number, y: number): Pick;
  sight?(): unknown;
}

export interface ControlsDeps {
  readonly sim: Sim;
  data: GameData;
  camera: ControlsCamera;
  host: AppHost | null;
  turn?: (dx: number, dy: number) => [number, number];
  edge?: (ms: number) => number;
  closeUi(): boolean;
  openChat(): void;
  openMenu(): void;
  nothingNear(): void;
  mark?: { show(x: number, y: number): void; hide(): void };
  signs?: { tap(x: number, y: number): boolean };
}

export class Controls {
  deps: ControlsDeps;
  stick: { dx: number; dy: number } | null = null;
  held: { dx: number; dy: number } | null = null;
  auto = false;
  autoAttacks = false;
  lookAtMs = 0;
  tried: number | null = null;
  passedOver = new Map<number, number>();
  /** The kinds of monster auto-run is after for a quest. */
  prey: readonly number[] | null = null;
  /** The skill auto attack cast last, until the player uses one. */
  autoCast: number | null = null;
  refusedCasts = new Map<number, number>();
  /** When auto attack last cast each buff. */
  buffedAt = new Map<number, number>();
  both = false;
  yaw = NaN;
  side = 0;
  frameAt = NaN;

  constructor(deps: ControlsDeps) {
    this.deps = deps;
  }

  get runs(): boolean {
    return this.auto;
  }

  input(e: InputEvent): void {
    const { camera, sim } = this.deps;
    switch (e.t) {
      case "tap":
        this.tap(e.x, e.y);
        break;
      case "stick":
        this.held = { dx: e.dx, dy: e.dy };
        if (e.dy !== 0) this.auto = false;
        this.steer();
        break;
      case "stickEnd":
        this.held = null;
        this.steer();
        break;
      case "autoRun":
        if (e.on === false || this.auto) {
          this.stand();
          break;
        }
        this.auto = true;
        this.steer();
        break;
      case "autoAttack":
        this.autoAttack(!this.autoAttacks && sim.self !== null && sim.entity(sim.self.id)?.alive === true);
        // Pressing the key while resting means "fight"; auto attack itself never ends a rest.
        sim.intent(this.autoAttacks ? { t: "rest", on: false } : { t: "endAttack" });
        break;
      case "bothButtons":
        this.both = e.on;
        if (e.on) this.auto = false;
        this.steer();
        break;
      case "turn":
        this.side = e.side;
        if (e.side !== 0) {
          this.autoAttack(false);
          this.deps.host?.stopRun();
        }
        break;
      case "orbit":
        camera.orbit(...(this.deps.turn?.(e.dx, e.dy) ?? [e.dx, e.dy]));
        break;
      case "zoom":
        camera.zoom(e.notches);
        break;
      case "quickSlot":
        this.quickSlot(e.index);
        break;
      case "nextTarget":
        this.nextTarget(e.back);
        break;
      case "cancel":
        if (this.deps.closeUi()) break;
        if (sim.self?.targetId == null) this.deps.openMenu();
        else sim.intent({ t: "select", id: null });
        break;
      case "chatOpen":
        this.deps.openChat();
        break;
      case "jump":
        this.deps.host?.stopWork();
        sim.intent({ t: "jump" });
        break;
      case "interact":
        this.interact(e.held);
    }
  }

  ui(e: UiEvent): void {
    switch (e.t) {
      case "quickSlot":
        this.quickSlot(e.index);
        break;
      case "markSkill":
        this.deps.host?.markSkill(e.index);
        break;
      case "attack":
        this.attack();
        break;
      case "nextTarget":
        this.nextTarget();
        break;
      case "interact":
        this.interact(e.held);
        break;
      default:
        if (e.t === "jump") this.deps.host?.stopWork();
        this.deps.sim.intent(e as Intent);
    }
  }

  interact(held: boolean): void {
    this.deps.mark?.hide();
    this.deps.host?.interact(held, this.stick === null);
  }

  stand(): void {
    if (!this.auto) return;
    this.auto = false;
    this.steer();
  }

  steer(): void {
    const {
      held,
      deps: { camera, sim, host, mark },
    } = this;
    const dx = held?.dx ?? 0;
    const dy = Math.max(-1, (held?.dy ?? 0) - (this.auto || this.both ? 1 : 0));
    const length = Math.hypot(dx, dy);
    if (length < 0.01) {
      this.stick = null;
      sim.intent({ t: "moveDir", dx: 0, dy: 0 });
      return;
    }
    this.autoAttack(false);
    host?.stopRun();
    if (!this.stick) {
      camera.orbit(0, 0);
      host?.walked();
    }
    mark?.hide();
    this.stick = { dx: dx / length, dy: dy / length };
    this.yaw = NaN;
    this.beforeSteps();
  }

  frame(now: number): void {
    if (this.deps.sim.steered === false) this.stand();
    if (this.deps.sim.me?.entity.dead) this.buffedAt.clear();
    this.fight(now);
    const ms = Math.min(now - this.frameAt, MAX_FRAME_MS);
    this.frameAt = now;
    if (!(ms > 0)) return;
    const { camera, sim } = this.deps;
    const edge = this.deps.edge?.(ms);
    if (edge) camera.turn(-(this.deps.turn?.(edge, 0)[0] ?? edge));
    if (this.side === 0) return;
    const by = (-this.side * TURN_SPEED * ms) / 1e3;
    camera.turn(by);
    if (!this.stick) sim.intent({ t: "turn", by, view: camera.cameraYaw() });
  }

  beforeSteps(): void {
    if (!this.stick) return;
    const yaw = this.deps.camera.cameraYaw();
    if (yaw === this.yaw) return;
    this.yaw = yaw;
    const { dx, dy } = this.stick;
    const cos = Math.cos(yaw);
    const sin = Math.sin(yaw);
    this.deps.sim.intent({ t: "moveDir", dx: -dy * cos + dx * sin, dy: -dy * sin - dx * cos });
  }

  arrived(): void {
    this.yaw = NaN;
  }

  release(): void {
    this.stick = this.held = null;
    this.auto = this.both = false;
    this.side = 0;
    this.buffedAt.clear();
    this.autoAttack(false, true);
  }

  autoAttack(on: boolean, quiet = false): void {
    if (on === this.autoAttacks) return;
    this.autoAttacks = on;
    this.lookAtMs = 0;
    this.tried = null;
    this.passedOver.clear();
    this.autoCast = null;
    this.refusedCasts.clear();
    this.deps.host?.autoAttack(on, quiet);
  }

  fight(now: number): void {
    if (!this.autoAttacks) return;
    const { sim, host } = this.deps;
    host?.autoPotion(now);
    if (now < this.lookAtMs || sim.swinging) return;
    this.lookAtMs = now + LOOK_EVERY_MS;
    this.prey = host?.prey?.monsters ?? null;
    for (const [id, until] of this.passedOver) if (now >= until) this.passedOver.delete(id);
    const step = (): ReturnType<typeof autoAttackStep> => {
      const id = sim.self?.targetId ?? null;
      return autoAttackStep({
        idle: sim.idle && host?.busy !== true,
        target: id === null ? undefined : sim.entity(id),
        enemy: this.hasEnemy(),
        passedOver: id !== null && this.passes(id),
      });
    };
    let next = step();
    if (next === "next") {
      // Before the next monster, even while one strikes already.
      if (host?.autoLoot()) return;
      // The server drops things a moment after the death: one more look before the next monster.
      if (this.tried !== null && (host?.auto.loot.on || this.prey) && !sim.entity(this.tried)?.alive) {
        this.tried = null;
        return;
      }
      this.selectNearest({ passOver: (id) => this.passes(id), ...(host && { within: ATTACK_WITHIN[host.auto.range] }) });
      next = step();
    }
    if (this.castBuff(now) || this.castMarked(now)) return;
    if (next !== "attack") return;
    this.attack(true);
    this.tried = sim.self!.targetId;
  }

  /** Left alone for now. During a hunt that is every monster of another kind that does not attack the player. */
  passes(id: number): boolean {
    if (this.passedOver.has(id)) return true;
    const { sim } = this.deps;
    const e = this.prey && sim.entity(id);
    return e?.kind === "monster" && !this.prey!.includes(e.templateId) && !sim.struckBy(e);
  }

  castMarked(now: number): boolean {
    const { sim, host } = this.deps;
    const id = sim.self?.targetId ?? null;
    if (!host || host.busy || !sim.mayCast || id === null || this.passes(id) || !this.hasEnemy() || !sim.entity(id)?.alive) return false;
    const skills = host.auto.actives.map((baseId) => this.learned(baseId));
    const at = autoSkillSlot(
      skills.map((skill) => skill && { target: skill.target, ...this.readiness(skill, now), reaches: sim.reaches(skill.code) }),
    );
    if (at < 0) return false;
    this.cast(skills[at]!.code, true);
    this.autoCast = skills[at]!.code;
    this.tried = id;
    return true;
  }

  /**
   * Casts the first checked buff whose seconds are over: the server's effects do not say which skill they come from.
   * A cure waits for something to cure instead.
   */
  castBuff(now: number): boolean {
    const { sim, host } = this.deps;
    if (!host || host.busy || !sim.mayCast) return false;
    const target = sim.self?.targetId ?? null;
    const otherChosen = target !== null && target !== host.duelOpponent && sim.entity(target)?.kind === "player";
    for (const [id, seconds] of Object.entries(host.auto.buffs)) {
      const baseId = Number(id);
      const skill = this.learned(baseId);
      const cures = CURES[baseId];
      const due = cures
        ? sim.self!.effects.some((e) => cures.includes(e.id))
        : now >= (this.buffedAt.get(baseId) ?? -Infinity) + seconds * 1e3;
      if (!skill || !due || !sim.wields(sim.me!.entity, skill)) continue;
      // It would go to the chosen player instead.
      if (skill.target === "ally" && otherChosen) continue;
      const { cooling, affordable, refused } = this.readiness(skill, now);
      if (cooling || !affordable || refused) continue;
      this.cast(skill.code, true);
      this.autoCast = skill.code;
      this.buffedAt.set(baseId, now);
      return true;
    }
    return false;
  }

  /** The skill at the character's level; a gauge skill is as high as the full stages. */
  learned(baseId: number): Skill | null {
    const { sim } = this.deps;
    const code = baseId * 10;
    return (sim.me && sim.known(sim.me, isGaugeSkill(code) ? code + Math.max(0, gaugeLevel() - 1) : code)) ?? null;
  }

  readiness({ code, costMp }: Skill, now: number): { cooling: boolean; affordable: boolean; refused: boolean } {
    const { sim } = this.deps;
    return {
      cooling: (sim.self?.cooldownEndsMs.get(code) ?? 0) > sim.timeMs,
      affordable: (sim.self?.blocks.curMp ?? 0) >= costMp && (!isGaugeSkill(code) || gaugeLevel() > 0),
      refused: now < (this.refusedCasts.get(code) ?? 0),
    };
  }

  /** True when auto attack's own try failed: it takes another monster, or waits with the skill, instead of telling the player. */
  autoAttackFailed(key: string): boolean {
    const { tried, autoCast } = this;
    if (autoCast !== null && CAST_REFUSALS.has(key)) {
      const buff = this.buffedAt.delete(Math.floor(autoCast / 10));
      this.refusedCasts.set(autoCast, performance.now() + (buff ? BUFF_AGAIN_MS : CAST_AGAIN_MS));
      return true;
    }
    if (tried === null || tried !== this.deps.sim.self?.targetId || (key !== "targetUnreachable" && key !== "targetMissing")) return false;
    this.passedOver.set(tried, performance.now() + PASS_OVER_MS);
    return true;
  }

  tap(x: number, y: number): void {
    if (this.deps.signs?.tap(x, y)) return;
    const { camera, sim, host } = this.deps;
    const hit = camera.pick(x, y);
    if (hit.t === "ground") {
      this.autoAttack(false);
      host?.walked();
      sim.intent({ t: "moveTo", x: hit.x, y: hit.y });
      this.deps.mark?.show(hit.x, hit.y);
      return;
    }
    if (hit.t !== "none") this.deps.mark?.hide();
    if (hit.t === "thing") host?.tap(hit.id);
    else if (hit.t === "entity" && !host?.tap(hit.id)) {
      if (sim.self?.targetId === hit.id && this.hasEnemy()) this.attack();
      else if (sim.self?.targetId === hit.id) {
        host?.targetChanged(null);
        host?.targetChanged(hit.id);
      } else sim.intent({ t: "select", id: hit.id });
    }
  }

  quickSlot(index: number): void {
    const { sim, data, host } = this.deps;
    const code = host ? host.useQuick(index) : sim.self && quickSkills(sim.self, data)[index]?.code;
    if (code == null) return;
    if (code === "attack") this.attack();
    else this.cast(code as number);
  }

  cast(code: number, auto = false): void {
    this.deps.mark?.hide();
    this.deps.host?.stopWork(auto);
    this.tried = this.autoCast = null;
    this.deps.sim.intent({ t: "useSkill", code });
  }

  hasEnemy(): boolean {
    const target = this.deps.sim.self?.targetId;
    return target != null && (this.deps.sim.entity(target)?.kind === "monster" || target === this.deps.host?.duelOpponent);
  }

  attack(auto = false): void {
    this.tried = null;
    if (!this.hasEnemy()) this.nextTarget();
    if (!this.hasEnemy()) return;
    this.deps.mark?.hide();
    this.deps.host?.stopWork(auto);
    this.deps.sim.intent({ t: "attack" });
  }

  nextTarget(back?: boolean): void {
    const { sim } = this.deps;
    const before = sim.self?.targetId;
    this.selectNearest({ ...(back && { back }) });
    if (before == null && sim.self?.targetId == null && sim.self && !sim.entity(sim.self.id)?.dead) this.deps.nothingNear();
  }

  selectNearest(options: PickOptions): void {
    const { sim, camera, host } = this.deps;
    const sight = camera.sight?.();
    sim.intent({
      t: "selectNearest",
      ...options,
      ...(sight ? { sight } : {}),
      ...(host?.inParty && { ours: (id: number) => host.inParty!(id) }),
    } as Intent);
  }
}

const NPC_LOOK_RANGE = 750;

export function nearestNpcAngle(sim: Sim): number | undefined {
  const me = sim.self && sim.entity(sim.self.id);
  if (!me) return;
  let angle: number | undefined;
  let nearest = NPC_LOOK_RANGE;
  for (const { kind, pos } of sim.entities()) {
    const d = Math.hypot(pos.x - me.pos.x, pos.y - me.pos.y);
    if (kind !== "npc" || d === 0 || d >= nearest) continue;
    nearest = d;
    angle = Math.atan2(pos.y - me.pos.y, pos.x - me.pos.x);
  }
  return angle;
}
