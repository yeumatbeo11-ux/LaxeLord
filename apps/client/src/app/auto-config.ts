/** What the Z auto mode does, per character. Skills are kept by their base id, so level-ups and quick bar moves change nothing. */
export type Distance = "near" | "normal" | "far";
export type LootWhat = "gold" | "quest" | "all";

export interface AutoConfig {
  /** Skills against enemies, first one first. */
  actives: number[];
  /** Skills for the player, with the seconds after which each is cast again. */
  buffs: Record<string, number>;
  loot: { on: boolean; what: LootWhat; within: Distance };
  /** Percent of HP and MP below which a potion is drunk; 0 is never. */
  potions: { hp: number; mp: number };
  range: Distance;
}

/** World units; 25 are a metre. */
export const LOOT_WITHIN: Record<Distance, number> = { near: 150, normal: 300, far: 500 };
/** "far" is as far as the next-target key looks. */
export const ATTACK_WITHIN: Record<Distance, number> = { near: 250, normal: 500, far: 750 };
export const LOOT_WHAT: LootWhat[] = ["gold", "quest", "all"];
export const POTION_MAX = 95;
const BUFF_SECONDS = { least: 5, most: 3600, usual: 60 };

const STORAGE_KEY = "laxelore.auto";
/** Written before there were settings: character -> marked slots of the quick bars. Only read. */
const MARKS_KEY = "laxelore.autoskill";

/** Saves without it are from when looting was off unless switched on. */
const VERSION = 2;

const defaults = (): AutoConfig => ({
  actives: [],
  buffs: {},
  loot: { on: true, what: "all", within: "normal" },
  potions: { hp: 0, mp: 0 },
  range: "far",
});

export const buffSeconds = (n: unknown): number =>
  typeof n === "number" && n > 0 ? Math.min(BUFF_SECONDS.most, Math.max(BUFF_SECONDS.least, Math.round(n))) : BUFF_SECONDS.usual;

const object = (v: unknown): Record<string, unknown> => (typeof v === "object" && v && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const isId = (v: unknown): v is number => Number.isInteger(v) && (v as number) > 0;
const percent = (v: unknown): number => (typeof v === "number" && v > 0 ? Math.min(POTION_MAX, Math.round(v)) : 0);
const oneOf = <T extends string>(v: unknown, all: readonly T[], or: T): T => all.find((each) => each === v) ?? or;

export function parseAutoConfig(saved: unknown): AutoConfig {
  const { actives, buffs, loot, potions, range, version } = object(saved);
  const { on, what, within } = object(loot);
  const { hp, mp } = object(potions);
  const distances = Object.keys(LOOT_WITHIN) as Distance[];
  const usual = defaults();
  // An old save does not tell "switched off" from "never touched": with the rest as it came, it counts as never touched.
  const untouched = version === undefined && what === usual.loot.what && within === usual.loot.within;
  return {
    actives: Array.isArray(actives) ? [...new Set(actives.filter(isId))] : [],
    buffs: Object.fromEntries(Object.entries(object(buffs)).flatMap(([id, n]) => (isId(Number(id)) ? [[id, buffSeconds(n)]] : []))),
    loot: { on: on !== false || untouched, what: oneOf(what, LOOT_WHAT, usual.loot.what), within: oneOf(within, distances, usual.loot.within) },
    potions: { hp: percent(hp), mp: percent(mp) },
    range: oneOf(range, distances, usual.range),
  };
}

const storage = (): Storage | null => {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
};

function read(key: string): Record<string, unknown> {
  try {
    return object(JSON.parse(storage()?.getItem(key) ?? "null"));
  } catch {
    return {};
  }
}

const loaded = new Map<number, AutoConfig>();

/** `marked` tells which skills lie on the slots this character marked before there were settings, or null while the bar is not known yet. */
export function autoConfig(charId: number, marked: (slots: number[]) => number[] | null): AutoConfig {
  const known = loaded.get(charId);
  if (known) return known;
  const saved = read(STORAGE_KEY)[charId];
  const slots = read(MARKS_KEY)[charId];
  const actives = saved === undefined ? marked(Array.isArray(slots) ? slots.filter((slot) => Number.isInteger(slot)).sort((a, b) => a - b) : []) : [];
  if (!actives) return defaults();
  const config = saved === undefined ? { ...defaults(), actives: [...new Set(actives)] } : parseAutoConfig(saved);
  loaded.set(charId, config);
  if (actives.length) saveAutoConfig(charId);
  return config;
}

export function saveAutoConfig(charId: number): void {
  const config = loaded.get(charId);
  if (!config) return;
  try {
    storage()?.setItem(STORAGE_KEY, JSON.stringify({ ...read(STORAGE_KEY), [charId]: { ...config, version: VERSION } }));
  } catch {
  }
}

export type SkillUse = "actives" | "buffs";

/** Skills for the fallen need a chosen player, so auto never casts them. */
export const skillUse = (target: string): SkillUse | null =>
  target === "enemy" || target === "area" ? "actives" : target === "dead" ? null : "buffs";

/** Takes a skill in, or out again when it is in; `seconds` is for a buff that comes in. */
export function toggleSkill(config: AutoConfig, use: SkillUse, baseId: number, seconds?: number): void {
  if (use === "buffs") {
    if (baseId in config.buffs) delete config.buffs[baseId];
    else config.buffs[baseId] = buffSeconds(seconds);
  } else if (config.actives.includes(baseId)) config.actives = config.actives.filter((id) => id !== baseId);
  else config.actives.push(baseId);
}

/** Changes places with the skill before (-1) or after (1). */
export function moveSkill({ actives }: AutoConfig, baseId: number, by: -1 | 1): void {
  const at = actives.indexOf(baseId);
  const other = actives[at + by];
  if (at < 0 || other === undefined) return;
  actives[at + by] = baseId;
  actives[at] = other;
}

interface XY {
  x: number;
  y: number;
}

export interface Loot {
  money: boolean;
  quest: boolean;
  /** Auto-run fetches it for the quest: taken whatever the settings say, and from farther away. */
  needed?: boolean;
  /** The player may pick it up. */
  mine: boolean;
  position: XY;
}

/** The loot auto goes for, the nearest to the player first; nothing beyond the radius around `from`. */
export function wantedLoot<T extends Loot>(ground: T[], { on, what, within }: AutoConfig["loot"], from: XY, me: XY): T[] {
  const far = (at: XY, { position: p }: T): number => Math.hypot(p.x - at.x, p.y - at.y);
  return ground
    .filter((g) => g.mine && (g.needed || (on && (g.money || what === "all" || (what === "quest" && g.quest)))) && far(from, g) <= LOOT_WITHIN[g.needed ? "far" : within])
    .sort((a, b) => far(me, a) - far(me, b));
}
