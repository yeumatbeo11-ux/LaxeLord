import { BOSS_MOVES, BOSS_SOUND } from "../../../data/boss-moves.js";
import { CRYPT_TAG } from "../../../game/seek.js";
import { classEmblem } from "../../../hud/parts.js";
import { number } from "../../../i18n/i18n.js";
import { cryptLabel, cryptText, formatRunTime } from "../../../props/crypt/texts.js";
import { button, closeButton, el, setText, setVar } from "../../../ui/dom.js";
import { cardExpired, CardQueue, hideFirst } from "./cards.js";
import { honours, type Shine } from "./honours.js";
import { effectIcon, ICON_EFFECTS } from "./icons.js";
import type {
  Advice,
  Cast,
  Chest,
  DungeonMsg,
  DungeonMsgOf,
  ItemCount,
  PartySize,
  RecordTable,
  RunResult,
  TraderOffer,
} from "./run.js";
import type { Stage } from "./stage.js";

const SIZES: PartySize[] = ["duo", "party", "raid"];
const TABS: [Tab, string][] = [
  ["enter", "ui.tabEnter"],
  ["signs", "ui.tabSigns"],
  ["records", "ui.tabRecords"],
  ["trader", "ui.tabTrader"],
];
const SIGN_ROWS: [string, string, string][] = [
  ["out", "ui.signOut", "ui.signOutAbout"],
  ["front", "ui.signFront", "ui.signFrontAbout"],
  ["together", "ui.signTogether", "ui.signTogetherAbout"],
];
const MARK_ICONS: Record<string, string> = {
  flame: "flame",
  brand: "brand",
  soul: "soul",
  shield: "shield",
  strong: "strong",
  frenzy: "frenzy",
  dim: "dim",
};
const HEAD_MARKS = new Set(["flame", "brand", "soul", "shield"]);
const GUARD_MARKS = ["shield", "dim"];
const UNTOLD_MARKS = new Set(["flame", "brand", "shield", "dim"]);
const KEEP_BANNER_MS = 6e3;
const NEAR_EVERY_MS = 5e3;
const TOP_MIN_PX = 92;
const BANNER_MS = 3600;
const CARD_MS = 14e3;

type Tab = "enter" | "signs" | "records" | "trader";
type CryptKey = Parameters<typeof cryptText>[0];

export function drawDigits(element: HTMLElement, n: number): void {
  const text = String(n);
  if (element.dataset.n === text) return;
  element.dataset.n = text;
  element.replaceChildren(
    ...[...text].map((digit) => {
      const i = el("i", "dg-digit");
      i.style.setProperty("--x", String(Number(digit) % 5));
      i.style.setProperty("--y", String(Math.floor(Number(digit) / 5)));
      return i;
    }),
  );
}

export const castKey = (cast: Cast): string => `${cast.objectId} ${cast.move} ${cast.startedAt}`;

interface NearPlayer {
  objectId: number;
  name: string;
  classId: number;
  level: number;
}

export class DungeonView {
  s: Stage;
  name = el("strong");
  percent = el("b", "", { attrs: { dir: "ltr" } });
  hp = el("i");
  notches = el("span", "dg-notches", { attrs: { "aria-hidden": "true" } });
  phase = el("small");
  state = el("small", "dg-state");
  guards = el("span", "dg-guards");
  castIcon = el("span", "dg-cast-icon");
  castName = el("span");
  castStop = el("em", "", {}, effectIcon("stun", "dg-stun"));
  castFill = el("i");
  cast = el("div", "dg-cast", { hidden: true }, this.castFill, this.castIcon, this.castName, this.castStop);
  boss = el(
    "section",
    "dg-boss",
    { hidden: true, attrs: { role: "group" } },
    el("div", "dg-boss-head", {}, this.name, this.phase, this.percent),
    el("div", "dg-hp", {}, this.hp, this.notches),
    this.cast,
    this.guards,
    this.state,
  );
  run = el("div", "dg-run", { hidden: true });
  time = el("span", "", { attrs: { dir: "ltr", role: "timer" } });
  note = el("span", "dg-note");
  spoken = el("p", "dg-spoken", { attrs: { role: "status", "aria-live": "assertive" } });
  bannerName = el("b");
  bannerText = el("span");
  bannerEl = el("div", "dg-banner", { hidden: true }, this.bannerName, this.bannerText);
  heads = el("div", "dg-heads", { attrs: { "aria-hidden": "true" } });
  numbers = new Map<number, HTMLElement>();
  marks = new Map<string, HTMLElement>();
  thing = el("button", "dg-thing", {
    type: "button",
    hidden: true,
    onclick: () => {
      if (this.s.run.inside) this.s.d.use();
      else this.s.d.tap();
    },
  });
  gate = el("div", "dg-gate", { hidden: true });
  offer = el("section", "lx-panel dg-offer", {
    hidden: true,
    attrs: { role: "alertdialog", "aria-label": cryptText("ui.question") },
  });
  offerTime = el("b", "", { attrs: { dir: "ltr" } });
  leave = el("section", "lx-panel dg-offer", {
    hidden: true,
    attrs: { role: "alertdialog", "aria-label": cryptText("ui.leave") },
  });
  card = el("section", "lx-panel dg-card", { hidden: true, attrs: { role: "status" } });
  death = el("p", "dg-breath", { hidden: true, attrs: { role: "status" } });
  gm = el("pre", "dg-gm", { hidden: true, attrs: { dir: "ltr" } });
  asked: DungeonMsgOf<"offer"> | null = null;
  near: NearPlayer[] = [];
  askedOnce = new Set<string>();
  nearAt = 0;
  invite: { open: boolean; inside: number } = { open: false, inside: 0 };
  offers: TraderOffer[] | null = null;
  startedAt = 0;
  rows: { week: RecordTable; all: RecordTable } | null = null;
  span: "week" | "all" = "week";
  size: PartySize = "duo";
  seals = 0;
  tab: Tab = "enter";
  cardAt = 0;
  room: { text: string; endsAt: number } | null = null;
  cards = new CardQueue();
  kept: { name: string; text: string; until: number } | null = null;
  bannerUntil = 0;
  cardUntil = 0;
  bossKey = "";
  castKey = "";
  told = "";
  guardsKey = "";
  marksKey = "";
  root: HTMLElement | null;

  constructor(stage: Stage) {
    this.s = stage;
    this.seals = stage.d.hello?.seals ?? 0;
    this.run.append(this.time, this.note, button(cryptText("ui.leave"), "dg-leave", () => this.askLeave()));
    stage.d.el.append(
      this.heads,
      this.gate,
      this.thing,
      this.boss,
      this.run,
      this.bannerEl,
      this.spoken,
      this.card,
      this.offer,
      this.leave,
      this.gm,
    );
    this.root = stage.d.el.closest<HTMLElement>(".has-host");
    this.root?.querySelector(".lx-hud > .is-death .lx-row")?.after(this.death);
  }

  plain(): void {
    this.root?.classList.remove("dg-inside", "dg-fight", "dg-dead", "dg-aims");
  }

  dispose(): void {
    this.death.remove();
    this.plain();
    this.s.d.el.replaceChildren();
    this.s.d.window.replaceChildren();
  }

  hide(): void {
    this.thing.hidden = this.gate.hidden = true;
    this.heads.replaceChildren();
    this.marks.clear();
    this.numbers.clear();
    this.bars.clear();
    this.marksKey = "";
  }

  receive(msg: DungeonMsg): void {
    const { d } = this.s;
    switch (msg.t) {
      case "offer":
        if (this.asked?.id !== msg.id) d.close();
        this.asked = msg;
        this.drawOffer();
        break;
      case "offerEnd":
        if (this.asked?.id === msg.id) {
          this.asked = null;
          this.offer.hidden = true;
        }
        if (msg.why === "nobody" || msg.why === "cancelled") d.o.game.ui.toast(cryptText(`ui.${msg.why}`));
        break;
      case "room": {
        const text = cryptText("ui.room", { n: Math.max(1, Math.round((msg.endsAt - msg.now) / 1e3)) });
        this.room = { text, endsAt: msg.endsAt };
        d.o.game.ui.toast(text);
        d.o.say(text);
        d.o.game.sound?.(BOSS_SOUND);
        this.refresh();
        break;
      }
      case "near":
        if (JSON.stringify(msg.players) !== JSON.stringify(this.near)) {
          this.near = msg.players;
          this.refresh();
        }
        break;
      case "invite":
        this.invite = msg;
        this.refresh();
        break;
      case "state":
        d.close();
        this.asked = null;
        if (msg.state.startedAt !== this.startedAt) {
          this.startedAt = msg.state.startedAt;
          this.cards.drop(false);
        }
        this.offer.hidden = this.leave.hidden = true;
        break;
      case "run":
        this.startedAt = msg.startedAt;
        break;
      case "left":
        this.cards.drop(true);
        for (const element of [
          this.leave,
          this.card,
          this.boss,
          this.run,
          this.bannerEl,
          this.thing,
          this.gate,
          this.death,
          this.gm,
        ])
          element.hidden = true;
        this.plain();
        break;
      case "chest":
        this.drawChest(msg.chest);
        break;
      case "result":
        this.cards.add(null, performance.now(), () => {
          this.drawResult(msg.result);
        });
        break;
      case "records":
        this.rows = msg;
        this.refresh();
        break;
      case "seals":
        this.seals = msg.count;
        if (msg.add) d.o.say(cryptText("ui.sealsGot", { n: msg.add }));
        this.refresh();
        break;
      case "trader":
        this.offers = msg.offers;
        this.seals = msg.seals;
        this.refresh();
        break;
      case "traded":
        this.seals = msg.seals;
        d.o.game.ui.toast(cryptText("ui.traded"));
        for (const item of msg.items) d.o.say(this.itemText(item));
        d.send({ op: "trader" });
        break;
      case "look":
        this.refresh();
        break;
      case "gm":
        this.gm.hidden = msg.lines.length === 0;
        this.gm.textContent = msg.lines.join("\n");
    }
  }

  itemText(item: ItemCount): string {
    const name = this.s.d.o.itemName(item.id);
    return item.count > 1 ? `${name} x${number(item.count)}` : name;
  }

  banner(name: string, text: string): void {
    setText(this.spoken, [name, text].filter(Boolean).join(". "));
    if (this.s.run.threat)
      this.kept = { name: name || this.kept?.name || "", text, until: performance.now() + KEEP_BANNER_MS };
    else this.raise(name, text);
  }

  raise(name: string, text: string): void {
    this.kept = null;
    if (name || performance.now() > this.bannerUntil) setText(this.bannerName, name);
    setText(this.bannerText, text);
    this.bannerEl.classList.toggle("is-line", !this.bannerName.textContent);
    this.bannerUntil = performance.now() + BANNER_MS;
    this.bannerEl.hidden = false;
    this.bannerEl.classList.remove("is-new");
    void this.bannerEl.offsetWidth;
    this.bannerEl.classList.add("is-new");
  }

  frame(now: number, me: { x: number; y: number }, advice: Advice | null): void {
    const { run, d } = this.s;
    const boss = run.boss;
    const { root } = this;
    const sim = d.o.game.sim();
    const dead = sim?.entity(this.s.me)?.dead === true;
    root?.classList.toggle("dg-inside", run.inside);
    root?.classList.toggle("dg-dead", run.inside && dead);
    root?.classList.toggle("dg-fight", !!boss);
    root?.classList.toggle("dg-aims", !!boss && sim?.self?.targetId === boss.objectId);
    if (this.asked) {
      const left = Math.ceil((d.clock.local(this.asked.endsAt) - now) / 1e3);
      setText(this.offerTime, cryptText("ui.seconds", { n: Math.max(0, left) }));
      if (left < -3) {
        this.asked = null;
        this.offer.hidden = true;
      }
    }
    if (this.kept && now > this.kept.until) this.kept = null;
    if (this.kept && !run.threat) this.raise(this.kept.name, this.kept.text);
    if (this.bannerUntil && (now > this.bannerUntil || run.threat)) {
      this.bannerUntil = 0;
      this.bannerEl.hidden = true;
      setText(this.bannerName, "");
    }
    this.cards.frame(now, this.s.waits, this.card.hidden ? null : this.cardAt, this.s.unopened);
    if (
      this.cardUntil &&
      cardExpired(now, this.cardUntil, this.card.matches(":hover, :focus-within"), run.casts.size > 0 || run.boss !== null)
    ) {
      this.cardUntil = 0;
      this.card.hidden = true;
    }
    this.drawNear(me);
    if (this.tab === "enter" && !run.inside && !d.window.hidden && now > this.nearAt) {
      this.nearAt = now + NEAR_EVERY_MS;
      d.send({ op: "near" });
    }
    if (!run.inside) {
      this.boss.hidden = this.run.hidden = true;
      this.tell(null, true);
      this.drawMarks();
      return;
    }
    this.drawBoss(now);
    const leaving = run.leaving;
    const left = leaving ? d.clock.local(leaving.endsAt) - now : 0;
    this.run.hidden = !!boss && !leaving;
    setText(
      this.time,
      run.startedAt && !boss ? cryptText("ui.run", { time: formatRunTime(now - d.clock.local(run.startedAt)) }) : "",
    );
    setText(
      this.note,
      leaving
        ? leaving.why === "party"
          ? cryptText("ui.leavingParty", { n: Math.max(0, Math.ceil(left / 1e3)) })
          : cryptText("ui.leavingTime", { time: formatRunTime(left) })
        : run.waiting && !dead
          ? cryptText("ui.waitHere")
          : "",
    );
    this.death.hidden = !dead;
    if (dead)
      setText(
        this.death,
        run.waiting
          ? cryptText("ui.noBreath")
          : run.breath
            ? cryptText("ui.breath", { n: run.breath.left, max: run.breath.max })
            : "",
      );
    this.tell(dead ? null : advice, dead);
    this.drawCasts(now);
    this.drawMarks();
    this.drawNumbers(now);
  }

  drawBoss(now: number): void {
    const { run, d } = this.s;
    const boss = run.boss;
    this.boss.hidden = !boss;
    if (!boss) {
      this.bossKey = "";
      return;
    }
    const hp = Math.max(0, boss.hp / boss.maxHp);
    const key = `${boss.key} ${boss.phase} ${boss.phases.join()}`;
    if (key !== this.bossKey) {
      this.bossKey = key;
      const name = cryptLabel("boss", boss.key);
      setText(this.name, name);
      this.boss.setAttribute("aria-label", name);
      setText(this.phase, boss.phases.length > 1 ? cryptText("ui.phase", { n: boss.phase }) : "");
      this.notches.replaceChildren(
        ...boss.phases
          .filter((at) => at < 100)
          .map((at) => {
            const notch = el("i", hp * 100 <= at ? "is-past" : "");
            notch.style.setProperty("inset-inline-start", `${at}%`);
            return notch;
          }),
      );
    }
    setVar(this.hp, "--f", hp.toFixed(4));
    setText(this.percent, `${Math.ceil(hp * 100)}%`);
    const marks = run.marksOf(boss.objectId);
    const guards = GUARD_MARKS.filter((kind) => marks.some((mark) => mark.kind === kind));
    const strong = marks.filter((mark) => mark.kind === "strong").reduce((sum, mark) => sum + mark.percent, 0);
    const enrage = boss.enrageAt ? d.clock.local(boss.enrageAt) - now : 1 / 0;
    setText(
      this.state,
      [
        strong > 0 && cryptText("ui.strong", { n: strong }),
        boss.enraged ? cryptText("ui.enraged") : enrage < 6e4 && cryptText("ui.enrageIn", { time: formatRunTime(enrage) }),
      ]
        .filter(Boolean)
        .join(" · "),
    );
    if (guards.join() !== this.guardsKey) {
      this.guardsKey = guards.join();
      this.guards.replaceChildren(...guards.map((kind) => effectIcon(MARK_ICONS[kind]!)));
    }
    this.boss.classList.toggle("is-angry", boss.enraged);
    const cast = run.casts.get(boss.objectId) ?? [...run.casts.values()].find((other) => other.interruptible);
    this.cast.hidden = !cast;
    if (!cast) {
      this.castKey = "";
      return;
    }
    const start = d.clock.local(cast.startedAt);
    const end = d.clock.due(cast.endsAt);
    const key2 = `${cast.objectId} ${cast.move} ${cast.startedAt}`;
    if (key2 !== this.castKey) {
      this.castKey = key2;
      setText(this.castName, cryptLabel("move", cast.move));
      this.castIcon.replaceChildren(effectIcon(BOSS_MOVES[cast.move]?.icon ?? "pulse"));
      this.castStop.hidden = !cast.interruptible;
      this.cast.classList.toggle("is-stoppable", cast.interruptible);
    }
    setVar(this.castFill, "--f", Math.min(1, Math.max(0, (now - start) / Math.max(1, end - start))).toFixed(3));
  }

  bars = new Map<string, HTMLElement>();

  drawCasts(now: number): void {
    const { run, d } = this.s;
    const bossId = run.boss?.objectId;
    for (const [key, bar] of this.bars)
      if (![...run.casts.values()].some((cast) => castKey(cast) === key && cast.objectId !== bossId)) {
        bar.remove();
        this.bars.delete(key);
      }
    for (const cast of run.casts.values()) {
      if (cast.objectId === bossId) continue;
      const key = castKey(cast);
      const start = d.clock.local(cast.startedAt);
      const end = d.clock.due(cast.endsAt);
      const at = d.o.game.project(cast.objectId);
      let bar = this.bars.get(key);
      if (!bar) {
        bar = el(
          "div",
          `dg-cast dg-over ${cast.interruptible ? "is-stoppable" : ""}`,
          {},
          el("i"),
          el("span", "dg-cast-icon", {}, effectIcon(BOSS_MOVES[cast.move]?.icon ?? "pulse")),
          el("span", "", {}, cryptLabel("move", cast.move)),
          cast.interruptible && el("em", "", {}, effectIcon("stun", "dg-stun")),
        );
        this.heads.append(bar);
        this.bars.set(key, bar);
      }
      bar.hidden = !at || now > end + 100;
      setVar(
        bar.firstElementChild as HTMLElement,
        "--f",
        Math.min(1, Math.max(0, (now - start) / Math.max(1, end - start))).toFixed(3),
      );
      if (at) bar.style.transform = `translate(${at.x.toFixed(1)}px, ${(at.y - 6).toFixed(1)}px) translate(-50%, -100%)`;
    }
  }

  tell(advice: Advice | null, quiet: boolean): void {
    const { run, me } = this.s;
    let text = advice
      ? cryptText(
          ({ out: "ui.callOut", front: "ui.callFront", together: "ui.callTogether", here: "ui.callHere" } as const)[
            advice.what
          ],
        )
      : "";
    if (!quiet && !text) {
      const marks = [...run.marks.values()];
      const mine = marks.filter((mark) => mark.objectId === me);
      const flame = mine.find((mark) => mark.kind === "flame");
      const brand = marks.find((mark) => mark.kind === "brand" && mark.objectId !== me);
      if (mine.some((mark) => mark.kind === "brand")) text = cryptText("ui.callBrandMe");
      else if (brand && this.s.healer) text = cryptText("ui.callBrand", { name: this.s.name(brand.objectId) });
      else if (flame)
        text = flame.hitsLeft === 1 ? cryptText("ui.callFlameLast") : cryptText("ui.callFlame", { n: flame.hitsLeft });
    }
    if (text !== this.told) {
      this.told = text;
      setText(this.spoken, text);
    }
  }

  effects(objectId: number): {
    effect: { id: number; p0: number; p1: number; p2: number; remainingMs: null };
    endMs: number;
    words: string;
    untold?: boolean;
  }[] {
    const words = (mark: { kind: string; hitsLeft: number; percent: number }): string =>
      ({
        flame: mark.hitsLeft === 1 ? cryptText("ui.callFlameLast") : cryptText("ui.callFlame", { n: mark.hitsLeft }),
        brand:
          objectId === this.s.me ? cryptText("ui.callBrandMe") : cryptText("ui.callBrand", { name: this.s.name(objectId) }),
        soul: cryptLabel("kind", "wandering-soul"),
        shield: cryptText("ui.shielded"),
        strong: cryptText("ui.strong", { n: mark.percent }),
        dim: cryptText("ui.dimmed", { n: mark.percent }),
        frenzy: cryptText("ui.enraged"),
      })[mark.kind]!;
    return this.s.run
      .marksOf(objectId)
      .filter((mark) => mark.kind in MARK_ICONS)
      .map((mark) => ({
        effect: { id: ICON_EFFECTS[MARK_ICONS[mark.kind]!]!, p0: 0, p1: 0, p2: 0, remainingMs: null },
        endMs: 1 / 0,
        words: words(mark),
        ...(UNTOLD_MARKS.has(mark.kind) && { untold: true }),
      }));
  }

  drawMarks(): void {
    const { run, d } = this.s;
    const wanted = new Map<string, { who: number; name: string; text: string }>();
    for (const sign of run.signs.values())
      if (sign.blownAt === 1 / 0) for (const who of sign.on) wanted.set(`s${sign.id} ${who}`, { who, name: sign.kind, text: "" });
    for (const mark of run.marks.values()) {
      const icon = MARK_ICONS[mark.kind];
      if (icon && HEAD_MARKS.has(mark.kind))
        wanted.set(`${mark.kind} ${mark.objectId}`, {
          who: mark.objectId,
          name: icon,
          text:
            mark.kind === "flame" && mark.hitsLeft
              ? String(mark.hitsLeft)
              : mark.kind === "brand" && mark.need
                ? `${Math.min(99, Math.round((mark.healed / mark.need) * 100))}%`
                : "",
        });
    }
    for (const [key, element] of this.marks)
      if (!wanted.has(key)) {
        element.remove();
        this.marks.delete(key);
      }
    const stacked = new Map<number, number>();
    for (const [key, mark] of wanted) {
      let element = this.marks.get(key);
      if (!element) {
        element = el("span", "dg-mark", {}, effectIcon(mark.name), el("b"));
        this.heads.append(element);
        this.marks.set(key, element);
      }
      setText(element.lastElementChild!, mark.text);
      const at = d.o.game.project(mark.who);
      const index = stacked.get(mark.who) ?? 0;
      stacked.set(mark.who, index + 1);
      element.hidden = !at;
      const lift = [...run.casts.values()].some((cast) => cast.objectId === mark.who && cast.objectId !== run.boss?.objectId)
        ? 26
        : 8;
      if (at)
        element.style.transform = `translate(${(at.x + index * 30).toFixed(1)}px, ${(at.y - lift).toFixed(1)}px) translate(-50%, -100%)`;
    }
    const key = [...wanted].map(([k, mark]) => `${k}${mark.text}`).join();
    if (key !== this.marksKey) {
      this.marksKey = key;
      for (const bar of this.root?.querySelectorAll<HTMLElement>(".sx-bar") ?? []) {
        bar.querySelector(".dg-bar-marks")?.remove();
        const id = Number(bar.dataset.id);
        const own = [...wanted.values()].filter((mark) => mark.who === id);
        if (own.length) bar.append(el("span", "dg-bar-marks", {}, ...own.map((mark) => effectIcon(mark.name))));
      }
    }
  }

  drawNumbers(now: number): void {
    const { run, d } = this.s;
    for (const [id, element] of this.numbers)
      if (!run.signs.has(id)) {
        element.remove();
        this.numbers.delete(id);
      }
    for (const sign of run.signs.values()) {
      const left = (d.clock.due(sign.hitAt) - now) / 1e3;
      const shown = sign.blownAt === 1 / 0 && left > 0 && (this.s.calm || sign.kind === "light");
      let element = this.numbers.get(sign.id);
      if (!shown) {
        if (element) element.hidden = true;
        continue;
      }
      if (!element) {
        element = el("b", "dg-number", { attrs: { dir: "ltr" } });
        this.heads.append(element);
        this.numbers.set(sign.id, element);
      }
      const ahead = sign.kind === "front" ? sign.radius * 0.55 : 0;
      const at = this.s.project(sign.x + Math.cos(sign.facing) * ahead, sign.y + Math.sin(sign.facing) * ahead, 6);
      element.hidden = !at;
      drawDigits(element, Math.ceil(left));
      if (at) element.style.transform = `translate(${at.x.toFixed(1)}px, ${at.y.toFixed(1)}px) translate(-50%, -50%)`;
    }
  }

  drawNear(me: { x: number; y: number }): void {
    const { run } = this.s;
    const near = this.s.d.o.busy() ? null : (this.s.nearest(me) ?? this.s.sign(me));
    const at = near && this.s.project(near.at.x, near.at.y, near.at.up ?? (near.thing || near.text ? 60 : 85));
    const place = (element: HTMLElement, spot: { x: number; y: number }): void => {
      element.style.transform = `translate(${spot.x.toFixed(1)}px, ${spot.y.toFixed(1)}px) translate(-50%, -100%)`;
    };
    this.thing.hidden = !at;
    if (at) {
      setText(
        this.thing,
        near!.text === void 0 ? (near!.thing ? cryptLabel("object", near!.thing.kind) : cryptText("ui.title")) : near!.text,
      );
      place(this.thing, run.inside && near!.text === void 0 ? at : { x: at.x, y: Math.max(at.y, TOP_MIN_PX) });
    }
    let label = "";
    let spot: { x: number; y: number } | null = null;
    for (const gate of run.gates.values()) {
      if (gate.open) continue;
      const x = Math.min(gate.x2, Math.max(gate.x1, me.x));
      const y = Math.min(gate.y2, Math.max(gate.y1, me.y));
      if (Math.hypot(me.x - x, me.y - y) < 260) {
        label = cryptLabel("gate", gate.id);
        spot = this.s.project((gate.x1 + gate.x2) / 2, (gate.y1 + gate.y2) / 2, 70);
        break;
      }
    }
    this.gate.hidden = !spot || !label;
    if (spot && label) {
      setText(this.gate, label);
      place(this.gate, spot);
    }
  }

  drawOffer(): void {
    const offer = this.asked;
    if (!offer) return;
    const { d } = this.s;
    const mine = offer.members.find((member) => member.objectId === this.s.me);
    const leads = offer.leader === this.s.me;
    const wasHidden = this.offer.hidden;
    const row = (member: (typeof offer.members)[number]): HTMLLIElement =>
      el(
        "li",
        member.reason ? "is-out" : member.ready ? "is-ready" : member.ready === false ? "is-no" : "",
        {},
        el("i", "lx-emblem", { attrs: { "aria-hidden": "true", style: `--class:${(member.classId - 1) % 8}` } }),
        el("span", "", { attrs: { dir: "auto" } }, member.name),
        el(
          "small",
          "",
          {},
          member.reason
            ? cryptLabel("reason", member.reason)
            : member.ready
              ? cryptText("ui.isReady")
              : member.ready === false
                ? cryptText("ui.isNotReady")
                : cryptText("ui.waiting"),
        ),
      );
    const answer = (yes: boolean) => () => {
      d.send({ op: "ready", id: offer.id, yes });
      if (mine) mine.ready = yes;
      this.drawOffer();
    };
    const buttons =
      mine && !mine.reason && mine.ready === null
        ? [button(cryptText("ui.ready"), "is-main", answer(true)), button(cryptText("ui.notReady"), "", answer(false))]
        : leads
          ? [button(cryptText("ui.cancel"), "", () => d.send({ op: "cancel", id: offer.id }))]
          : [];
    this.offer.replaceChildren(
      el("h2", "lx-plate", {}, cryptText("ui.title")),
      el("p", "", {}, cryptText("ui.question"), " ", this.offerTime),
      el("ul", "", {}, ...offer.members.map(row)),
      el("div", "lx-row", {}, ...buttons),
    );
    this.offer.hidden = false;
    if (wasHidden && buttons.length && !document.activeElement?.matches("input, textarea")) buttons[0]!.focus();
  }

  askLeave(): void {
    const stay = button(cryptText("ui.stay"), "is-main", () => {
      this.leave.hidden = true;
    });
    this.leave.replaceChildren(
      el("h2", "lx-plate", {}, cryptText("ui.leave")),
      el("p", "", {}, cryptText("ui.leaveAsk")),
      el(
        "div",
        "lx-row",
        {},
        stay,
        button(cryptText("ui.leaveYes"), "", () => {
          this.leave.hidden = true;
          this.s.d.send({ op: "leave" });
        }),
      ),
    );
    this.leave.onkeydown = (event) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        this.leave.hidden = true;
      }
    };
    this.leave.hidden = false;
    stay.focus();
  }

  cancel(): boolean {
    return hideFirst(this.leave, this.card);
  }

  get asks(): boolean {
    return this.asked !== null;
  }

  showCard(title: string, ms: number, ...body: (Node | null | false | undefined | "")[]): void {
    const close = closeButton("lw-close is-corner", cryptText("ui.close"), () => {
      this.card.hidden = true;
    });
    this.card.classList.remove("is-result");
    this.card.replaceChildren(el("h2", "lx-plate", {}, title), close, ...body.filter((node): node is Node => !!node));
    this.card.hidden = false;
    this.cardAt = performance.now();
    this.cardUntil = this.cardAt + ms;
  }

  picture(id: number): HTMLElement {
    const icon = this.s.d.o.itemIcon(id);
    const picture = el("i", "dg-item", { attrs: { "aria-hidden": "true" } });
    if (icon) {
      picture.style.backgroundImage = `url("${icon.url}")`;
      picture.style.backgroundPosition = `-${icon.x}px -${icon.y}px`;
      picture.style.width = picture.style.height = `${icon.size}px`;
    }
    return picture;
  }

  item(item: ItemCount): HTMLLIElement {
    return el("li", "", {}, this.picture(item.id), el("span", "", {}, this.itemText(item)));
  }

  drawChest(chest: Chest): void {
    const line = (text: string, className = ""): HTMLParagraphElement => el("p", className, {}, text);
    const title = cryptText("ui.chestOf", { boss: cryptLabel("boss", chest.boss) });
    const queue = (draw: () => void): void => {
      this.cards.add({ text: title, at: chest.opened ? { ...chest.place, up: 104 } : chest.place }, performance.now(), draw);
    };
    if (chest.nextUtc) {
      this.s.d.hello!.chests[chest.boss] = chest.nextUtc;
      this.refresh();
    }
    const refused = chest.already
      ? cryptText(this.s.d.hello!.againAfterRun ? "ui.alreadyRun" : "ui.already")
      : chest.reason === "noPart"
        ? cryptText("ui.chestNoPart")
        : "";
    if (refused) {
      this.s.d.o.say(`${title}: ${refused}`);
      queue(() => {
        this.showCard(title, CARD_MS, line(refused));
      });
      return;
    }
    const loot = [
      ...chest.items.map((item) => this.item(item)),
      ...(chest.gold > 0
        ? [el("li", "", {}, el("i", "lw-coin"), el("span", "", {}, cryptText("ui.gold", { n: chest.gold })))]
        : []),
      ...(chest.light ? [el("li", "is-seals", {}, effectIcon("flame"), el("span", "", {}, cryptText("ui.offerLight")))] : []),
      ...(chest.seals > 0
        ? [el("li", "is-seals", {}, effectIcon("soul"), el("span", "", {}, cryptText("ui.sealsGot", { n: chest.seals })))]
        : []),
    ];
    queue(() => {
      this.showCard(
        title,
        CARD_MS,
        chest.first && line(cryptText("ui.firstTime"), "dg-gold"),
        loot.length ? el("ul", "dg-loot", {}, ...loot) : line(cryptText("ui.empty")),
        chest.full && line(cryptText("ui.bagFull"), "dg-warn"),
      );
    });
  }

  shone({ who, honours: got, share }: Shine): HTMLLIElement {
    const lines = got.length
      ? got.map((honour) =>
          el(
            "b",
            "",
            {},
            effectIcon(honour.icon),
            el("span", "", {}, cryptText(`ui.${honour.key}` as CryptKey)),
            honour.value !== null && el("em", "", { attrs: { dir: "ltr" } }, number(honour.value)),
          ),
        )
      : share
        ? [el("small", "", {}, cryptText(share.of === "damage" ? "ui.shareDamage" : "ui.shareHealed", { n: share.percent }))]
        : [];
    return el(
      "li",
      who.objectId === this.s.me ? "is-me" : "",
      {},
      classEmblem(who.classId),
      el("strong", "", { attrs: { dir: "auto" } }, who.name),
      el("div", "", {}, ...lines),
    );
  }

  drawResult(result: RunResult): void {
    const shines = honours(result.party);
    this.showCard(
      cryptText("ui.done"),
      shines.length ? 1 / 0 : CARD_MS * 3,
      el("p", "dg-time", {}, cryptText("ui.yourTime"), el("b", "", { attrs: { dir: "ltr" } }, formatRunTime(result.ms))),
      result.serverFirst && el("p", "dg-gold", {}, cryptText("ui.serverFirst")),
      result.counts && result.record
        ? el("p", "dg-gold", {}, cryptText("ui.newRecord"))
        : result.best > 0 && el("p", "", {}, cryptText("ui.best", { time: formatRunTime(result.best) })),
      !result.counts &&
        result.why === "level" &&
        el("p", "dg-note", {}, cryptText("ui.noRecordLevel", { n: this.s.d.hello?.recordMaxLevel ?? 0 })),
      !result.counts && result.why === "help" && el("p", "dg-note", {}, cryptText("ui.noRecordHelp")),
      el(
        "p",
        "",
        {},
        [
          result.counts && result.rank > 0 && cryptText("ui.rank", { n: result.rank }),
          cryptText(`ui.${result.size}`),
          cryptText("ui.deaths", { n: result.deaths }),
        ]
          .filter(Boolean)
          .join(" · "),
      ),
      shines.length > 0 && el("ul", "dg-shine", {}, ...shines.map((shine) => this.shone(shine))),
      el(
        "div",
        "lx-row",
        {},
        button(cryptText("ui.toRecords"), "", () => {
          this.size = result.size;
          this.open("records");
        }),
        button(cryptText("ui.leave"), "", () => {
          this.card.hidden = true;
          this.s.d.send({ op: "leave" });
        }),
      ),
    );
    this.card.classList.toggle("is-result", shines.length > 0);
  }

  openEntrance(): void {
    this.near = [];
    this.nearAt = 0;
    this.askedOnce.clear();
    this.open("enter");
  }

  open(tab: Tab): void {
    this.tab = tab;
    this.s.d.window.hidden = false;
    if (tab === "records" || tab === "trader") this.s.d.send({ op: tab });
    this.refresh();
    this.s.d.window.querySelector<HTMLElement>("[role=tab][aria-selected=true]")?.focus({ preventScroll: true });
  }

  refresh(): void {
    const { window } = this.s.d;
    if (window.hidden) return;
    const focused =
      document.activeElement instanceof HTMLElement && window.contains(document.activeElement)
        ? document.activeElement.dataset.f
        : void 0;
    const close = closeButton("lw-close is-corner", cryptText("ui.close"), () => this.s.d.close());
    const tabs = el(
      "div",
      "lw-tabs dg-tabs",
      { attrs: { role: "tablist" } },
      ...TABS.map(([tab, label]) =>
        el(
          "button",
          "",
          {
            type: "button",
            onclick: () => this.open(tab),
            attrs: { role: "tab", "aria-selected": String(tab === this.tab), "data-f": tab },
          },
          cryptText(label as CryptKey),
        ),
      ),
    );
    tabs.onkeydown = (event) => {
      const step = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
      if (!step) return;
      event.preventDefault();
      event.stopPropagation();
      const by = getComputedStyle(tabs).direction === "rtl" ? -step : step;
      const index = TABS.findIndex(([tab]) => tab === this.tab);
      this.open(TABS[(index + by + TABS.length) % TABS.length]![0]);
    };
    const body = el("div", `lw-body crypt-body is-${this.tab}`, { attrs: { role: "tabpanel" } });
    const foot = el("div", "lw-foot");
    ({
      enter: () => this.pageEnter(body, foot),
      signs: () => this.pageSigns(body),
      records: () => this.pageRecords(body),
      trader: () => this.pageTrader(body, foot),
    })[this.tab]();
    window.replaceChildren(el("h2", "lx-plate", {}, cryptText("ui.title")), close, tabs, body, foot);
    if (focused) window.querySelector<HTMLElement>(`[data-f="${focused}"]`)?.focus({ preventScroll: true });
  }

  pageEnter(body: HTMLElement, foot: HTMLElement): void {
    const { d } = this.s;
    const hello = d.hello!;
    const level = d.o.game.sim()?.self?.blocks.level ?? 1;
    const party = d.o.party();
    const low = level < hello.minLevel;
    body.append(
      el("p", "", {}, cryptText("ui.about", { n: hello.maxPlayers })),
      el("p", "dg-gold", {}, cryptText("ui.advice", { from: hello.adviceMin, to: hello.adviceMax })),
    );
    body.append(
      el("h3", "", {}, cryptText("ui.chests")),
      el(
        "ul",
        "dg-chests",
        {},
        ...hello.bosses
          .filter((boss) => boss !== "hero")
          .map((boss) => {
            const done = (hello.chests[boss] ?? 0) > Date.now();
            return el(
              "li",
              done ? "is-done" : "",
              {},
              el("span", "", {}, cryptLabel("boss", boss)),
              el("small", "", {}, cryptText(done ? "ui.chestDone" : "ui.chestOpen")),
            );
          }),
      ),
    );
    if (Object.values(hello.chests).some((at) => at > Date.now()))
      body.append(el("p", "dg-note", {}, cryptText(hello.againAfterRun ? "ui.chestNextRun" : "ui.chestNext")));
    if (party?.members.length)
      body.append(
        el("h3", "", {}, cryptText("ui.yourParty")),
        el(
          "ul",
          "dg-party",
          {},
          ...party.members.map((member) =>
            el(
              "li",
              "",
              {},
              el("span", "", { attrs: { dir: "auto" } }, member.name),
              el("small", "", {}, member.level ? cryptText("ui.level", { n: member.level }) : ""),
            ),
          ),
        ),
      );
    const few = !this.invite.open && 1 + (party?.members.length ?? 0) < 5;
    const canAsk = few && !low && (!party || party.leads);
    if (this.room && d.clock.local(this.room.endsAt) > performance.now())
      body.append(el("p", "dg-few", { attrs: { role: "status" } }, this.room.text));
    if (few) body.append(el("p", "dg-few", {}, cryptText("ui.few")));
    const near = canAsk ? this.near.filter((player) => !party?.members.some((member) => member.name === player.name)) : [];
    if (near.length)
      body.append(
        el("h3", "", {}, cryptText("ui.near")),
        el(
          "ul",
          "dg-party dg-near",
          {},
          ...near.map((player) => {
            const ask = button(d.o.invite.word(), "sx-small", () => {
              if (d.o.invite.ask(player.name)) {
                this.askedOnce.add(player.name);
                this.refresh();
              }
            });
            ask.disabled = this.askedOnce.has(player.name);
            ask.dataset.f = `near ${player.objectId}`;
            return el(
              "li",
              "",
              {},
              classEmblem(player.classId),
              el("span", "", { attrs: { dir: "auto" } }, player.name),
              el("small", "", {}, cryptText("ui.level", { n: player.level })),
              ask,
            );
          }),
        ),
      );
    const problem = low
      ? `${cryptLabel("refused", "level")} (${cryptText("ui.level", { n: hello.minLevel })})`
      : party && !party.leads && !this.invite.open
        ? cryptText("ui.notLeader")
        : "";
    if (problem) foot.append(el("p", "lx-error", {}, problem));
    if (this.invite.open && this.invite.inside)
      foot.append(el("p", "dg-note", {}, cryptText("ui.insideNow", { n: this.invite.inside })));
    const act = button(
      this.invite.open ? cryptText("ui.rejoin") : party?.members.length ? cryptText("ui.ask") : cryptText("ui.enterNow"),
      "is-main",
      () => {
        d.close();
        d.send({ op: this.invite.open ? "enter" : "ask" });
      },
    );
    act.disabled = !!problem;
    act.dataset.f = "act";
    if (canAsk) {
      const seek = button(cryptText("ui.look"), "", () => {
        d.close();
        d.o.seek(
          `${party ? cryptText("ui.lookingMore", { n: 1 + party.members.length }) : cryptText("ui.looking")} ${CRYPT_TAG}`,
        );
      });
      seek.dataset.f = "seek";
      foot.append(seek);
    }
    foot.append(act);
  }

  pageSigns(body: HTMLElement): void {
    body.append(
      el(
        "ul",
        "dg-signs",
        {},
        ...SIGN_ROWS.map(([, name, about], i) =>
          el(
            "li",
            "",
            {},
            el("i", "dg-sign", { attrs: { "aria-hidden": "true", style: `--i:${i}` } }),
            el("span", "", {}, el("b", "", {}, cryptText(name as CryptKey)), cryptText(about as CryptKey)),
          ),
        ),
      ),
    );
  }

  pageRecords(body: HTMLElement): void {
    const pick = (label: string, pressed: boolean, key: string, choose: () => void): HTMLButtonElement =>
      el(
        "button",
        "sx-tab dg-pick",
        {
          type: "button",
          onclick: () => {
            choose();
            this.refresh();
          },
          attrs: { "aria-pressed": String(pressed), "data-f": key },
        },
        label,
      );
    const rows = this.rows?.[this.span][this.size] ?? [];
    const maxLevel = this.s.d.hello!.recordMaxLevel;
    if (maxLevel) body.append(el("p", "dg-note", {}, cryptText("ui.recordsLevel", { n: maxLevel })));
    body.append(
      el(
        "div",
        "dg-picks",
        {},
        pick(cryptText("ui.week"), this.span === "week", "week", () => {
          this.span = "week";
        }),
        pick(cryptText("ui.allTime"), this.span === "all", "all", () => {
          this.span = "all";
        }),
        el("span", "dg-gap"),
        ...SIZES.map((size) =>
          pick(cryptText(`ui.${size}` as CryptKey), this.size === size, size, () => {
            this.size = size;
          }),
        ),
      ),
      rows.length
        ? el(
            "ol",
            "dg-rows",
            {},
            ...rows.map((row, i) =>
              el(
                "li",
                "",
                {},
                el("b", "", {}, number(i + 1)),
                el("span", "", { attrs: { dir: "auto" } }, row.names.join(", ")),
                el("time", "", { attrs: { dir: "ltr" } }, formatRunTime(row.ms)),
              ),
            ),
          )
        : el("p", "lw-empty", {}, cryptText("ui.noRecords")),
    );
  }

  pageTrader(body: HTMLElement, foot: HTMLElement): void {
    const { d } = this.s;
    const look = this.s.look(this.s.me);
    const hello = d.hello!;
    body.append(el("p", "", {}, cryptText("ui.sealsAbout")));
    const kinds = { materials: "ui.offerMaterials", weapon: "ui.offerWeapon", light: "ui.offerLight" };
    for (const offer of this.offers ?? []) {
      const able = this.seals >= offer.cost && !offer.had;
      const choice = (item?: ItemCount): HTMLButtonElement =>
        el(
          "button",
          "lw-choice dg-offer-row",
          {
            type: "button",
            disabled: !able,
            onclick: () => d.send({ op: "trade", offer: offer.id, ...(item && { item: item.id }) }),
          },
          item && this.picture(item.id),
          el(
            "span",
            "",
            {},
            item ? this.itemText(item) : cryptText(kinds[offer.kind] as CryptKey),
            el(
              "em",
              "",
              {},
              item
                ? ""
                : offer.kind === "light"
                  ? cryptText("ui.lightAbout")
                  : offer.items.map((each) => this.itemText(each)).join(", "),
            ),
          ),
          el("small", able ? "is-able" : "", {}, offer.had ? cryptText("ui.had") : cryptText("ui.seals", { n: offer.cost })),
        );
      if (offer.choose && offer.items.length > 1)
        body.append(
          el("h3", "", {}, cryptText(kinds[offer.kind] as CryptKey), " · ", cryptText("ui.choose")),
          ...offer.items.map((item) => choice(item)),
        );
      else body.append(choice());
    }
    const check = (label: string, checked: boolean, change: (on: boolean) => void): HTMLLabelElement => {
      const input: HTMLInputElement = el("input", "", { type: "checkbox", checked, onchange: () => change(input.checked) });
      return el("label", "dg-check", {}, input, label);
    };
    const shown = { light: look?.light ?? hello.showLight, title: look ? !!look.title : hello.showTitle };
    if (hello.light || this.offers?.some((offer) => offer.kind === "light" && offer.had))
      body.append(check(cryptText("ui.showLight"), shown.light, (on) => d.send({ op: "look", ...shown, light: on })));
    if (hello.titles.length)
      body.append(
        check(`${cryptText("ui.showTitle")}: ${cryptText("ui.cryptbreaker")}`, shown.title, (on) =>
          d.send({ op: "look", ...shown, title: on }),
        ),
      );
    foot.append(el("p", "dg-gold", {}, cryptText("ui.seals", { n: this.seals })));
  }
}
