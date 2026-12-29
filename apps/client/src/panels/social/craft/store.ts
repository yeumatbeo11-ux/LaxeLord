import { unitList } from "../../../i18n/i18n.js";
import type { Frame } from "@laxelore/protocol/framing.js";
import { Reader, type Vec3 } from "@laxelore/protocol/reader.js";
import { Container, decodeItemUpdate } from "@laxelore/protocol/item-codec.js";
import { itemText } from "../card/texts.js";
import type { Item, ItemInfo } from "../card/types.js";
import {
  CraftError,
  CraftMessage,
  CraftMode,
  ItemUpdateOp,
  cancelCastRequest,
  collectRequest,
  craftRequest,
  enhanceOpenRequest,
  enhanceRequest,
  learnRequest,
  parseOdds,
  readCollect,
  readCollected,
  readCraft,
  readInitBits,
  readLearn,
  readNode,
  type CraftOddsUpdate,
  type CraftReply,
  type NodeSeen,
} from "./protocol.js";
import {
  apartSkill,
  betterKinds,
  canEnhance,
  canTakeApart,
  craftErrorText,
  enhanceFee,
  hasMaterials,
  precious,
  stonesFor,
  timesPossible,
} from "./rules.js";
import {
  AUTO_CRAFT_SCROLL,
  CRAFT_INFO_MESSAGE,
  CraftSkill,
  parseCraftInfo,
  raiseFirstOdds,
  type CraftTables,
  type Essence,
} from "./tables.js";
import { craftText, type CraftTextKey } from "./texts.js";
import type { CraftItems, CraftOdds, CraftSkillInfo, EnhanceStone, GatherNode, Material, Recipe } from "./types.js";

export const WORN_OFFSET = 1000;
const WARP_SAME_MAP = 2;
const GATHER_WALK = 15;
const NPC_REACH = 250;
const WAIT_MS = 8000;
const RETURN_MS = 1500;
const SERIES_ONE = 1;
const WITH_STONE = 2;

export const distance = (a: { x: number; y: number }, b: { x: number; y: number }): number =>
  Math.hypot(a.x - b.x, a.y - b.y);

export type CraftOutcome =
  | { t: "learned"; id: number }
  | { t: "refused"; text: string }
  | { t: "apart"; itemId: number; products: Material[] }
  | { t: "enhanced"; success: boolean; before: Item; after: Item; slot: number }
  | { t: "made"; items: { item: Item; count: number }[] };

export type CraftEvent =
  | { t: "nodes" }
  | { t: "change" }
  | { t: "pose"; charId: number; objectId: number | null; success: boolean }
  | { t: "open"; tab: "enhance" | "recipes" }
  | { t: "better"; item: Item };

export interface Gathering {
  objectId: number;
  name: string;
  startedAt: number;
  ms: number;
}

export interface Series {
  recipe: Recipe;
  total: number;
  done: number;
  stopped: boolean;
}

export interface EnhanceStage {
  play(success: boolean): Promise<unknown>;
  load(): void;
}

interface Waiting {
  what: string;
  until: number;
  before?: Item;
}

export interface CraftPiece {
  item: Item;
  info: ItemInfo;
  slot: number;
}

export class CraftStore {
  items: CraftItems;
  tables: CraftTables;
  gathering: Gathering | null = null;
  series: Series | null = null;
  outcome: CraftOutcome | null = null;
  stage: EnhanceStage | null = null;
  #bits = new Set<number>();
  own = new Set<number>();
  #odds: CraftOddsUpdate | null = null;
  #luck: Record<number, number> = {};
  #nodes = new Map<number, NodeSeen>();
  #npcs = new Map<number, { use: string; position: Vec3 }>();
  #listeners = new Set<(event: CraftEvent) => void>();
  #paceMs: number;
  #gatherFrom: Vec3 | null = null;
  #waiting: Waiting | null = null;
  #nextAt = 0;
  #leftSince = 0;
  #charId = 0;

  constructor(options: { items: CraftItems; tables: CraftTables; paceMs?: number }) {
    this.items = options.items;
    this.tables = options.tables;
    this.#paceMs = options.paceMs ?? 600;
  }

  on(listener: (event: CraftEvent) => void): () => boolean {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  receive(message: Frame): void {
    const r = new Reader(message);
    const charId = this.items.charId;
    switch (message.id) {
      case CraftMessage.initCharacter:
        this.#bits = readInitBits(r);
        if (this.#charId !== charId) {
          this.#charId = charId;
          this.#clear();
          this.outcome = null;
        }
        [this.series, this.#waiting] = [null, null];
        break;
      case CraftMessage.warp:
        if (r.u32(8) !== charId || r.u16(26) === WARP_SAME_MAP) return;
        this.#clear();
        break;
      case CraftMessage.nodeAppears:
      case CraftMessage.nodeStands: {
        const node = readNode(r);
        if (this.tables.nodes.has(node.templateId)) {
          this.#nodes.set(node.objectId, node);
          this.#emit({ t: "nodes" });
        }
        return;
      }
      case CraftMessage.npcAppears:
      case CraftMessage.npcStands: {
        const use = this.tables.npcs.get(r.u32(20));
        if (use) this.#npcs.set(r.u32(16), { use, position: r.position(24) });
        return;
      }
      case CraftMessage.objectGone: {
        const objectId = r.u32(16);
        this.#npcs.delete(objectId);
        if (this.#nodes.delete(objectId)) this.#emit({ t: "nodes" });
        return;
      }
      case CraftMessage.learn: {
        const { charId: who, error, learnId, bits } = readLearn(r);
        if (who !== charId) return;
        this.#bits = bits;
        this.#done("learn");
        this.outcome = error === CraftError.none ? { t: "learned", id: learnId } : this.#refused(error);
        if (error === CraftError.none) this.items.say("log", this.#aboutLearn(learnId, "youLearnToMake", "youLearn"));
        break;
      }
      case CraftMessage.craft:
        this.#crafted(readCraft(r));
        break;
      case CraftMessage.craftOdds:
        this.#odds = parseOdds(r) ?? this.#odds;
        break;
      case CRAFT_INFO_MESSAGE: {
        const info = parseCraftInfo(r);
        if (info && "own" in info) this.tables.lay(info.own);
        if (info && "luck" in info) this.#luck = info.luck;
        break;
      }
      case CraftMessage.updateItem:
        if (!this.#itemUpdated(r)) return;
        break;
      case CraftMessage.collect:
        this.#collect(readCollect(r));
        break;
      case CraftMessage.collected: {
        const { charId: who, success } = readCollected(r);
        this.#emit({ t: "pose", charId: who, objectId: null, success });
        if (who !== charId) return;
        if (this.gathering && !success) {
          this.items.say("toast", craftText("couldNotCollect", { name: this.gathering.name }));
        }
        this.#done("collect");
        this.gathering = null;
        break;
      }
      default:
        return;
    }
    this.#emit({ t: "change" });
  }

  reset(): void {
    [this.#charId, this.outcome] = [0, null];
    this.#bits = new Set();
    this.#clear();
  }

  #clear(): void {
    this.#nodes.clear();
    this.#npcs.clear();
    [this.gathering, this.series, this.#waiting] = [null, null, null];
    this.#emit({ t: "nodes" });
  }

  #crafted({ charId, error, mode, remaining, id, products }: CraftReply): void {
    if (charId !== this.items.charId) return;
    this.#done("craft");
    const { series } = this;
    if (error === CraftError.none) {
      if (mode === CraftMode.apart) {
        this.outcome = { t: "apart", itemId: id, products };
        this.items.say(
          "log",
          craftText("youTakeApart", {
            item: this.items.tables.item(id)?.name ?? craftText("it"),
            products: unitList(
              products.map((product) =>
                itemText("counted", { name: this.items.tables.item(product.itemId)?.name ?? "", n: product.count }),
              ),
            ),
          }),
        );
      }
      if (series) {
        series.done++;
        if (remaining > 0 && !series.stopped) this.#nextAt = this.items.now() + this.#paceMs;
        else this.series = null;
      }
    } else {
      this.series = null;
      this.outcome = this.#refused(error);
    }
  }

  #itemUpdated(r: Reader): boolean {
    const { charId, op, error, to } = decodeItemUpdate(r);
    if (charId !== this.items.charId) return false;
    const enhancing = this.#waiting?.what === "enhance" ? this.#waiting : null;
    if (enhancing && error !== 0) {
      this.#waiting = null;
      this.#leftSince = this.items.now() - RETURN_MS;
      return true;
    }
    if (error !== 0 || !to.item) return false;
    if (op === ItemUpdateOp.enhanced) {
      const before = enhancing?.before ?? to.item;
      const success = to.item.intensify > before.intensify;
      this.#waiting = null;
      this.outcome = {
        t: "enhanced",
        success,
        before,
        after: to.item,
        slot: to.container === Container.equipment ? WORN_OFFSET + to.slot : to.slot,
      };
      const text = success
        ? craftText("successItem", { item: this.items.nameOf(to.item) })
        : craftText("enhanceFailed", { item: this.items.nameOf(before) });
      const log = (): void => this.items.say("log", text);
      if (this.stage) void this.stage.play(success).then(log);
      else log();
      return true;
    }
    if (op !== ItemUpdateOp.crafted) return false;
    const made = this.outcome?.t === "made" && (this.series?.done ?? 0) > 0 ? this.outcome.items : [];
    const same = made.find((entry) => entry.item.id === to.item!.id && entry.item.quality === to.item!.quality);
    this.outcome = {
      t: "made",
      items: same
        ? made.map((entry) => (entry === same ? { ...entry, count: entry.count + 1 } : entry))
        : [...made, { item: to.item, count: 1 }],
    };
    if ((this.items.info(to.item)?.grade ?? 0) > 0) {
      this.items.say("log", craftText("betterMade", { item: this.nameWithMake(to.item) }));
      this.#emit({ t: "better", item: to.item });
    }
    return true;
  }

  #collect({ charId, error, objectId }: { charId: number; error: number; objectId: number }): void {
    const mine = charId === this.items.charId;
    if (mine) this.#done("collect");
    if (error !== 0) return;
    this.#emit({ t: "pose", charId, objectId, success: true });
    const seen = this.#nodes.get(objectId);
    const node = seen && this.tables.nodes.get(seen.templateId);
    if (mine) {
      this.gathering = {
        objectId,
        name: node?.name ?? "it",
        startedAt: this.items.now(),
        ms: node?.castMs ?? 6000,
      };
      this.#gatherFrom = this.items.position();
    }
  }

  tick(): void {
    const now = this.items.now();
    const at = this.items.position();
    if (this.#waiting && now > this.#waiting.until) {
      this.#waiting = null;
      this.series = null;
      this.#emit({ t: "change" });
    }
    if (this.gathering) {
      if (this.#gatherFrom && at && distance(this.#gatherFrom, at) > GATHER_WALK) this.stopGathering();
      else if (now > this.gathering.startedAt + this.gathering.ms + WAIT_MS) {
        this.gathering = null;
        this.#emit({ t: "change" });
      }
    }
    if (this.series && !this.#waiting && now >= this.#nextAt) {
      if (this.series.stopped) {
        this.series = null;
        this.#emit({ t: "change" });
      } else {
        this.#send("craft", craftRequest(this.items.charId, CraftMode.one, this.series.recipe.id, 0, SERIES_ONE));
      }
    }
    this.#returnLeftovers(now);
  }

  #returnLeftovers(now: number): void {
    const slot = this.items.intensify.findIndex(Boolean);
    if (slot < 0 || this.#waiting?.what === "enhance") this.#leftSince = 0;
    else if (this.#leftSince === 0) this.#leftSince = now;
    else if (!(now - this.#leftSince < RETURN_MS)) {
      this.#leftSince = now;
      if (this.items.bag.includes(null)) this.items.moveTo({ place: "intensify", slot }, "bag");
    }
  }

  get odds(): CraftOdds {
    return { ...this.tables.odds, ...this.#odds };
  }

  stoneFor(recipe: Recipe): number {
    return this.items.tables.item(recipe.productId)?.type === 1 ? (this.tables.own?.stone?.item ?? 0) : 0;
  }

  oddsFor(recipe: Recipe, withStone = false): CraftOdds {
    const { odds } = this;
    const { own } = this.tables;
    const product = this.items.tables.item(recipe.productId);
    const stone = withStone && this.stoneFor(recipe) > 0 ? own?.stone : null;
    const hasBetter = product !== undefined && betterKinds(product, this.items.tables, { ...odds, craftGrades: [1] }).length > 0;
    return {
      ...odds,
      craftGrades: raiseFirstOdds(stone?.grades ?? odds.craftGrades, own?.luck ?? 0, this.#luck[recipe.id] ?? 0),
      ...(stone && !hasBetter ? { craftLow: 0, craftHigh: stone.high } : {}),
    };
  }

  treasures(materials: Material[], times = 1): Item[] {
    return precious(this.items.bag, materials, times, this.#odds !== null);
  }

  nameWithMake(item: Item): string {
    return item.quality === 2 ? craftText("excellentPiece", { item: this.items.nameOf(item) }) : this.items.nameOf(item);
  }

  get busy(): boolean {
    return this.#waiting !== null || this.series !== null;
  }

  knows(entry: { id: number; bit: number }): boolean {
    return this.own.has(entry.id) || this.#bits.has(entry.bit);
  }

  knowsSkill(id: number): boolean {
    return this.knows(this.tables.skill(id)!);
  }

  #aboutLearn(id: number, recipeKey: CraftTextKey, otherKey: CraftTextKey, values: Record<string, unknown> = {}): string {
    const recipe = this.tables.recipe(id);
    return recipe
      ? craftText(recipeKey, { ...values, item: this.items.tables.item(recipe.productId)?.name ?? craftText("something") })
      : craftText(otherKey, {
          ...values,
          name: this.tables.skills.find((skill) => skill.id === id)?.name ?? craftText("aRecipe"),
        });
  }

  learnedText(id: number): string {
    return this.#aboutLearn(id, "learnedToMake", "learnedOther");
  }

  costText(id: number, cost: string): string {
    return this.#aboutLearn(id, "learnMakeCost", "learnOtherCost", { cost });
  }

  canMake(recipe: Recipe, withStone = false): number {
    const times = this.knows(recipe) ? timesPossible(this.items.bag, recipe.materials) : 0;
    return withStone ? Math.min(times, this.items.countOf(this.stoneFor(recipe))) : times;
  }

  get hasScroll(): boolean {
    return this.items.countOf(AUTO_CRAFT_SCROLL) > 0;
  }

  nodes(): (NodeSeen & { name: string; level: number; model: number; productId: number; mine: boolean })[] {
    return [...this.#nodes.values()].flatMap((seen) => {
      const node = this.tables.nodes.get(seen.templateId);
      return node ? [this.#nodeView(seen, node)] : [];
    });
  }

  nodeHas(objectId: number): boolean {
    return this.#nodes.has(objectId);
  }

  #nodeView(seen: NodeSeen, { name, level, model, productId }: GatherNode) {
    return { ...seen, name, level, model, productId, mine: (this.items.stats?.level ?? 0) >= level };
  }

  get gatherFraction(): number {
    return this.gathering ? Math.min(1, (this.items.now() - this.gathering.startedAt) / this.gathering.ms) : 0;
  }

  #away(what: string): boolean {
    return !this.items.teachers.near(what) && !this.#say(this.items.teachers.line(what));
  }

  learn(entry: Recipe | CraftSkillInfo): boolean {
    return this.#away("recipes")
      ? false
      : this.knows(entry)
        ? this.#say(craftText("learnedAlready"))
        : (this.items.stats?.money ?? 0) < entry.fee
          ? this.#say(craftErrorText(CraftError.fee))
          : hasMaterials(this.items.bag, entry.learnItems)
            ? this.#once("learn", learnRequest(this.items.charId, entry.id, this.items.teachers.who("recipes")))
            : this.#say(craftErrorText(CraftError.materials));
  }

  make(recipe: Recipe, count = 1, withStone = false): boolean {
    if (this.#away("make")) return false;
    if (!this.knows(recipe)) return this.#say(craftErrorText(CraftError.notLearned));
    if (count < 1 || this.canMake(recipe, withStone) < count) return this.#say(craftErrorText(CraftError.materials));
    if (count > 1 && !this.hasScroll) return this.#say(craftErrorText(CraftError.needsScroll));
    if (this.busy) return this.#say(craftText("oneAtATime"));
    [this.outcome, this.series] = [null, { recipe, total: count, done: 0, stopped: false }];
    this.#send(
      "craft",
      craftRequest(this.items.charId, count > 1 ? CraftMode.many : CraftMode.one, recipe.id, count, withStone ? WITH_STONE : 0),
    );
    this.#emit({ t: "change" });
    return true;
  }

  stopMaking(): void {
    if (this.series) {
      this.series.stopped = true;
      this.#emit({ t: "change" });
    }
  }

  combine(essence: Essence): boolean {
    if (this.#away("make")) return false;
    const recipe = this.tables.recipeFor(essence.shard);
    return this.knowsSkill(CraftSkill.combine)
      ? !recipe || !hasMaterials(this.items.bag, recipe.materials)
        ? this.#say(craftErrorText(CraftError.materials))
        : this.#once("craft", craftRequest(this.items.charId, CraftMode.combine, essence.shard))
      : this.#say(craftErrorText(CraftError.notLearned));
  }

  split(essence: Essence): boolean {
    return this.#away("make")
      ? false
      : this.knowsSkill(CraftSkill.split)
        ? this.items.countOf(essence.shard) < 1
          ? this.#say(craftErrorText(CraftError.materials))
          : this.#once("craft", craftRequest(this.items.charId, CraftMode.split, essence.shard))
        : this.#say(craftErrorText(CraftError.notLearned));
  }

  takeApart(slot: number): boolean {
    const item = this.items.bag[slot];
    const info = this.items.info(item);
    return !item || !info || this.#away("make")
      ? false
      : canTakeApart(item, info)
        ? this.knowsSkill(apartSkill(info))
          ? this.#once("craft", craftRequest(this.items.charId, CraftMode.apart, item.id, 1, slot))
          : this.#say(craftErrorText(CraftError.skill))
        : this.#say(craftErrorText(info.type === 1 ? CraftError.crafted : CraftError.notEquipment));
  }

  pieces(): CraftPiece[] {
    const { bag, equip } = this.items;
    return [
      ...(this.odds.worn ? equip.map((item, slot) => [item, WORN_OFFSET + slot] as const) : []),
      ...bag.map((item, slot) => [item, slot] as const),
    ].flatMap(([item, slot]) => {
      const info = this.items.info(item);
      return item && info && canEnhance(info) ? [{ item, info, slot }] : [];
    });
  }

  piece(slot: number): Item | null {
    return (slot >= 1000 ? this.items.equip[slot - 1000] : this.items.bag[slot]) ?? null;
  }

  enhance(slot: number, stone: EnhanceStone): boolean {
    const item = this.piece(slot);
    const info = this.items.info(item);
    const { bag, stats } = this.items;
    if (!item || !info || !stats || this.#away("enhance")) return false;
    const stoneSlot = bag.findIndex((entry) => entry?.id === stone.stoneId);
    const problem = stonesFor(item, info, this.tables).includes(stone)
      ? info.durability > 0 && item.durability <= 0
        ? 144
        : stats.money < enhanceFee(info)
          ? 145
          : stoneSlot < 0 || !hasMaterials(bag, stone.extra)
            ? 146
            : 0
      : 140;
    if (problem) {
      return this.#say(
        (
          {
            140: craftText("wrongStone"),
            144: craftText("broken"),
            145: craftErrorText(CraftError.fee),
            146: craftErrorText(CraftError.materials),
          } as Record<number, string>
        )[problem]!,
      );
    }
    if (this.busy) return this.#say(craftText("oneAtATime"));
    if (slot >= 1000) {
      return this.#send("enhance", enhanceRequest(this.items.charId, slot - WORN_OFFSET, item.id, stoneSlot, stone.stoneId), item);
    }
    this.items.move({ place: "bag", slot }, { place: "intensify", slot: 0 });
    this.items.move({ place: "bag", slot: stoneSlot }, { place: "intensify", slot: 1 }, 1);
    return this.#send("enhance", enhanceOpenRequest(this.items.charId), item);
  }

  interact(objectId: number): boolean {
    const npc = this.#npcs.get(objectId);
    if (npc) {
      if (this.items.near(objectId, npc.position, NPC_REACH)) {
        this.#emit({ t: "open", tab: npc.use === "enhance" ? "enhance" : "recipes" });
      }
      return true;
    }
    if (this.#nodes.has(objectId)) {
      this.gather(objectId);
      return true;
    }
    return false;
  }

  gather(objectId: number): boolean {
    const seen = this.#nodes.get(objectId);
    const node = seen && this.tables.nodes.get(seen.templateId);
    return !seen || !node
      ? false
      : this.gathering
        ? this.gathering.objectId !== objectId && this.#say(craftText("collectingAlready"))
        : (this.items.stats?.level ?? 0) < node.level
          ? this.#say(craftText("needLevel", { level: node.level, name: node.name }))
          : this.items.near(objectId, seen.position, 25, 120)
            ? this.#send("collect", collectRequest(this.items.charId, objectId))
            : false;
  }

  stopGathering(): void {
    if (!this.gathering) return;
    this.items.request(cancelCastRequest(this.items.charId));
    this.items.say("toast", craftText("stopCollecting"));
    this.gathering = null;
    this.#emit({ t: "pose", charId: this.items.charId, objectId: null, success: false });
    this.#emit({ t: "change" });
  }

  #once(what: string, message: Frame): boolean {
    return this.series ? this.#say(craftText("oneAtATime")) : this.#send(what, message);
  }

  #send(what: string, message: Frame, before?: Item): boolean {
    if (this.#waiting) return this.#say(craftText("oneAtATime"));
    if (what !== "collect" && !this.series) this.outcome = null;
    this.#waiting = { what, until: this.items.now() + WAIT_MS, ...(before ? { before } : {}) };
    return this.items.request(message);
  }

  #done(what: string): void {
    if (this.#waiting?.what === what) this.#waiting = null;
  }

  #refused(code: number): CraftOutcome {
    const text = craftErrorText(code);
    this.items.say("toast", text);
    return { t: "refused", text };
  }

  #say(text: string): false {
    this.items.say("toast", text);
    return false;
  }

  #emit(event: CraftEvent): void {
    for (const listener of [...this.#listeners]) listener(event);
  }
}
