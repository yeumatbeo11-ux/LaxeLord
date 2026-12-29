import { namespace } from "../i18n/i18n.js";
import { el, fraction, setText, setVar } from "../ui/dom.js";
import { ServerMessage } from "@laxelore/protocol/ids.js";
import { decodeAttack } from "@laxelore/protocol/wire.js";
import { Reader } from "@laxelore/protocol/reader.js";
import { chatlogText } from "../panels/social/texts.js";
import { NO_SIGNS, nextSign } from "../panels/social/party-signs.js";
import { isPkTarget } from "../game/pk.js";
import type { HostEntity, HostSim, Point, RawFrame } from "./host.js";

export const tMark = namespace("mark", {
  mark: "Mark this target for your party",
  unmark: "Take the mark away",
  take: "Take the marked target",
  chooseFirst: "Choose a monster first.",
  none: "Your party leader has not marked a target.",
  farOff: "The marked target is too far away.",
  aim: "Take {name}, the target of your target",
  aimAtYou: "Your target is fighting you",
  notNear: "{name} is not near you.",
});
const AIM_REDRAW_MS = 100;

export class TargetOfTargetButton {
  o: { sim(): HostSim | null | undefined; select(id: number): void };
  #name = el("span", "am-name", { dir: "auto" });
  #hp = el("i", "am-hp");
  el = el(
    "button",
    "am",
    { type: "button", hidden: true, onclick: () => this.press() },
    this.#name,
    el("span", "am-swords", { attrs: { "aria-hidden": "true" } }, this.#hp),
  );
  #shownId = 0;
  #next = 0;
  constructor(o: TargetOfTargetButton["o"]) {
    this.o = o;
  }
  mount(root: HTMLElement): void {
    root.querySelector(".lx-target")?.after(this.el);
  }
  press(): void {
    const aim = this.#aim();
    const sim = this.o.sim();
    if (aim && aim.id !== sim?.self?.id) this.o.select(aim.id);
    this.#next = 0;
  }
  frame(now: number): void {
    if (now < this.#next) return;
    this.#next = now + AIM_REDRAW_MS;
    const aim = this.#aim();
    this.el.hidden = !aim;
    if (!aim) {
      this.#shownId = 0;
      return;
    }
    setVar(this.#hp, "--f", String(fraction(aim.hp, aim.maxHp)));
    if (this.#shownId === aim.id) return;
    this.#shownId = aim.id;
    const label = aim.isSelf ? tMark("aimAtYou") : tMark("aim", { name: aim.name });
    setText(this.#name, aim.name);
    this.el.title = label;
    this.el.setAttribute("aria-label", label);
    this.el.classList.toggle("is-me", aim.isSelf);
    this.el.disabled = aim.isSelf;
  }
  #aim(): HostEntity | undefined {
    const sim = this.o.sim();
    const targetId = sim?.self?.targetId ?? null;
    const target = targetId === null ? undefined : sim!.entity(targetId);
    const aim = target && !target.dead && target.fights ? sim!.entity(target.fights) : undefined;
    return aim && !aim.dead ? aim : undefined;
  }
}

type LineKind = "dealt" | "missed" | "taken" | "evaded" | "skill";

export interface CombatLogSource {
  me(): number | null;
  name(id: number): string | undefined;
  skill(code: number): string | undefined;
  inParty(id: number): boolean;
  line(kind: LineKind, text: string): void;
}

interface AttackTarget {
  objectId: number;
  outcome: string;
  value: number;
  hp: number;
}
interface AttackInfo {
  error: number;
  kind: "basic" | "skill";
  casterId: number;
  code: number;
  targets: AttackTarget[];
}

export class CombatLog {
  from: CombatLogSource;
  constructor(from: CombatLogSource) {
    this.from = from;
  }
  receive(frame: RawFrame): void {
    const { id } = frame;
    if (id !== ServerMessage.UseItem && id !== ServerMessage.UseSkill) return;
    const me = this.from.me();
    let attack: AttackInfo;
    if (me === null) return;
    try {
      attack = decodeAttack(new Reader(frame as never), id === ServerMessage.UseSkill ? "skill" : "basic") as unknown as AttackInfo;
    } catch {
      return;
    }
    if (attack.error !== 0) return;
    for (const target of attack.targets) {
      const mine = attack.casterId === me;
      const onMe = target.objectId === me;
      const { name } = this.from;
      const caster = name(attack.casterId);
      const victim = name(target.objectId);
      if (caster === undefined || victim === undefined) continue;
      if (attack.kind === "basic") this.#basic(attack, target, mine, onMe, caster, victim);
      else if (mine || onMe) this.#skill(attack, target, mine, onMe, caster, victim);
    }
  }
  #basic(
    { casterId }: AttackInfo,
    { objectId, outcome, value, hp }: AttackTarget,
    mine: boolean,
    onMe: boolean,
    caster: string,
    victim: string,
  ): void {
    const { line, inParty } = this.from;
    const hit = outcome === "hit" || outcome === "critical";
    if (mine) {
      if (hit) line("dealt", chatlogText(outcome === "critical" ? "dealtHard" : "dealt", { target: victim, n: value }));
      else if (outcome === "miss" || outcome === "block")
        line("missed", chatlogText(outcome === "miss" ? "missed" : "stopped", { target: victim }));
    } else if (onMe) {
      if (hit) line("taken", chatlogText(outcome === "critical" ? "takenHard" : "taken", { name: caster, n: value }));
      else if (outcome === "miss" || outcome === "block")
        line("evaded", chatlogText(outcome === "miss" ? "dodged" : "blocked", { name: caster }));
    } else if (inParty(casterId)) {
      if (hit) line("dealt", chatlogText("partyDealt", { name: caster, target: victim, n: value }));
    } else if (inParty(objectId)) {
      if (hit) line("taken", chatlogText("partyTaken", { target: victim, name: caster, n: value }));
      else if (outcome === "miss") line("skill", chatlogText("partyDodged", { target: victim, name: caster }));
    }
    if (hit && hp === 0 && (mine || inParty(casterId))) line("dealt", chatlogText("died", { target: victim }));
  }
  #skill(
    { code }: AttackInfo,
    { outcome, value }: AttackTarget,
    mine: boolean,
    onMe: boolean,
    caster: string,
    victim: string,
  ): void {
    const { line } = this.from;
    const skill = this.from.skill(code);
    const level = (code % 10) + 1;
    if (skill === undefined) return;
    if (mine && onMe) {
      line("skill", chatlogText("used", { skill, level }));
      return;
    }
    const values = { target: victim, name: caster, skill, level, n: value };
    switch (outcome) {
      case "hit":
        line(mine ? "skill" : "taken", chatlogText(mine ? "skillDealt" : "skillTaken", values));
        break;
      case "critical":
        line(mine ? "dealt" : "taken", chatlogText(mine ? "skillDealtHard" : "skillTakenHard", values));
        break;
      case "miss":
        line(mine ? "missed" : "evaded", chatlogText(mine ? "skillMissed" : "skillDodged", values));
        break;
      case "block":
        line(mine ? "missed" : "evaded", chatlogText(mine ? "skillStopped" : "skillBlocked", values));
        break;
      case "effect":
        line(mine ? "skill" : "taken", chatlogText(mine ? "effectDealt" : "effectTaken", values));
        break;
      case "none":
        line("skill", chatlogText(mine ? "gave" : "got", values));
    }
  }
}

type StreakEvent =
  | { t: "count"; serial: number; count: number }
  | { t: "message"; serial: number; count: number; name: string };

function readStreak({ id, body }: RawFrame): StreakEvent | null {
  if ((id !== 34073 && id !== 34074) || body.byteLength < (id === 34073 ? 20 : 24)) return null;
  const view = new DataView(body.buffer, body.byteOffset, body.byteLength);
  const serial = view.getUint32(12, true);
  const count = view.getUint32(16, true);
  if (id === 34073) return { t: "count", serial, count };
  const rest = body.subarray(24);
  const end = rest.indexOf(0);
  return { t: "message", serial, count, name: new TextDecoder("gb18030").decode(end < 0 ? rest : rest.subarray(0, end)) };
}

type StreakNote = { t: "rules"; seconds: number } | { t: "bonus"; exp: number };

function readStreakNote({ id, body }: RawFrame): StreakNote | null {
  if (id !== 310004 || body.byteLength <= 12) return null;
  try {
    const note = JSON.parse(new TextDecoder().decode(body.subarray(12)));
    return note?.t === "rules"
      ? note.seconds > 0 && Number.isFinite(note.seconds)
        ? note
        : null
      : note?.t === "bonus" && note.exp >= 0
        ? note
        : null;
  } catch {
    return null;
  }
}

interface KillstreakView {
  count(n: number, now: number): void;
  message(n: number, name: string | null, now: number): void;
  bonus(exp: number, now: number): void;
  frame(now: number): void;
  clear(): void;
}

export class KillStreak {
  options: { serial(): number; sound?(id: number): void; windowMs?: number };
  #root: HTMLElement | null = null;
  #view: KillstreakView | null = null;
  #loading = false;
  #windowMs: number;
  #waiting = new Map<string, (view: KillstreakView) => void>();
  constructor(options: KillStreak["options"]) {
    this.options = options;
    this.#windowMs = options.windowMs ?? 2e4;
  }
  mount(root: HTMLElement): void {
    this.#root = root;
  }
  receive(frame: RawFrame, now = performance.now()): void {
    if (frame.id === 310004) {
      const note = readStreakNote(frame);
      if (note?.t === "rules") this.#windowMs = note.seconds * 1e3;
      if (note?.t === "bonus") this.#use("bonus", (v) => v.bonus(note.exp, now));
      return;
    }
    const event = readStreak(frame);
    if (!event || event.count < 1) return;
    const own = event.serial === this.options.serial();
    if (event.t === "count") {
      if (own) this.#use("count", (v) => v.count(event.count, now));
    } else this.#use("message", (v) => v.message(event.count, own ? null : event.name, now));
  }
  frame(now: number): void {
    this.#view?.frame(now);
  }
  clear(): void {
    this.#waiting.clear();
    this.#view?.clear();
  }
  #use(kind: string, run: (view: KillstreakView) => void): void {
    if (this.#view) {
      run(this.#view);
      return;
    }
    this.#waiting.set(kind, run);
    if (this.#loading || !this.#root) return;
    this.#loading = true;
    const root = this.#root;
    import("../hud/killstreak-view.js")
      .then(({ createView }) =>
        createView(root, () => this.#windowMs, (id: number) => this.options.sound?.(id)),
      )
      .then((view: KillstreakView) => {
        this.#view = view;
        for (const run of this.#waiting.values()) run(view);
        this.#waiting.clear();
      })
      .catch((error: unknown) => {
        this.#loading = false;
        console.warn("no kill streak", error);
      });
  }
}

const MARK_REDRAW_MS = 200;

interface PartySigns {
  first: number;
  second: number;
}
interface MarkModel {
  party: { signs: PartySigns } | null | undefined;
  isLeader: boolean;
  text: { noPartyYet: string };
  sign(id: number, on: boolean): void;
  unsign(id: number): void;
}
interface SignsView {
  show(signs: PartySigns): void;
  dispose(): void;
}

export class MarkButton {
  o: {
    sim(): HostSim | null | undefined;
    model(): MarkModel | null | undefined;
    scene(): unknown;
    select(id: number): void;
    toast(text: string): void;
    key(): string;
  };
  el = el("button", "lx-icon mk-target", { type: "button", hidden: true, onclick: () => this.press() });
  #next = 0;
  #signs: SignsView | null = null;
  #scene: unknown = null;
  constructor(o: MarkButton["o"]) {
    this.o = o;
  }
  mount(root: HTMLElement): void {
    root.querySelector(".lx-target")?.after(this.el);
  }
  press(): void {
    const model = this.o.model();
    const sim = this.o.sim();
    const targetId = sim?.self?.targetId ?? null;
    if (!model || !sim?.self) return;
    if (!model.party) {
      this.o.toast(model.text.noPartyYet);
      return;
    }
    const { first, second } = model.party.signs;
    if (model.isLeader) {
      if (targetId !== null && (targetId === first || targetId === second)) model.sign(targetId, false);
      else if (targetId !== null && this.#markable(targetId)) model.sign(targetId, true);
      else this.o.toast(tMark("chooseFirst"));
    } else {
      const next = nextSign(model.party.signs as never, targetId, (id: number) => this.#stands(id));
      if (next === null) {
        if (targetId === null || (targetId !== first && targetId !== second)) this.o.toast(tMark(first ? "farOff" : "none"));
      } else this.o.select(next);
    }
    this.#next = 0;
  }
  frame(now: number): void {
    if (now < this.#next) return;
    this.#next = now + MARK_REDRAW_MS;
    const model = this.o.model();
    const sim = this.o.sim();
    this.#forgetGone();
    const party = model?.party;
    const signs: PartySigns = party?.signs ?? (NO_SIGNS as PartySigns);
    const targetId = sim?.self?.targetId ?? null;
    const leads = model?.isLeader === true;
    const marked = targetId !== null && (targetId === signs.first || targetId === signs.second);
    this.el.hidden =
      !party ||
      (leads
        ? targetId === null || !(marked || this.#markable(targetId))
        : nextSign(signs as never, targetId, (id: number) => this.#stands(id)) === null);
    if (!this.el.hidden) {
      const key = this.o.key();
      const label = tMark(leads ? (marked ? "unmark" : "mark") : "take");
      this.el.classList.toggle("is-on", leads && marked);
      if (this.el.getAttribute("aria-label") !== label) this.el.setAttribute("aria-label", label);
      const title = key ? `${label} (${key})` : label;
      if (this.el.title !== title) this.el.title = title;
    }
    this.#drawSigns();
  }
  end(): void {
    this.el.hidden = true;
    this.#signs?.dispose();
    this.#signs = this.#scene = null;
  }
  #forgetGone(): void {
    const model = this.o.model();
    const signs = model?.party?.signs;
    const sim = this.o.sim();
    if (model && signs?.first && sim?.self)
      for (const id of [signs.first, signs.second]) {
        const entity = id ? sim.entity(id) : undefined;
        if (!id || (entity && !entity.dead)) continue;
        if (model.isLeader) model.sign(id, false);
        else if (entity) model.unsign(id);
      }
  }
  #drawSigns(): void {
    const signs: PartySigns = this.o.model()?.party?.signs ?? (NO_SIGNS as PartySigns);
    const scene = this.o.scene() ?? null;
    if (this.#scene && scene !== this.#scene) {
      this.#signs?.dispose();
      this.#signs = this.#scene = null;
    }
    if (!this.#scene && scene && signs.first) {
      this.#scene = scene;
      const calm = matchMedia("(prefers-reduced-motion: reduce)");
      import("../fx/signs.js").then(
        ({ Signs }) => {
          if (this.#scene !== scene || this.#signs) return;
          this.#signs = new Signs({
            scene: scene as never,
            stands: (id: number) => this.#stands(id),
            calm: () => calm.matches,
          }) as unknown as SignsView;
          this.#signs.show(this.o.model()?.party?.signs ?? (NO_SIGNS as PartySigns));
        },
        (error: unknown) => console.warn("no signs over marked targets", error),
      );
    }
    this.#signs?.show(signs);
  }
  #stands(id: number): boolean {
    const entity = this.o.sim()?.entity(id);
    return entity !== undefined && !entity.dead;
  }
  #markable(id: number): boolean {
    const entity = this.o.sim()?.entity(id);
    return entity !== undefined && !entity.dead && (entity.kind === "monster" || isPkTarget(id));
  }
}

const FOLLOW_NEAR = 50;
const FOLLOW_SLACK = 25;
const FOLLOW_ASK_MS = 250;
const FOLLOW_ASK_SLOW_MS = 1e3;
const FOLLOW_GIVE_UP_MS = 5e3;
const FOLLOW_STOP_AT = 0.9;
const distance = (a: Point, b: Point): number => Math.hypot(a.x - b.x, a.y - b.y);
const spot = ({ x, y }: Point): Point => ({ x, y });

interface Following {
  id: number;
  me: Point;
  steppedAt: number;
  other: Point;
  movedAt: number;
  goal: Point | null;
  askedAt: number;
}

export class FollowTarget {
  game: { entity(id: number): HostEntity | undefined; intent(intent: unknown): void };
  #on: Following | null = null;
  constructor(game: FollowTarget["game"]) {
    this.game = game;
  }
  get target(): number | null {
    return this.#on?.id ?? null;
  }
  start(id: number): void {
    this.#on = null;
    const other = this.game.entity(id);
    if (!other || other.kind !== "player" || other.isSelf || other.dead) return;
    this.#on = {
      id,
      me: { x: NaN, y: NaN },
      steppedAt: NaN,
      other: spot(other.pos),
      movedAt: -1 / 0,
      goal: null,
      askedAt: -1 / 0,
    };
  }
  stop(): void {
    this.#on = null;
  }
  end(): void {
    if (this.#on?.goal) this.game.intent({ t: "stop" });
    this.#on = null;
  }
  frame(now: number, self: HostEntity | undefined): void {
    const on = this.#on;
    if (!on || !self) return;
    const other = this.game.entity(on.id);
    if (!other || other.dead || self.dead) {
      this.end();
      return;
    }
    if (distance(self.pos, on.me) > 1) [on.me, on.steppedAt] = [spot(self.pos), now];
    if (distance(other.pos, on.other) > 1) [on.other, on.movedAt] = [spot(other.pos), now];
    const apart = distance(self.pos, other.pos);
    const still = now - on.steppedAt > FOLLOW_ASK_MS;
    const moving = now - on.movedAt < FOLLOW_ASK_MS;
    if (apart <= FOLLOW_NEAR + (still && moving ? FOLLOW_SLACK : 0)) {
      on.goal = null;
      on.steppedAt = Math.max(on.steppedAt, now - FOLLOW_ASK_MS - 1);
      return;
    }
    if (now - on.steppedAt > FOLLOW_GIVE_UP_MS) {
      this.#on = null;
      return;
    }
    if (
      now - on.askedAt < (on.goal && still ? FOLLOW_ASK_SLOW_MS : FOLLOW_ASK_MS) ||
      (on.goal && !still && distance(on.goal, other.pos) <= 12.5)
    )
      return;
    [on.goal, on.askedAt] = [spot(other.pos), now];
    const k = (FOLLOW_NEAR * FOLLOW_STOP_AT) / apart;
    this.game.intent({
      t: "moveTo",
      x: other.pos.x + (self.pos.x - other.pos.x) * k,
      y: other.pos.y + (self.pos.y - other.pos.y) * k,
    });
  }
}
