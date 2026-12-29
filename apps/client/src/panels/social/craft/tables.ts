import { dataText, fetchTexts } from "../../../i18n/i18n.js";
import type { Icon } from "../card/types.js";
import type {
  CraftJson,
  CraftOdds,
  CraftSkillInfo,
  EnhanceStone,
  GatherNode,
  Material,
  OwnCraft,
  Recipe,
} from "./types.js";

export const CRAFT_INFO_MESSAGE = 310011;

export function parseCraftInfo(reader: {
  frame: { body: Uint8Array };
}): { luck: Record<number, number> } | { own: OwnCraft } | null {
  try {
    const {
      t,
      of,
      fees,
      pieces,
      materials,
      closed,
      luck,
      stone,
    } = JSON.parse(new TextDecoder().decode(reader.frame.body.subarray(12)));
    return t === "luck" && of
      ? { luck: of }
      : t === "own" && fees && pieces && materials && closed && Number.isFinite(luck)
        ? { own: { fees, pieces, materials, closed, luck, stone: stone ?? null } }
        : null;
  } catch {
    return null;
  }
}

export const withOwnCosts = <T extends { id: number; fee: number; learnItems: Material[] }>(
  entry: T,
  { fees, pieces }: OwnCraft,
): T => ({
  ...entry,
  fee: fees[entry.id] ?? entry.fee,
  learnItems: entry.learnItems.map((item) => ({ ...item, count: pieces[item.count] ?? item.count })),
});

export function layOwn(
  { recipes, skills }: { recipes: Recipe[]; skills: CraftSkillInfo[] },
  own: OwnCraft,
): { recipes: Recipe[]; skills: CraftSkillInfo[] } {
  return {
    recipes: recipes
      .filter((recipe) => !own.closed.includes(recipe.id))
      .map((recipe) => ({
        ...withOwnCosts(recipe, own),
        materials: recipe.materials.map((material) => ({
          ...material,
          count: own.materials[recipe.id]?.[material.itemId] ?? material.count,
        })),
      })),
    skills: skills.map((skill) => withOwnCosts(skill, own)),
  };
}

export function raiseFirstOdds(grades: number[], luck: number, times: number): number[] {
  const [first = 0, ...rest] = grades;
  return first > 0 ? [Math.min(1 - rest.reduce((sum, n) => sum + n, 0), first + luck * times), ...rest] : grades;
}

export const CraftSkill = { apart1: 80101, apart2: 80102, apart3: 80103, combine: 80201, split: 80301 } as const;

export const AUTO_CRAFT_SCROLL = 5240001;

export const ESSENCES = (
  [
    ["earth", 5310001],
    ["water", 5310011],
    ["fire", 5310021],
    ["wind", 5310031],
  ] as const
).map(([name, powder]) => ({ name, powder, shard: powder + 1 })) as {
  name: "earth" | "water" | "fire" | "wind";
  powder: number;
  shard: number;
}[];

export type Essence = (typeof ESSENCES)[number];

export const toMaterials = (rows: [number, number][]): Material[] =>
  rows.map(([itemId, count]) => ({ itemId, count }));

export class CraftTables {
  base: string;
  recipes: Recipe[];
  skills: CraftSkillInfo[];
  own: OwnCraft | null = null;
  nodes: Map<number, GatherNode>;
  stones: EnhanceStone[];
  npcs: Map<number, string>;
  odds: CraftOdds;
  #plain: { recipes: Recipe[]; skills: CraftSkillInfo[] };

  constructor(json: CraftJson, base = "/data/craft/") {
    this.base = base;
    this.recipes = json.recipes.map(([id, productId, materials, fee, learnItems, bit]) => ({
      id,
      productId,
      materials: toMaterials(materials),
      fee,
      learnItems: toMaterials(learnItems),
      bit,
    }));
    this.skills = json.skills.map(([id, name, desc, icon, fee, bit]) => ({
      id,
      name: dataText(`craft.${id}.name`, name),
      desc: dataText(`craft.${id}.desc`, desc),
      icon,
      fee,
      learnItems: [],
      bit,
    }));
    this.#plain = { recipes: this.recipes, skills: this.skills };
    this.nodes = new Map(
      json.nodes.map(([templateId, name, level, castMs, productId, model]) => [
        templateId,
        { templateId, name: dataText(`node.${templateId}`, name), level, castMs, productId, model },
      ]),
    );
    this.stones = json.stones.map(([level, attribute, stoneId, extra]) => ({
      level,
      attribute,
      stoneId,
      extra: toMaterials(extra),
    }));
    this.npcs = new Map(Object.entries(json.npcs).map(([id, use]) => [Number(id), use]));
    this.odds = json.odds;
  }

  lay(own: OwnCraft): void {
    this.own = own;
    ({ recipes: this.recipes, skills: this.skills } = layOwn(this.#plain, own));
  }

  recipe(id: number): Recipe | undefined {
    return this.recipes.find((recipe) => recipe.id === id);
  }

  recipeFor(productId: number): Recipe | undefined {
    return this.recipes.find((recipe) => recipe.productId === productId);
  }

  skill(id: number): CraftSkillInfo | undefined {
    return this.skills.find((skill) => skill.id === id);
  }

  skillIcon({ icon }: { icon: number }): Icon {
    return {
      url: `${this.base}icons-craft.webp`,
      x: icon * 64,
      y: 0,
      size: 64,
      sheetWidth: this.skills.length * 64,
      sheetHeight: 64,
    };
  }
}

export async function loadCraftTables(base = "/data/craft/"): Promise<CraftTables> {
  const [response] = await Promise.all([fetch(`${base}craft.json`), fetchTexts("items")]);
  if (!response.ok) throw Error(`${base}craft.json: ${response.status}`);
  return new CraftTables((await response.json()) as CraftJson, base);
}
