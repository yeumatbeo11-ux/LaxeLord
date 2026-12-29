import { el } from "../../../ui/dom.js";
import { unitList } from "../../../i18n/i18n.js";
import { classNames } from "../../../ui/classes.js";
import { gaugeNeeds } from "./battle-gauge.js";
import { setIcon } from "./item-cell.js";
import { formatDuration, isFood, type ItemTables } from "./item-tables.js";
import { doesNothing, extraUsable, isEquipment, isMaterial, isTwoHanded, isUsable, unmetNeeds, wornInfo } from "./item-rules.js";
import { madeSetEffects, madeSetOf, pieceForClass, setClass, wornSetPieces } from "./made-sets.js";
import { learnedLevel, nextSkillLevel, shownSkillLevel } from "./skill-rules.js";
import { goldText, itemText, itemTextList, statNames } from "./texts.js";
import type { CharStats, Effect, Item, ItemInfo, ItemView, SkillInfo, SkillLevel } from "./types.js";

export const attackIcon = (): HTMLSpanElement => el("span", "it-icon lx-attack-icon");

export const BONUS_EFFECTS = new Set([13120, 13130, 13140, 10060]);
export const POOR_MAKE = -20;
export const EXCELLENT_MAKE = 20;

export function makeBonus(
  item: Item,
  info: ItemInfo,
  tables: ItemTables,
): { effects: Effect[]; make: number; bonus: { name: string; percent: number; counts: boolean } | null } {
  const option = item.options
    .map((id) => (id === 0 ? undefined : tables.options.get(id)))
    .find((o) => o !== undefined);
  const make = item.quality === 1 ? POOR_MAKE : item.quality === 2 ? EXCELLENT_MAKE : 0;
  const total = make + (option?.value ?? 0);
  const counts = info.effects.some((effect) => BONUS_EFFECTS.has(effect.id));
  const scaled = (effect: Effect, percent: number): Effect => ({
    ...effect,
    p1: scaleBy(effect.p1, percent),
    p2: scaleBy(effect.p2, percent),
  });
  return {
    effects:
      total === 0
        ? info.effects
        : info.effects.map((effect) =>
            BONUS_EFFECTS.has(effect.id) ? scaled(effect, total) : make === EXCELLENT_MAKE ? scaled(effect, EXCELLENT_MAKE) : effect,
          ),
    make: make === POOR_MAKE && !counts ? 0 : make,
    bonus: option ? { name: option.name, percent: option.value, counts } : null,
  };
}

export const scaleBy = (value: number, percent: number): number => Math.trunc((percent * 0.01 + 1) * value) + 0;

export const KIND_NAMES = itemTextList(
  "equipment",
  "sword",
  "axe",
  "blunt",
  "claw",
  "scythe",
  "spear",
  "bow",
  "staff",
  "shield",
  "armour",
  "gloves",
  "boots",
  "headgear",
  "sash",
  "ring",
  "necklace",
  "relicStone",
);

export const itemKindLabel = ({ id, kind }: { id: number; kind: number }): string => {
  const name = KIND_NAMES[kind] ?? itemText("equipment");
  return isTwoHanded(id) ? itemText("twoHands", { kind: name }) : name;
};

export const line = (text: string, className = ""): HTMLParagraphElement => el("p", className, {}, text);

export const lines = (text: string, className = ""): HTMLParagraphElement[] =>
  text ? text.split("\n").map((part) => line(part, className)) : [];

export function cardHeader(icon: HTMLElement, name: string, sub: string, grade: number): HTMLElement {
  const title = el("strong", "", {}, name);
  title.dataset.grade = String(grade);
  return el("header", "", {}, icon, el("div", "", {}, title, el("span", "", {}, sub)));
}

export function stillIcon(view: ItemView, icon: number, name: string): HTMLSpanElement {
  const node = el("span", "it-icon");
  setIcon(node, view.tables.icon(icon), name);
  return el("span", "it-cell it-still", {}, node);
}

export function craftedSetLines(view: ItemView, info: ItemInfo, made: boolean): HTMLElement[] {
  const { tables, stats } = view;
  const set = madeSetOf(tables, info);
  if (!set) return [];
  if (!made) return [line(itemText("setWhenMade"), "is-quiet")];
  const worn = wornSetPieces(set, view.equip, view.weaponSet, stats, tables);
  const have = worn.filter(Boolean).length;
  const classId = setClass(info, stats);
  const name = itemText("madeSet", { from: set.from, to: set.to });
  const pieces = set.rows
    .map((row, index) => {
      const piece = worn[index] ?? pieceForClass(row, index, classId, tables);
      const level = piece?.needs.level ?? set.from;
      return {
        level,
        el: line(
          itemText("pieceFrom", { name: piece?.name ?? itemText("anyWeapon"), level }),
          worn[index] ? "is-piece" : "is-piece is-off",
        ),
      };
    })
    .sort((a, b) => a.level - b.level);
  return [
    line(itemText("setWorn", { name, have, all: pieces.length }), "is-set"),
    el("div", "is-pieces", { attrs: { "data-set": `${name}: ` } }, ...pieces.map((piece) => piece.el)),
    ...madeSetEffects(set, tables.made!.mp.includes(classId)).map(({ n, effect }) =>
      line(itemText("pieces", { n, effect: tables.effectText(effect) }), have >= n ? "is-effect" : "is-quiet"),
    ),
  ];
}

export function itemCard(
  view: ItemView,
  item: Item,
  info: ItemInfo | undefined,
  price?: { label: string; amount: number; short?: boolean },
): HTMLElement[] {
  if (!info) return [cardHeader(stillIcon(view, -1, "?"), view.nameOf(item), itemText("unknown"), 0)];
  const { tables, stats } = view;
  const unmet = stats ? unmetNeeds(info, stats) : [];
  const equipment = isEquipment(info);
  const { classMask, level, stats: statNeeds } = info.needs;
  const need = (text: string, missing: boolean): HTMLParagraphElement => line(text, missing ? "is-missing" : "is-need");
  const classes = classNames.slice(0, 9).filter((name, index) => name !== "" && !!(classMask & (1 << (index - 1))));
  const kindLabel = equipment
    ? itemKindLabel(info)
    : info.type === 2 || extraUsable.has(info.id)
      ? isUsable(info)
        ? itemText("canBeUsed")
        : isMaterial(info)
          ? itemText("material")
          : ""
      : itemText("questItem");
  const { effects, make, bonus } = makeBonus(item, info, tables);
  const extras = [
    ...(make ? [itemText(make < 0 ? "poorMake" : "excellentMake")] : []),
    ...(bonus
      ? [
          bonus.counts
            ? itemText("enhancedIn", { percent: bonus.percent })
            : itemText("enhancedOption", { name: bonus.name, percent: bonus.percent }),
        ]
      : []),
  ];
  const set = info.setId ? tables.sets.get(info.setId) : undefined;
  const worn = set
    ? ((pieces: number[], equip: (Item | null)[], weaponSet: number, who: CharStats | null, data: ItemTables) =>
        pieces.filter((id) => equip.some((piece, slot) => piece?.id === id && wornInfo(piece, slot, weaponSet, who, data))))(
        set.pieces,
        view.equip,
        view.weaponSet,
        stats,
        tables,
      )
    : [];
  const wornCount = worn.length;
  const sharedPause = view.sharedPauseMs(info);
  return [
    cardHeader(stillIcon(view, view.iconOf(info), info.name), view.nameOf(item), kindLabel, info.grade),
    ...effects
      .map((effect) => tables.effectText(effect))
      .filter((text) => text && text !== info.name)
      .map((text) => line(text, "is-effect")),
    ...extras.map((text) => line(text, "is-extra")),
    ...lines(info.desc),
    ...(doesNothing(info) ? [line(itemText("doesNothing"), "is-quiet")] : []),
    ...(set
      ? [
          line(itemText("setWorn", { name: set.name, have: wornCount, all: set.pieces.length }), "is-set"),
          el(
            "div",
            "is-pieces",
            { attrs: { "data-set": `${set.name}: ` } },
            ...set.pieces.map((id) => line(tables.item(id)?.name ?? "", worn.includes(id) ? "is-piece" : "is-piece is-off")),
          ),
          ...set.effects
            .map((effect, index) => ({ text: tables.effectText(effect), index }))
            .filter((entry) => entry.text)
            .map(({ text, index }) =>
              line(itemText("pieces", { n: index + 1, effect: text }), wornCount > index ? "is-effect" : "is-quiet"),
            ),
        ]
      : []),
    ...craftedSetLines(view, info, item.text !== ""),
    ...(classMask !== 0 && classes.length < 8 ? [need(unitList(classes), unmet.includes("class"))] : []),
    ...(level > 1 ? [need(itemText("level", { level }), unmet.includes("level"))] : []),
    ...statNeeds.flatMap((value, index) =>
      value > 0 ? [need(itemText("statNeed", { stat: statNames[index], n: String(value) }), unmet.includes(index))] : [],
    ),
    ...(equipment && info.durability > 0
      ? [
          line(
            itemText("durability", { now: item.durability, most: info.durability }),
            item.durability === 0 ? "is-missing" : "is-quiet",
          ),
        ]
      : []),
    ...(info.cooldownMs > sharedPause ? [line(itemText("readyAgain", { time: formatDuration(info.cooldownMs) }), "is-quiet")] : []),
    ...(sharedPause > 0 ? [line(itemText("sharedPause", { time: formatDuration(sharedPause) }), "is-quiet")] : []),
    ...(tables.eatMs > 0 && isFood(info.id) ? [line(itemText("eatSitting", { time: formatDuration(tables.eatMs) }), "is-quiet")] : []),
    line(itemText("weight", { n: info.weight * item.count }), "is-quiet"),
    ...(item.text ? [line(itemText("madeBy", { name: item.text }), "is-quiet")] : []),
    ...(price
      ? [line(itemText("priceLine", { label: price.label, price: goldText(price.amount) }), price.short ? "is-missing" : "is-price")]
      : []),
  ];
}

export const attackCard = (): HTMLElement[] => [
  cardHeader(el("span", "it-cell it-still", {}, attackIcon()), itemText("defaultAttack"), itemText("active"), 0),
  ...lines(itemText("defaultAttackDoes")),
];

export function skillCard(view: ItemView, skill: SkillInfo): HTMLElement[] {
  const { stats, tables } = view;
  const have = shownSkillLevel(view.skills, skill);
  const current = skill.levels.find((level) => level.level === have);
  const { next, problems } = stats ? nextSkillLevel(skill, view.skills, stats) : { next: null, problems: [] };
  const effectLines = (effects: Effect[]): HTMLParagraphElement[] =>
    effects
      .map((effect) => tables.effectText(effect))
      .filter(Boolean)
      .map((text) => line(text, "is-effect"));
  const costLines = (level: SkillLevel): HTMLParagraphElement[] => {
    const parts = [
      level.mp > 0 && itemText("mp", { n: level.mp }),
      level.hp > 0 && itemText("hp", { n: level.hp }),
      level.cooldownMs > 0 && itemText("readyAfter", { time: formatDuration(level.cooldownMs) }),
    ].filter((part): part is string => part !== false);
    return parts.length ? [line(unitList(parts), "is-quiet")] : [];
  };
  const need = (text: string, missing: boolean): HTMLParagraphElement => line(text, missing ? "is-missing" : "is-need");
  return [
    cardHeader(
      stillIcon(view, skill.icon, skill.name),
      skill.name,
      skill.gauge
        ? itemText("battleGauge")
        : have > 0
          ? itemText(skill.passive ? "passiveLevel" : "activeLevel", { have, all: skill.levels.length })
          : itemText(skill.passive ? "passiveNot" : "activeNot"),
      0,
    ),
    ...lines(skill.desc),
    ...(skill.gauge ? gaugeNeeds().map((entry) => need(entry.text, entry.missing)) : []),
    ...(current && !skill.gauge ? [...effectLines(current.effects), ...costLines(current)] : []),
    ...(next
      ? [
          el("h3", "", {}, have > 0 ? itemText("level", { level: next.level }) : itemText("toLearn")),
          ...effectLines(next.effects),
          ...costLines(next),
          ...(problems.includes("class")
            ? [
                need(
                  stats && stats.classId <= 8 && next.jobMask & (1 << (stats.classId + 7))
                    ? itemText("afterPromotion")
                    : itemText("anotherClass"),
                  true,
                ),
              ]
            : []),
          need(itemText("level", { level: next.charLevel }), problems.includes("level")),
          ...next.before.map((code) =>
            need(
              itemText("skillLevel", { skill: tables.skill(code)?.name ?? itemText("anotherSkill"), level: (code % 10) + 1 }),
              learnedLevel(view.skills, Math.floor(code / 10)) < (code % 10) + 1,
            ),
          ),
          need(itemText("skillPointsNeeded", { n: next.points }), problems.includes("points")),
        ]
      : []),
  ];
}
