import { skillCharLevel } from "@laxelore/protocol/promotion.js";
import { dataText, fetchTexts } from "../../../i18n/i18n.js";
import { itemText } from "./texts.js";
import type {
  Effect,
  EffectRow,
  Icon,
  ItemInfo,
  ItemOption,
  ItemSet,
  ItemsJson,
  MadeSets,
  NpcInfo,
  SkillInfo,
  SkillsJson,
} from "./types.js";

export const CRYSTAL_STONE = 5316007;

export const parseEffect = ([id, p0 = 0, p1 = 0, p2 = 0, durationMs = 0]: EffectRow): Effect => ({
  id,
  p0,
  p1,
  p2,
  durationMs,
});

export const ICON_SIZE = 64;
export const ICONS_PER_ROW = 16;
export const COSTUME_EFFECT = 13000;

export const isFood = (itemId: number): boolean => Math.floor(itemId / 1000) === 5133;

export class ItemTables {
  items = new Map<number, ItemInfo>();
  skills = new Map<number, SkillInfo>();
  npcs = new Map<number, NpcInfo>();
  shops = new Map<number, unknown>();
  sets = new Map<number, ItemSet>();
  made: MadeSets | null = null;
  options = new Map<number, ItemOption>();
  eatMs = 0;
  #effects: Record<number, string>;
  #layout: SkillsJson["layout"];
  #sheets: [string, number, number][];
  #base: string;
  #ownSheets = new Set<string>();

  constructor(itemsJson: ItemsJson, skillsJson: SkillsJson, base = "/data/items/") {
    this.#effects = itemsJson.effects;
    this.#layout = skillsJson.layout;
    this.#sheets = itemsJson.sheets;
    this.#base = base;
    const eatMs = (): number => this.eatMs;
    for (const [
      id,
      name,
      desc,
      iconMan,
      iconWoman,
      grade,
      type,
      kind,
      maxStack,
      durability,
      price,
      cooldownMs,
      attackMs,
      weight,
      needs,
      effects,
      setId,
      castMs,
      ,
      ,
      dropModel = 0,
    ] of itemsJson.items) {
      const [classMask = 0, level = 0, s0 = 0, s1 = 0, s2 = 0, s3 = 0, s4 = 0] = needs;
      this.items.set(id, {
        id,
        name: dataText(`item.${id}.name`, name),
        get desc() {
          return id === CRYSTAL_STONE ? itemText("forBetterKinds") : dataText(`item.${id}.desc`, desc);
        },
        iconMan,
        iconWoman: iconWoman || iconMan,
        grade,
        type,
        kind,
        maxStack: Math.min(255, Math.max(1, maxStack)),
        durability,
        price,
        get cooldownMs() {
          return isFood(id) && eatMs() > 0 ? 0 : cooldownMs;
        },
        attackMs,
        weight,
        needs: { classMask, level, stats: [s0, s1, s2, s3, s4] },
        effects: effects.map(parseEffect),
        setId,
        castMs,
        dropModel: dropModel as number,
      });
    }
    for (const [id, name, value] of itemsJson.options) this.options.set(id, { name: dataText(`option.${name}`, name), value });
    for (const [id, name, pieces, effects] of itemsJson.sets) {
      this.sets.set(id, { name: dataText(`set.${id}`, name), pieces, effects: effects.map(parseEffect) });
    }
    for (const [id, shop] of Object.entries(itemsJson.shops)) this.shops.set(Number(id), shop);
    for (const [templateId, name, title, storage, shopId, tendency] of itemsJson.npcs) {
      this.npcs.set(templateId, {
        templateId,
        name: dataText(`npc.${templateId}.name`, name),
        title: dataText(`npc.${templateId}.title`, title),
        storage: storage === 400,
        shopId,
        tendency,
      });
    }
    for (const [baseId, name, desc, icon, kind, levels] of skillsJson.skills) {
      this.skills.set(baseId, {
        baseId,
        name: dataText(`skill.${baseId}.name`, name),
        desc: dataText(`skill.${baseId}.desc`, desc),
        icon,
        passive: kind === 1,
        gauge: kind === 4,
        levels: levels.map(([step, cooldownMs, hp, mp, points, charLevel, before, jobMask, effects]) => ({
          code: baseId * 10 + step,
          level: step + 1,
          cooldownMs,
          hp,
          mp,
          points,
          charLevel: skillCharLevel(baseId, charLevel),
          before,
          jobMask,
          effects: effects.map(parseEffect),
        })),
      });
    }
  }

  item(id: number): ItemInfo | undefined {
    return this.items.get(id);
  }

  skill(code: number): SkillInfo | undefined {
    return this.skills.get(Math.floor(code / 10));
  }

  skillLevel(code: number) {
    return this.skill(code)?.levels.find((level) => level.code === code);
  }

  skillLayout(classId: number, page: number): number[][] | undefined {
    return this.#layout[classId]?.[page];
  }

  addSheet(url: string, width: number, height: number): number {
    const index = this.#sheets.findIndex(([sheet]) => sheet === url);
    this.#ownSheets.add(url);
    return (index >= 0 ? index : this.#sheets.push([url, width, height]) - 1) * 1000;
  }

  icon(icon: number): Icon | null {
    const [sheet, width, height] = this.#sheets[Math.floor(icon / 1000)] ?? [];
    if (icon < 0 || !sheet || !width || !height) return null;
    const cell = icon % 1000;
    return {
      url: this.#ownSheets.has(sheet) ? sheet : this.#base + sheet,
      x: (cell % ICONS_PER_ROW) * ICON_SIZE,
      y: Math.floor(cell / ICONS_PER_ROW) * ICON_SIZE,
      size: ICON_SIZE,
      sheetWidth: width,
      sheetHeight: height,
    };
  }

  effectText({ id, p0, p1, p2, durationMs }: Effect, withTime = true): string {
    if (id === COSTUME_EFFECT) return this.item(p2)?.name ?? "";
    const raw = this.#effects[id] ?? "";
    const text = dataText(`effect.${id}`, raw)
      .replaceAll("{1c}", `${p1}${p0 === 1 ? "" : "%"}`)
      .replaceAll("{1}", String(p1))
      .replaceAll("{2}", String(p2))
      .replaceAll("{d}", String(durationMs / 1000))
      .replace("+-", "-");
    return withTime && durationMs >= 1000 && text !== "" && !/\bsec\b/.test(raw)
      ? itemText("effectFor", { effect: text, time: formatDuration(durationMs) })
      : text;
  }
}

export function formatDuration(ms: number): string {
  return ms >= 3600000 && ms % 3600000 == 0
    ? itemText("hours", { n: ms / 3600000 })
    : ms >= 60000 && ms % 60000 == 0
      ? itemText("minutes", { n: ms / 60000 })
      : itemText("seconds", { n: Math.round(ms / 100) / 10 });
}

export async function loadItemTables(base = "/data/items/"): Promise<ItemTables> {
  const load = async <T>(file: string): Promise<T> => {
    const response = await fetch(base + file);
    if (!response.ok) throw Error(`${base}${file}: ${response.status}`);
    return response.json() as Promise<T>;
  };
  const [items, skills] = await Promise.all([load<ItemsJson>("items.json"), load<SkillsJson>("skills.json"), fetchTexts("items")]);
  return new ItemTables(items, skills, base);
}
