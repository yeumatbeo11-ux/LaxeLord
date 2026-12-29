import type { Frame } from "@laxelore/protocol/framing.js";
import { button, el } from "../ui/dom.js";
import { namespace } from "../i18n/i18n.js";
import { createItemWindow } from "../panels/items/window.js";
import { setIcon } from "../panels/social/card/item-cell.js";

const RESET_TEXTS = {
  chooseStats: "Reset attributes",
  chooseSkills: "Reset skills",
  reset: "Reset",
  cancel: "Cancel",
  asking: "One moment...",
  statsBack:
    "You get back {n, plural, one {# attribute point} other {# attribute points}} to spend anew. What your class gives stays.",
  skillsBack: "You get back {n, plural, one {# skill point} other {# skill points}} to spend anew.",
  stay: "You keep:",
  skillLevel: "{skill}, level {level}",
  bar: "Skills that you no longer know leave the quick bar, and their effects on you end.",
  toBag: "These go to your bag, because you will lack the attributes for them:",
  price: "Price",
  free: "Free",
  gold: "{n} gold",
  rule: "Free up to level {level}. From level {next} it costs {n} gold times your level.",
  noGoldBack: "Gold that you have spent is not given back.",
  final: "This cannot be undone.",
  doneStats: "You have {n, plural, one {# attribute point} other {# attribute points}} back.",
  doneSkills: "You have {n, plural, one {# skill point} other {# skill points}} back.",
  more: "Every fifth level now gives 2 skill points. You get {n, plural, one {# skill point} other {# skill points}} for the levels you already have.",
  bonus: "You get {n, plural, one {# skill point} other {# skill points}} for this level.",
  hint: "A Skill Master can give you your points back.",
  no_nothing: "You have no points to get back.",
  no_gold: "You do not have enough gold.",
  no_changed: "Something has changed. Read it again first.",
  no_room: "Your bag needs {n, plural, one {# empty place} other {# empty places}} and has {free}. Nothing has been changed.",
  no_wait: "You can do this for free again in {n, plural, one {# minute} other {# minutes}}.",
  no_far: "Go to the Skill Master of your class.",
  no_dead: "You cannot do this while you are dead.",
  no_fight: "You cannot do this in a fight. Wait a few seconds.",
  no_busy: "Finish what you are doing first.",
  no_off: "This is not possible now.",
};

const RESET_FRAME = 48230;
const JSON_AT = 12;

const isCount = (v: unknown): v is number => typeof v == "number" && Number.isSafeInteger(v) && v >= 0;
const counts = (v: unknown): number[] => (Array.isArray(v) ? v.filter(isCount) : []);
const count = (v: unknown): number => (isCount(v) ? v : 0);

export type ResetKind = "stats" | "skills";

export interface ResetRules {
  freeUpTo: number;
  perLevel: number;
}

export interface PointRule {
  every: number;
  extra: number;
}

export interface ResetPlan {
  kind: ResetKind;
  price: number;
  points: number;
  why: string | null;
  off: number[];
  need: number;
  free: number;
  wait: number;
  stay: number[];
}

type ResetNews =
  | { t: "rules"; rules: ResetRules }
  | { t: "points"; rule: PointRule; given: number }
  | { t: "no"; kind: ResetKind; why: string }
  | { t: "done"; kind: ResetKind; points: number }
  | { t: "info"; plan: ResetPlan };

function decodeReset({ id, body }: Frame): ResetNews | null {
  if (id !== 48230 || body.byteLength <= JSON_AT) return null;
  let o: unknown;
  try {
    o = JSON.parse(new TextDecoder().decode(body.subarray(JSON_AT)));
  } catch {
    return null;
  }
  if (typeof o != "object" || !o) return null;
  const n = o as Record<string, unknown>;
  const { t, kind, price, points, freeUpTo, perLevel } = n;
  const why = typeof n.why == "string" ? n.why : null;
  return t === "rules"
    ? isCount(freeUpTo) && isCount(perLevel)
      ? { t, rules: { freeUpTo, perLevel } }
      : null
    : t === "points"
      ? isCount(n.every) && isCount(n.extra)
        ? { t, rule: { every: n.every, extra: n.extra }, given: count(n.given) }
        : null
      : kind !== "stats" && kind !== "skills"
        ? null
        : t === "no"
          ? { t, kind, why: why ?? "off" }
          : isCount(points)
            ? t === "done"
              ? { t, kind, points }
              : t !== "info" || !isCount(price)
                ? null
                : {
                    t,
                    plan: {
                      kind,
                      price,
                      points,
                      why,
                      off: counts(n.off),
                      need: count(n.need),
                      free: count(n.free),
                      wait: count(n.wait),
                      stay: counts(n.stay),
                    },
                  }
            : null;
}

const encodeReset = (message: unknown): Frame => {
  const json = new TextEncoder().encode(JSON.stringify(message));
  const body = new Uint8Array(JSON_AT + json.length);
  new DataView(body.buffer).setUint32(0, body.byteLength + 4, true);
  body.set(json, JSON_AT);
  return { id: RESET_FRAME, body };
};

const helloMessage = (): Frame => encodeReset({ op: "hello" });
const infoMessage = (kind: ResetKind): Frame => encodeReset({ op: "info", kind });
const resetMessage = ({ kind, price, points }: ResetPlan): Frame => encodeReset({ op: "reset", kind, price, points });

export const NO_EXTRA_POINTS: PointRule = { every: 0, extra: 0 };

export const pointsAtLevel = ({ every, extra }: PointRule, level: number): number =>
  level - 1 + (every > 0 ? Math.floor(level / every) * extra : 0);

const pointsOfLevel = (rule: PointRule, level: number): number => pointsAtLevel(rule, level) - pointsAtLevel(rule, level - 1);

const resetText = namespace("reset", RESET_TEXTS);

export const RESET_WINDOW = "reset";

const refusal = (why: string, plan?: ResetPlan): string =>
  why === "room"
    ? resetText("no_room", { n: plan?.need ?? 0, free: plan?.free ?? 0 })
    : why === "wait"
      ? resetText("no_wait", { n: Math.max(1, Math.ceil((plan?.wait ?? 0) / 60)) })
      : Object.hasOwn(RESET_TEXTS, `no_${why}`)
        ? resetText(`no_${why}` as keyof typeof RESET_TEXTS)
        : resetText("no_off");

interface ResetItem {
  id: number;
}

export interface ResetStore {
  equip: (ResetItem | null | undefined)[];
  tables: {
    skill(id: number): { name: string } | undefined;
    icon(icon: unknown): unknown;
  };
  info(item: ResetItem): unknown;
  iconOf(info: unknown): unknown;
  nameOf(item: ResetItem): string;
}

export interface ResetItemsUi {
  windows: Record<string, HTMLElement | undefined>;
  extend(ext: {
    windows: { name: string; title: string; key: string; keyLabel: string; make(windows: unknown): { el: HTMLElement; draw(): void } }[];
  }): void;
  open(name: string): void;
  close(name: string): void;
  isOpen(name: string): boolean;
}

export interface ResetSetup {
  items: { ui: ResetItemsUi; store: ResetStore };
  send(frame: Frame): void;
  say(text: string): void;
  toast(text: string): void;
}

export class ResetWindow {
  setup: ResetSetup;
  #title: HTMLElement;
  #text = el("div", "rp-text", { id: "rp-text" });
  #error = el("p", "lx-error", { attrs: { role: "alert" } });
  #reset = button(resetText("reset"), "is-main", () => this.#confirm());
  #cancel = button(resetText("cancel"), "", () => this.#close());
  #hint = el("p", "rp-hint", { hidden: true }, resetText("hint"));
  #window: HTMLElement;
  #rules: ResetRules | null = null;
  #kind: ResetKind = "stats";
  #plan: ResetPlan | null = null;
  #greeted = false;
  rule: PointRule = NO_EXTRA_POINTS;

  constructor(setup: ResetSetup) {
    this.setup = setup;
    const { ui } = setup.items;
    let made!: { el: HTMLElement; title: HTMLHeadingElement };
    ui.extend({
      windows: [
        {
          name: RESET_WINDOW,
          title: resetText("reset"),
          key: "",
          keyLabel: "",
          make: (windows) => (
            (made = createItemWindow(
              RESET_WINDOW,
              resetText("chooseStats"),
              windows as never,
              this.#text,
              this.#error,
              el("div", "lx-row", {}, this.#reset, this.#cancel),
            )),
            { el: made.el, draw: () => undefined }
          ),
        },
      ],
    });
    [this.#window, this.#title] = [made.el, made.title];
    this.#window.setAttribute("aria-describedby", "rp-text");
    this.#window.addEventListener("keydown", (e) => {
      if (e.key === "Tab") e.stopPropagation();
    });
    ui.windows.character?.querySelector(".it-columns > div")?.append(this.#hint);
  }

  entered(): void {
    if (this.#greeted) return;
    this.#greeted = true;
    this.setup.send(helloMessage());
  }

  end(): void {
    [this.#rules, this.#plan, this.#greeted, this.rule] = [null, null, false, NO_EXTRA_POINTS];
    this.#hint.hidden = true;
    this.#close();
  }

  level(level: number): void {
    const n = pointsOfLevel(this.rule, level);
    if (n > 1) this.setup.say(resetText("bonus", { n }));
  }

  choices(): { kind: ResetKind; label: string }[] {
    return this.#rules
      ? [
          { kind: "stats", label: resetText("chooseStats") },
          { kind: "skills", label: resetText("chooseSkills") },
        ]
      : [];
  }

  open(kind: ResetKind): void {
    [this.#kind, this.#plan] = [kind, null];
    const title = resetText(kind === "stats" ? "chooseStats" : "chooseSkills");
    this.#title.textContent = this.#title.title = title;
    this.#window.setAttribute("aria-label", title);
    this.#text.replaceChildren(el("p", "", {}, resetText("asking")));
    this.#error.textContent = "";
    this.#reset.disabled = true;
    this.setup.items.ui.open(RESET_WINDOW);
    this.#cancel.focus({ preventScroll: true });
    this.setup.send(infoMessage(kind));
  }

  receive(frame: Frame): void {
    const news = decodeReset(frame);
    if (!news) return;
    if (news.t === "rules") {
      this.#rules = news.rules;
      this.#hint.hidden = false;
      return;
    }
    if (news.t === "points") {
      this.rule = news.rule;
      if (news.given > 0) this.setup.say(resetText("more", { n: news.given }));
      return;
    }
    const open = this.setup.items.ui.isOpen(RESET_WINDOW);
    if (news.t === "done") {
      const text = resetText(news.kind === "stats" ? "doneStats" : "doneSkills", { n: news.points });
      this.setup.say(text);
      this.setup.toast(text);
      if (news.kind === this.#kind) this.#close();
    } else if (open && (news.t === "no" ? news.kind : news.plan.kind) === this.#kind) {
      if (news.t === "no") {
        this.#plan = null;
        this.#reset.disabled = true;
        this.#text.replaceChildren();
        this.#error.textContent = refusal(news.why);
      } else this.#show(news.plan);
    }
  }

  #show(plan: ResetPlan): void {
    this.#plan = plan;
    const { store } = this.setup.items;
    const rules = this.#rules;
    const toBag = plan.off.flatMap((slot) => store.equip[slot] ?? []);
    const stay = plan.stay.flatMap((id) => {
      const skill = store.tables.skill(id);
      return skill ? [resetText("skillLevel", { skill: skill.name, level: (id % 10) + 1 })] : [];
    });
    this.#text.replaceChildren(
      el("p", "rp-back", {}, resetText(plan.kind === "stats" ? "statsBack" : "skillsBack", { n: plan.points })),
      ...(stay.length
        ? [el("p", "", {}, resetText("stay")), el("ul", "rp-list", {}, ...stay.map((s) => el("li", "", {}, s)))]
        : []),
      ...(plan.kind === "skills" && plan.points > 0 ? [el("p", "", {}, resetText("bar"))] : []),
      ...(toBag.length
        ? [
            el("p", "", {}, resetText("toBag")),
            el(
              "ul",
              "rp-list",
              {},
              ...toBag.map((it) => {
                const icon = el("span", "it-icon", { attrs: { "aria-hidden": "true" } });
                const info = store.info(it);
                setIcon(icon, (info ? store.tables.icon(store.iconOf(info)) : null) as never);
                return el("li", "", {}, icon, store.nameOf(it));
              }),
            ),
          ]
        : []),
      el(
        "p",
        "it-points",
        {},
        el("span", "", {}, resetText("price")),
        el("b", "", {}, plan.price ? resetText("gold", { n: plan.price }) : resetText("free")),
      ),
      ...(rules && rules.perLevel > 0
        ? [
            el(
              "p",
              "rp-small",
              {},
              resetText("rule", { level: rules.freeUpTo, next: rules.freeUpTo + 1, n: rules.perLevel }),
            ),
          ]
        : []),
      el("p", "rp-small", {}, resetText("noGoldBack")),
      el("p", "rp-final", {}, resetText("final")),
    );
    this.#text.scrollTop = 0;
    this.#reset.disabled = plan.why !== null && plan.why !== "changed";
    this.#error.textContent = plan.why === null ? "" : refusal(plan.why, plan);
  }

  #confirm(): void {
    if (!this.#plan) return;
    this.#reset.disabled = true;
    this.#cancel.focus({ preventScroll: true });
    this.setup.send(resetMessage(this.#plan));
  }

  #close(): void {
    this.setup.items.ui.close(RESET_WINDOW);
  }
}
