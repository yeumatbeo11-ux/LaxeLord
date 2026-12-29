import { currentLanguage, namespace, number, signed } from "../i18n/i18n.js";
import { el } from "./dom.js";
import { unscaledRect } from "./size.js";

const text = namespace("attributes", {
  strengthIs: "Raw power: you hit harder up close, carry more and can take a little more.",
  conditionIs: "Toughness: you can take more, and you recover faster.",
  agilityIs: "Quick hands and sharp eyes: stronger shots and throws, and more critical hits.",
  intelligenceIs: "The strength of your magic, and a larger store of mana.",
  wisdomIs: "A larger store of mana, which also fills up faster.",
  nowIs: "Now {n}",
  nowWith: "Now {n}: {own} of your own, {more} from food and effects",
  main: "Your class does most of its damage with this.",
  eachPoint: "Each point gives",
  soFar: "{line}, now {total}",
  melee: "{n} melee attack",
  ranged: "{n} attack with bow and javelin",
  magic: "{n} magic attack",
  hp: "{n} maximum HP",
  mp: "{n} maximum MP",
  hpBack: "{n} HP back every {s} seconds",
  mpBack: "{n} MP back every {s} seconds",
  defence: "{n} defense, also against magic",
  crit: "{n} chance of a critical hit",
  carry: "{n} carry weight",
  ownOnly: "For carry weight only your own points count.",
  critNow: "Critical chance: {sum}.",
  critStart: "The critical chance starts at {base}.",
  critDoes: "A critical hit does {times} times the damage.",
  more: "Skills and gear can add to it.",
  healthIs: "What you can take before you fall. It comes from your class, level, condition and strength.",
  manaIs: "What your skills use. It comes from your class, level, wisdom and intelligence.",
  attackIs: "From your weakest to your strongest blow, before the defense of the enemy.",
  attackFrom: "Weapon + {stat} × {per} + level × {level}",
  defenceIs: "Takes {less} off the damage of every hit with a weapon: {part} of your defense.",
  magicDefenceIs: "Takes {less} off the damage of every hit with magic: {part} of your magic defense.",
  defenceFrom: "Armour + {stat} × {per}",
  attackSpeedIs: "The time between two attacks with your weapon. Shorter is faster.",
  walkingSpeedIs: "How fast you move. Higher is faster.",
  carryWeight: "Carry weight",
  carryIs: "What you carry now, and the most you can carry.",
  carryFrom: "{base} + {stat} × {per} + level × {level}",
});

const RULES = {
  StrToMeleeAttack: 1,
  LevelToMeleeAttack: 0.5,
  AgiToRangedAttack: 1,
  LevelToRangedAttack: 0.5,
  IntToMagicAttack: 1.2,
  LevelToMagicAttack: 1,
  DefenseReduction: 0.5,
  ConToDefense: 0.2,
  CritChanceBase: 0.05,
  CritChancePerAgility: 0.002,
  CritMultiplier: 1.5,
  RegenIntervalSeconds: 3,
  HpRegenPerCondition: 0.1,
  MpRegenPerWisdom: 0.15,
  MaxWeightBase: 300,
  MaxWeightPerStrength: 5,
  MaxWeightPerLevel: 5,
};

const CLASS_RULES: Record<number, { HpPerCon: number; HpPerStr: number; MpPerWis: number; MpPerInt: number }> = {
  1: { HpPerCon: 7, HpPerStr: 2.5, MpPerWis: 2, MpPerInt: 1.5 },
  2: { HpPerCon: 7, HpPerStr: 2.5, MpPerWis: 2, MpPerInt: 1.5 },
  3: { HpPerCon: 6, HpPerStr: 2, MpPerWis: 2.5, MpPerInt: 1.5 },
  4: { HpPerCon: 6, HpPerStr: 2, MpPerWis: 2.5, MpPerInt: 2 },
  5: { HpPerCon: 7, HpPerStr: 2.5, MpPerWis: 2.5, MpPerInt: 2 },
  6: { HpPerCon: 6, HpPerStr: 2, MpPerWis: 2.5, MpPerInt: 1.5 },
  7: { HpPerCon: 4.8, HpPerStr: 1.6, MpPerWis: 6, MpPerInt: 4.5 },
  8: { HpPerCon: 5, HpPerStr: 1.6, MpPerWis: 6, MpPerInt: 4.5 },
};

const MAIN_STAT: Record<number, number> = { 1: 0, 2: 0, 3: 0, 4: 2, 5: 0, 7: 3, 8: 3 };

const baseClass = (classId: number): number => ((Math.max(1, classId) - 1) % 8) + 1;
const round2 = (n: number): number => Math.round(n * 100) / 100;
const percent = (n: number, sign = false): string =>
  new Intl.NumberFormat(currentLanguage().locale, {
    style: "percent",
    maximumFractionDigits: 1,
    signDisplay: sign ? "exceptZero" : "auto",
  }).format(n);
const line = (content: string | Node, className = ""): HTMLParagraphElement => el("p", className, {}, content);
const header = (title: string, note: string | null | undefined | false = ""): HTMLElement =>
  el("header", "", {}, el("div", "", {}, el("strong", "", {}, title), note && el("span", "", {}, note)));

type EffectKey = "melee" | "hp" | "carry" | "defence" | "hpBack" | "ranged" | "crit" | "magic" | "mp" | "mpBack";

function effects(stat: number, classId: number): { key: EffectKey; per: number; ownOnly?: boolean }[] {
  const rules = CLASS_RULES[baseClass(classId)]!;
  return (
    [
      [
        { key: "melee", per: RULES.StrToMeleeAttack },
        { key: "hp", per: rules.HpPerStr },
        { key: "carry", per: RULES.MaxWeightPerStrength, ownOnly: true },
      ],
      [
        { key: "hp", per: rules.HpPerCon },
        { key: "defence", per: RULES.ConToDefense },
        { key: "hpBack", per: RULES.HpRegenPerCondition },
      ],
      [
        { key: "ranged", per: RULES.AgiToRangedAttack },
        { key: "crit", per: RULES.CritChancePerAgility },
      ],
      [
        { key: "magic", per: RULES.IntToMagicAttack },
        { key: "mp", per: rules.MpPerInt },
      ],
      [
        { key: "mp", per: rules.MpPerWis },
        { key: "mpBack", per: RULES.MpRegenPerWisdom },
      ],
    ] as { key: EffectKey; per: number; ownOnly?: boolean }[][]
  )[stat]!.filter((e) => e.per !== 0);
}

const ABOUT = ["strengthIs", "conditionIs", "agilityIs", "intelligenceIs", "wisdomIs"] as const;

export function attributeLines(stat: number, title: string, classId: number, value?: { own: number; more: number }): HTMLElement[] {
  const total = value ? value.own + value.more : 0;
  const rows = effects(stat, classId).map(({ key, per, ownOnly }) => {
    const each = text(key, { n: key === "crit" ? percent(per, true) : signed(per), s: RULES.RegenIntervalSeconds });
    const sum = round2(per * (ownOnly ? (value?.own ?? 0) : total));
    return line(value ? text("soFar", { line: each, total: key === "crit" ? percent(per * total) : number(sum) }) : each, "is-effect");
  });
  const crit = Math.min(1, RULES.CritChanceBase + RULES.CritChancePerAgility * total);
  return [
    header(
      title,
      value && (value.more === 0 ? text("nowIs", { n: total }) : text("nowWith", { n: total, own: value.own, more: signed(value.more) })),
    ),
    line(text(ABOUT[stat]!)),
    ...(MAIN_STAT[baseClass(classId)] === stat ? [line(text("main"), "is-main")] : []),
    el("h3", "", {}, text("eachPoint")),
    ...rows,
    ...(stat === 0 && value && value.more !== 0 ? [line(text("ownOnly"), "is-quiet")] : []),
    ...(stat === 2
      ? [
          line(
            [
              value
                ? `${text("critNow", {
                    sum: `${percent(RULES.CritChanceBase)} + ${percent(RULES.CritChancePerAgility * total)} = ${percent(crit)}`,
                  })} ${text("more")}`
                : text("critStart", { base: percent(RULES.CritChanceBase) }),
              text("critDoes", { times: RULES.CritMultiplier }),
            ].join(" "),
            "is-quiet",
          ),
        ]
      : []),
  ];
}

export type DerivedKey =
  | "health"
  | "mana"
  | "meleeAttack"
  | "rangedAttack"
  | "magicAttack"
  | "defence"
  | "magicDefence"
  | "attackSpeed"
  | "walkingSpeed"
  | "carry";

export function derivedTip(key: DerivedKey, title: string, statNames: string[], defence = 0): HTMLElement[] {
  const attack = (stat: number, per: number, level: number): HTMLElement[] => [
    line(text("attackIs")),
    line(text("attackFrom", { stat: statNames[stat], per, level }), "is-effect"),
  ];
  const guard = (about: "defenceIs" | "magicDefenceIs"): HTMLElement[] => [
    line(text(about, { less: round2(defence * RULES.DefenseReduction), part: percent(RULES.DefenseReduction) })),
    line(text("defenceFrom", { stat: statNames[1], per: RULES.ConToDefense }), "is-effect"),
  ];
  return [
    header(key === "carry" ? text("carryWeight") : title),
    ...{
      health: () => [line(text("healthIs"))],
      mana: () => [line(text("manaIs"))],
      meleeAttack: () => attack(0, RULES.StrToMeleeAttack, RULES.LevelToMeleeAttack),
      rangedAttack: () => attack(2, RULES.AgiToRangedAttack, RULES.LevelToRangedAttack),
      magicAttack: () => attack(3, RULES.IntToMagicAttack, RULES.LevelToMagicAttack),
      defence: () => guard("defenceIs"),
      magicDefence: () => guard("magicDefenceIs"),
      attackSpeed: () => [line(text("attackSpeedIs"))],
      walkingSpeed: () => [line(text("walkingSpeedIs"))],
      carry: () => [
        line(text("carryIs")),
        line(
          text("carryFrom", { base: RULES.MaxWeightBase, stat: statNames[0], per: RULES.MaxWeightPerStrength, level: RULES.MaxWeightPerLevel }),
          "is-effect",
        ),
      ],
    }[key](),
    ...(key.endsWith("Speed") ? [] : [line(text("more"), "is-quiet")]),
  ];
}

const MARGIN = 8;

export function attributeTip(
  rows: HTMLElement[],
  lines: (index: number) => Node[],
): { el: HTMLElement; draw(): void; close(): void } {
  const body = el("div", "lx-tip-text");
  const tip = el("aside", "lx-panel lx-tip", { hidden: true, id: "lx-attribute", attrs: { role: "tooltip" } }, body);
  let shown = -1;
  let pinned = false;
  const place = (): void => {
    const parent = tip.offsetParent;
    const box = parent && unscaledRect(parent);
    const row = unscaledRect(rows[shown]!);
    const panel = unscaledRect(rows[shown]!.closest(".lx-panel") ?? rows[shown]!);
    const { offsetWidth: width, offsetHeight: height } = tip;
    if (!box) return;
    const fits = (x: number): boolean => x >= MARGIN && x + width <= box.width - MARGIN;
    const left = panel.left - box.left - MARGIN - width;
    const right = panel.right - box.left + MARGIN;
    const step = unscaledRect(rows[shown]!.querySelector(".lx-step")!);
    const roomy = row.width >= 2 * width;
    const inside = step.left - row.left > row.width / 2 ? step.left - box.left - MARGIN - width : step.right - box.left + MARGIN;
    const x = fits(left) ? left : fits(right) ? right : roomy ? inside : null;
    const y = x === null ? row.top - box.top - MARGIN - height : row.top - box.top - MARGIN;
    tip.style.left = `${x ?? Math.max(MARGIN, (box.width - width) / 2)}px`;
    tip.style.top = `${((parent as HTMLElement | null)?.scrollTop ?? 0) + Math.max(MARGIN, Math.min(y, box.height - height - MARGIN))}px`;
  };
  const draw = (): void => {
    tip.hidden = shown < 0;
    rows.forEach((row, i) => {
      const about = row.querySelector(".lx-about")!;
      if (i === shown) about.setAttribute("aria-describedby", tip.id);
      else about.removeAttribute("aria-describedby");
    });
    if (shown < 0) return;
    body.replaceChildren(...lines(shown));
    place();
  };
  const show = (index: number): void => {
    if (index === shown) return;
    shown = index;
    draw();
  };
  rows.forEach((row, i) => {
    row.addEventListener("pointerenter", (e) => {
      if (e.pointerType !== "mouse") return;
      pinned = false;
      show(i);
    });
    row.addEventListener("pointerleave", (e) => {
      if (e.pointerType === "mouse" && !pinned) show(-1);
    });
    row.addEventListener("focusin", (e) => {
      if ((e.target as Element).matches(":focus-visible")) show(i);
    });
    row.addEventListener("focusout", () => {
      if (!pinned) show(-1);
    });
    row.querySelector(".lx-about")!.addEventListener("click", (e) => {
      if ((e as PointerEvent).pointerType === "mouse") return;
      const closing = pinned && shown === i;
      pinned = !closing;
      show(closing ? -1 : i);
    });
  });
  const outside = (e: Event): void => {
    if (pinned && !rows.some((row) => row.contains(e.target as Node))) {
      pinned = false;
      show(-1);
    }
  };
  let host: HTMLElement | null = null;
  return {
    el: tip,
    draw() {
      const parent = tip.parentElement;
      if (parent !== host) {
        host?.removeEventListener("click", outside);
        host = parent;
        host?.addEventListener("click", outside);
      }
      draw();
    },
    close() {
      pinned = false;
      show(-1);
    },
  };
}
