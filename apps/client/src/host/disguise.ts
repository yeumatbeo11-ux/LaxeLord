import type { Frame } from "@laxelore/protocol/framing.js";
import { el, setText } from "../ui/dom.js";
import { namespace } from "../i18n/i18n.js";

const DISGUISE_TEXTS = {
  title: "Transform",
  remembered: "Remembered monsters",
  emptySlot: "Empty",
  close: "Close",
  cancel: "Cancel",
  remember: "Remember",
  rememberHint: "Uses one Memory Orb. You have {n}.",
  nowRemembered: "You remember {name}. Open Skills and choose Transform to take its shape.",
  nowForgotten: "{name} is forgotten.",
  level: "Lv. {n}",
  skills: "Skills",
  noSkills: "While transformed you cannot use your own skills. Dying ends it.",
  empty: "You do not remember any monster yet. With a Memory Orb in your bag, choose a monster and press Remember.",
  emptyCharm: "To take its shape you need a Transformation Charm.",
  charms: "Transformation Charms: {n}",
  orbs: "Memory Orbs: {n}",
  transform: "Transform",
  delete: "Delete",
  back: "Change back",
  askTransform: "Turn into {name}? This uses one Transformation Charm.",
  askDelete: "Delete {name} from memory? You do not get the Memory Orb back.",
  e1800: "This monster is above your level.",
  e1801: "You need a Memory Orb.",
  e1802: "You need a Transformation Charm.",
  e1803: "You cannot remember more monsters. Delete one first.",
  e1804: "You already remember this monster.",
  e1808: "You do not remember this monster.",
  e1809: "Choose a monster first.",
  e1811: "You are not transformed.",
  e1812: "This monster cannot be remembered.",
  eOther: "That does not work now.",
};

type DisguiseKey = keyof typeof DISGUISE_TEXTS;

const MEMORY_FRAME = 304400;
const CHANGE_FRAME = 304401;

type DisguiseNews =
  | { t: "list"; error: number; op: "forget" | "remember"; monster: number; list: number[] }
  | { t: "changed"; error: number }
  | { t: "rules"; above: number; list: number[] };

function decodeDisguise({ id, body }: Frame): DisguiseNews | null {
  const view = new DataView(body.buffer, body.byteOffset, body.byteLength);
  const u32 = (at: number) => view.getUint32(at - 4, true);
  if (id === 304400 && body.byteLength >= 108)
    return {
      t: "list",
      error: u32(16),
      op: u32(20) === 1 ? "forget" : "remember",
      monster: u32(28),
      list: Array.from({ length: 20 }, (_, i) => u32(32 + 4 * i)).filter(Boolean),
    };
  if (id === 304401 && body.byteLength >= 16) return { t: "changed", error: u32(16) };
  if (id !== 310003 || body.byteLength <= 12) return null;
  try {
    return JSON.parse(new TextDecoder().decode(body.subarray(12))) as DisguiseNews;
  } catch {
    return null;
  }
}

function frameOf(id: number, size: number, charId: number, write: (view: DataView) => void): Frame {
  const body = new Uint8Array(size - 4);
  const view = new DataView(body.buffer);
  view.setUint32(0, size, true);
  view.setUint32(4, charId, true);
  write(view);
  return { id, body };
}

const memoryMessage = (charId: number, op: "remember" | "forget", monster: number): Frame =>
  frameOf(MEMORY_FRAME, 112, charId, (v) => {
    v.setUint32(16, +(op === "forget"), true);
    v.setUint32(24, monster, true);
  });

const changeMessage = (charId: number, monster: number): Frame =>
  frameOf(CHANGE_FRAME, 45, charId, (v) => {
    v.setUint8(16, +!!monster);
    v.setUint32(21, monster, true);
  });

const PORTRAITS: Record<number, number> = {
  10010: 0, 10011: 1, 10012: 0, 10013: 1, 10014: 0, 10020: 2, 10021: 3, 10022: 2, 10023: 3, 10030: 4, 10031: 5, 10032: 4,
  10033: 5, 10040: 6, 10041: 7, 10042: 6, 10043: 7, 10050: 8, 10051: 9, 10052: 8, 10053: 9, 10060: 10, 10061: 10,
  10062: 10, 10063: 10, 10070: 11, 10071: 12, 10072: 13, 10073: 14, 10074: 11, 10075: 12, 10076: 13, 10077: 14,
  10080: 15, 10081: 16, 10082: 15, 10083: 16, 10090: 17, 10091: 18, 10092: 17, 10093: 18, 10110: 19, 10111: 20,
  10112: 19, 10113: 20, 10120: 21, 10121: 22, 10122: 21, 10123: 22, 10130: 23, 10131: 24, 10132: 23, 10133: 24,
  10140: 25, 10141: 26, 10142: 25, 10143: 26, 10150: 27, 10151: 27, 10152: 27, 10153: 27, 10154: 28, 10155: 28,
  10156: 28, 10157: 28, 10160: 27, 10161: 27, 10162: 27, 10163: 27, 10164: 28, 10165: 28, 10166: 28, 10167: 28,
  10170: 29, 10171: 30, 10172: 29, 10173: 30, 10190: 31, 10191: 31, 10192: 31, 10193: 31, 10194: 31, 10195: 31,
  10200: 32, 10201: 32, 10210: 33, 10211: 33, 10212: 33, 10213: 33, 10214: 33, 10215: 33, 10230: 34, 10231: 34,
  10240: 35, 10241: 35, 10242: 35, 10243: 35, 10244: 35, 10245: 35, 10250: 36, 10251: 36, 10252: 36, 10253: 36,
  10254: 36, 10255: 36, 10260: 37, 10261: 37, 10262: 37, 10263: 37, 10264: 37, 10265: 37, 10266: 37, 10267: 37,
  10270: 38, 10271: 38, 10280: 39, 10281: 39, 10290: 40, 10291: 41, 10292: 40, 10293: 41, 10300: 42, 10301: 42,
  10302: 42, 10303: 42, 10304: 42, 10305: 42, 10306: 42, 10307: 42, 10320: 43, 10321: 43, 10330: 44, 10331: 44,
  10380: 28, 10381: 28, 10382: 28, 10383: 28, 10384: 28, 10385: 28,
};

const disguiseText = namespace("disguise", DISGUISE_TEXTS);

const MEMORY_ORB = 5161002;
const CHARM = 5123004;
const MAX_TEMPLATE = 20000;
const FORM_SKILLS: Record<number, number> = { 10010: 200, 10020: 400 };
const PORTRAIT_COLUMNS = 8;
const CHECK_MS = 250;

export interface DisguiseMonster {
  name: string;
  level: number;
  modelId: number;
}

interface MonsterView {
  canvas: HTMLCanvasElement;
  show(monster: DisguiseMonster | null): void;
  frame(now: number): void;
}

export interface DisguiseOwner {
  page: { offer(on: boolean): void; close(): void; readonly around: boolean; readonly open: boolean };
  small(): boolean;
  toast(text: string, until?: () => boolean): void;
  monster(templateId: number): DisguiseMonster | undefined;
  entity(id: number): { kind: string; dead?: boolean; templateId: number; level: number } | undefined;
  self(): { id: number; view: { dead?: boolean; level: number; form?: number } } | undefined | null;
  count(itemId: number): number;
  skill(id: number): { name: string } | undefined;
  send(frame: Frame): void;
  before(): void;
  calm?: () => boolean;
}

type Asking = "transform" | "forget";

export class Disguise {
  o: DisguiseOwner;
  el: HTMLElement;
  #rememberButton = el("button", "sx-choice", { type: "button", onclick: () => this.#remember() }, disguiseText("remember"));
  remember = el("div", "sx-card dg-menu", { hidden: true }, this.#rememberButton);
  title = disguiseText("title");
  #rules: { above: number } | null = null;
  #list: number[] = [];
  #chosen = 0;
  #target: number | null = null;
  #asking: Asking | null = null;
  #view: MonsterView | "loading" | null = null;
  #worn = 0;
  #nextCheck = 0;
  #stage = el("div", "dg-stage");
  #slots = Array.from({ length: 20 }, (_, i) =>
    el("button", "dg-slot", { type: "button", onclick: () => this.#choose(this.#list[i] ?? 0) }),
  );
  #info = el("div", "dg-info", { attrs: { "aria-live": "polite" } });
  #foot = el("div", "dg-foot");

  constructor(o: DisguiseOwner) {
    this.o = o;
    const slots = el("div", "dg-slots", { attrs: { role: "group", "aria-label": disguiseText("remembered") } }, ...this.#slots);
    slots.addEventListener("keydown", (e) => this.#arrow(e));
    this.el = el(
      "div",
      "dg-page",
      { attrs: { role: "tabpanel", "aria-label": this.title } },
      el("div", "dg-body", {}, this.#stage, slots, this.#info),
      this.#foot,
    );
  }

  get on(): boolean {
    return this.#rules !== null;
  }

  begin(): void {
    [this.#rules, this.#list, this.#chosen, this.#target, this.#worn] = [null, [], 0, null, 0];
    this.remember.hidden = true;
    this.#asking = null;
    this.o.page.offer(false);
  }

  receive(frame: Frame): void {
    const news = decodeDisguise(frame);
    if (!news) return;
    if (news.t === "changed") {
      if (news.error === 0) {
        if (this.o.small()) this.o.page.close();
      } else this.#failed(news.error);
    } else if (news.t === "list" && news.error !== 0) this.#failed(news.error);
    else {
      if (news.t === "rules") {
        this.#rules = { above: news.above };
        this.o.page.offer(true);
      }
      this.#list = news.list;
      if (news.t === "list") {
        const name = this.o.monster(news.monster)?.name ?? "";
        if (news.op === "remember" && !this.o.page.around)
          this.o.toast(disguiseText("nowRemembered", { name }), () => this.o.page.around);
        else this.o.toast(disguiseText(news.op === "remember" ? "nowRemembered" : "nowForgotten", { name }));
        if (news.op === "remember") this.#chosen = news.monster;
      }
      if (!this.#list.includes(this.#chosen)) this.#chosen = this.#list[0] ?? 0;
      this.#asking = null;
      this.#draw();
    }
  }

  #failed(error: number): void {
    const key = `e${error}`;
    this.#asking = null;
    this.o.toast(disguiseText(Object.hasOwn(DISGUISE_TEXTS, key) ? (key as DisguiseKey) : "eOther"));
    this.#draw();
  }

  targetChanged(id: number | null): void {
    this.#target = id;
    this.#checkTarget();
  }

  #checkTarget(): void {
    const target = this.#target === null ? undefined : this.o.entity(this.#target);
    const self = this.o.self()?.view;
    const can =
      this.#rules !== null &&
      self !== undefined &&
      !self.dead &&
      target?.kind === "monster" &&
      !target.dead &&
      target.templateId < MAX_TEMPLATE &&
      !this.#list.includes(target.templateId) &&
      target.level <= self.level + this.#rules.above &&
      this.o.count(5161002) > 0;
    this.remember.hidden = !can;
    if (can) this.#rememberButton.title = disguiseText("rememberHint", { n: this.o.count(MEMORY_ORB) });
  }

  #remember(): void {
    const self = this.o.self();
    const target = this.#target === null ? undefined : this.o.entity(this.#target);
    if (self && target?.kind === "monster") this.o.send(memoryMessage(self.id, "remember", target.templateId));
  }

  #open = false;

  #setOpen(open: boolean): void {
    this.#open = open;
    this.#asking = null;
    if (open) {
      this.#chosen ||= this.#list[0] ?? 0;
      this.#draw();
      void this.#loadView();
    }
  }

  back(): boolean {
    if (!this.#asking || !this.#open) return false;
    this.#asking = null;
    this.#draw();
    return true;
  }

  frame(now: number): void {
    if (this.o.page.open !== this.#open) this.#setOpen(!this.#open);
    if (now >= this.#nextCheck) {
      this.#nextCheck = now + CHECK_MS;
      this.#checkTarget();
      const form = this.o.self()?.view.form ?? 0;
      if (form === this.#worn) {
        if (this.#open && !this.#asking) this.#drawFoot();
      } else {
        this.#worn = form;
        this.#asking = null;
        this.#draw();
      }
    }
    if (this.#open && this.#view && this.#view !== "loading") this.#view.frame(now);
  }

  async #loadView(): Promise<void> {
    if (this.#view) return;
    this.#view = "loading";
    try {
      const { createMonsterView } = await import("../characters/monster-view.js");
      this.#view = createMonsterView(
        this.o.calm ?? (() => matchMedia("(prefers-reduced-motion: reduce)").matches),
      ) as unknown as MonsterView;
      this.#stage.prepend(this.#view.canvas);
      this.#shownModel = -1;
      this.#showModel();
    } catch (error) {
      console.warn("no monster in the window", error);
    }
  }

  #shownModel = -1;

  #showModel(): void {
    if (this.#view && this.#view !== "loading" && this.#shownModel !== this.#chosen) {
      this.#shownModel = this.#chosen;
      this.#view.show(this.o.monster(this.#chosen) ?? null);
    }
  }

  #choose(templateId: number): void {
    if (!templateId) return;
    this.#chosen = templateId;
    this.#asking = null;
    this.#draw();
  }

  #arrow(e: KeyboardEvent): void {
    const dir = getComputedStyle(this.el).direction === "rtl" ? -1 : 1;
    const step = ({ ArrowRight: dir, ArrowLeft: -dir, ArrowDown: 4, ArrowUp: -4 } as Record<string, number>)[e.key];
    const at = this.#slots.indexOf(document.activeElement as HTMLButtonElement);
    if (step === undefined || at < 0) return;
    e.preventDefault();
    e.stopPropagation();
    this.#slots[Math.min(this.#list.length - 1, Math.max(0, at + step))]?.focus();
  }

  #draw(): void {
    if (!this.#open) return;
    const chosen = this.o.monster(this.#chosen);
    this.#slots.forEach((slot, i) => {
      const id = this.#list[i];
      const monster = id === undefined ? undefined : this.o.monster(id);
      const portrait = id === undefined ? undefined : PORTRAITS[id];
      slot.disabled = id === undefined;
      slot.title = monster?.name ?? "";
      slot.setAttribute(
        "aria-label",
        monster ? `${monster.name}, ${disguiseText("level", { n: monster.level })}` : disguiseText("emptySlot"),
      );
      slot.setAttribute("aria-pressed", String(id !== undefined && id === this.#chosen));
      slot.classList.toggle("is-worn", id !== undefined && id === this.#worn);
      slot.classList.toggle("has-picture", portrait !== undefined);
      slot.style.backgroundPosition =
        portrait === undefined
          ? ""
          : `${((portrait % PORTRAIT_COLUMNS) * 100) / 7}% ${(Math.floor(portrait / PORTRAIT_COLUMNS) * 100) / 5}%`;
      setText(slot, portrait === undefined ? ([...(monster?.name ?? "")][0] ?? "") : "");
    });
    const skillId = FORM_SKILLS[this.#chosen];
    const skill = skillId === undefined ? undefined : this.o.skill(skillId);
    const info: (Node | false | "" | undefined)[] = chosen
      ? [
            el("h3", "", {}, chosen.name, " ", el("small", "", {}, disguiseText("level", { n: chosen.level }))),
            skill && el("p", "dg-skills", {}, `${disguiseText("skills")}: ${skill.name}`),
            el("p", "", {}, disguiseText("noSkills")),
          ]
        : [el("p", "", {}, disguiseText("empty")), el("p", "", {}, disguiseText("emptyCharm"))];
    this.#info.replaceChildren(...info.filter((n): n is Node => n instanceof Node));
    this.#showModel();
    this.#drawFoot(true);
  }

  #footKey = "";

  #drawFoot(force = false): void {
    const name = this.o.monster(this.#chosen)?.name ?? "";
    const charms = this.o.count(CHARM);
    const orbs = this.o.count(MEMORY_ORB);
    const key = [this.#asking, this.#chosen, this.#worn, charms, orbs].join();
    if (!force && key === this.#footKey) return;
    this.#footKey = key;
    const hadFocus = this.#foot.contains(document.activeElement);
    const btn = (label: DisguiseKey, onclick: () => void, className = "", disabled = false) =>
      el("button", `lx-btn ${className}`.trim(), { type: "button", onclick, disabled }, disguiseText(label));
    const sendNow = (make: (charId: number) => Frame) => () => {
      const self = this.o.self();
      this.#asking = null;
      if (self) {
        this.o.before();
        this.o.send(make(self.id));
      }
      this.#draw();
    };
    const cancel = () => {
      this.#asking = null;
      this.#draw();
    };
    const ask = (what: Asking) => () => {
      this.#asking = what;
      this.#draw();
      this.#foot.querySelector("button")?.focus();
    };
    if (this.#asking)
      this.#foot.replaceChildren(
        el(
          "p",
          "dg-ask",
          { attrs: { role: "alert" } },
          disguiseText(this.#asking === "transform" ? "askTransform" : "askDelete", { name }),
        ),
        this.#asking === "transform"
          ? btn("transform", sendNow((id) => changeMessage(id, this.#chosen)), "is-main")
          : btn("delete", sendNow((id) => memoryMessage(id, "forget", this.#chosen)), "is-main"),
        btn("cancel", cancel),
      );
    else
      this.#foot.replaceChildren(
        el(
          "p",
          "dg-have",
          {},
          el("span", "", {}, disguiseText("charms", { n: charms })),
          el("span", "", {}, disguiseText("orbs", { n: orbs })),
        ),
        ...(this.#worn ? [btn("back", sendNow((id) => changeMessage(id, 0)), "is-main")] : []),
        ...(this.#worn && this.#worn === this.#chosen
          ? []
          : [btn("transform", ask("transform"), this.#worn ? "" : "is-main", !this.#chosen || charms === 0)]),
        btn("delete", ask("forget"), "", !this.#chosen),
      );
    if (hadFocus && !this.#foot.contains(document.activeElement))
      this.#foot.querySelector<HTMLButtonElement>("button:not(:disabled)")?.focus();
  }
}
