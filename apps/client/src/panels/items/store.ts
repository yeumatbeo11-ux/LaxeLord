import { signed } from "../../i18n/i18n.js";
import type { Frame } from "@laxelore/protocol/framing.js";
import {
  Container,
  decodeCharacterStats,
  decodeErrorCode,
  decodeInitCharacter,
  decodeInventory,
  decodeItemUpdate,
  decodeMapItem,
  decodeMoney,
  decodeNpcPlace,
  decodeObjectGone,
  decodePotionPause,
  decodeQuick,
  decodeSkillBook,
  decodeStorage,
  decodeUseItemResult,
  encodeBuyBack,
  encodeItemOp,
  encodeMoveItem,
  encodeMoveMoney,
  encodeQuick,
  encodeRepair,
  encodeRepairAll,
  encodeSkillBook,
  encodeStatPoint,
  encodeUseItem,
  GOLD_ITEM_ID,
  isPotionRefused,
  ItemMessage,
  makeItem,
  MoneyMove,
  QuickOp,
  ShopRequest,
  type ItemCharacter,
  type ItemSlot,
  type ItemUpdate,
  type MapItem,
} from "@laxelore/protocol/item-codec.js";
import { parseSortReply, sortHello, sortRequest, SORT_FRAME_ID } from "@laxelore/protocol/item-sort.js";
import { Reader, type Vec3 } from "@laxelore/protocol/reader.js";
import { BAG_SLOTS, decodeLevelUp, decodeVitals, encodeEmpty, type QuickSlot, type Stats } from "@laxelore/protocol/wire.js";
import { itemErrorText, skillErrorText } from "../social/card/errors.js";
import {
  buyPrice,
  canWearAt,
  doesNothing,
  extraUsable,
  firewoodNeeded,
  hasUseEffect,
  isEquipment,
  isUsable,
  pickWearSlot,
  repairPrice,
  RESTORE_HP_EFFECT,
  RESTORE_MP_EFFECT,
  sameItem,
  sellPrice,
  storageFee,
  unmetNeeds,
} from "../social/card/item-rules.js";
import { isFood, type ItemTables } from "../social/card/item-tables.js";
import { MADE_SETS_MESSAGE, parseMadeSets } from "../social/card/made-sets.js";
import { nextSkillLevel } from "../social/card/skill-rules.js";
import { countedName, itemText, type ItemTextKey } from "../social/card/texts.js";
import type { Item, ItemInfo, NpcInfo, SkillInfo } from "../social/card/types.js";
import { Teachers } from "./teachers.js";

const SORT_WAIT_MS = 3e3;
const WARP_SAME_MAP = 2;
/** How long the answer to a drop is waited for. */
const LAY_MS = 3_000;
/** After this long anybody may take what lies there: OWNER_MS in the server's game/items/index.ts. */
const OWNER_MS = 30_000;
/** A timer may fire a little before its time. */
const TIMER_SLACK_MS = 100;

export const CONTAINER_OF_PLACE = {
  bag: Container.bag,
  equip: Container.equipment,
  storage: Container.storage,
  intensify: Container.intensify,
} as const;

export type Place = keyof typeof CONTAINER_OF_PLACE;
export interface Spot {
  place: Place;
  slot: number;
}

export const GAIN_MESSAGES: Record<number, ItemTextKey> = {
  9: "received",
  12: "made",
  14: "collected",
  15: "made",
} as Record<number, ItemTextKey>;

const EAT_MS = 1e3;
const SOLD_MAX = 50;
const QUIET_OPS = new Set([2, 24, 33]);
const ONE_SIDED_OPS = new Set([6, 10, 11, 12, 13, 14, 15, 21, 23, 25, 26, 27]);

export const emptySlots = (n: number): (Item | null)[] => Array.from({ length: n }, () => null);
export const emptyQuick = (): QuickSlot[] => Array.from({ length: 40 }, () => ({ type: "empty", id: 0 }));

export type StoreStats = Stats & { tendency: number };

export interface NpcHere {
  objectId: number;
  info: NpcInfo;
  position: Vec3;
}

export interface Trade {
  kind: "shop" | "storage";
  npc: NpcHere;
}

export interface Sold {
  item: Item;
  price: number;
}

export interface Goods {
  index: number;
  info: ItemInfo;
  price: number;
}

export interface GroundItem extends MapItem {
  name: string;
  money: boolean;
  mine: boolean;
  dropModel: number;
  fresh: boolean;
  /** The player put it down: auto attack does not take it back. */
  laid: boolean;
}

export type StoreEvent =
  | { t: "change" }
  | { t: "ground" }
  | { t: "eats" }
  | { t: "trade"; trade: Trade | null }
  | { t: "message"; kind: string; text: string }
  | { t: "approach"; objectId: number; position: { x: number; y: number }; range: number; within: number };

export interface ItemStoreHost {
  tables: ItemTables;
  send(frame: Frame): void;
  position?(): { x: number; y: number } | null | undefined;
  now?(): number;
  partyId?(): number;
}

interface Pause {
  effect: number;
  ms: number;
  until: number;
}

export class ItemStore {
  charId = 0;
  gender = 1;
  stats: StoreStats | null = null;
  bag = emptySlots(BAG_SLOTS);
  equip = emptySlots(13);
  storage = emptySlots(45);
  storageMoney = 0;
  intensify = emptySlots(2);
  weaponSet = 0;
  skills: number[] = [];
  quick = emptyQuick();
  eating: { code: number; until: number } | null = null;
  trade: Trade | null = null;
  sorts = false;
  sorted = 0;
  #entered = false;
  #sortUntil = 0;
  #moved = false;
  tables: ItemTables;
  teachers = new Teachers(
    () => this.stats?.classId ?? 1,
    () => this.position(),
  );
  /** `since`: first seen. What already lay there is older, so the server may free it sooner than shown here. */
  #ground = new Map<number, MapItem & { since: number; laid: boolean }>();
  /** What the player asked to put down last; the server does not say which thing on the ground it became. */
  #laying = { itemId: 0, until: 0 };
  #fresh = new Set<number>();
  #npcs = new Map<number, NpcHere>();
  #sold = new Map<number, Sold[]>();
  #cools = new Map<number, number>();
  #pauses: Pause[] = [
    { effect: RESTORE_HP_EFFECT, ms: 0, until: 0 },
    { effect: RESTORE_MP_EFFECT, ms: 0, until: 0 },
  ];
  #dungeonUse = false;
  #listeners = new Set<(event: StoreEvent) => void>();
  #host: ItemStoreHost;
  #serial = 0;

  get serial(): number {
    return this.#serial;
  }

  constructor(host: ItemStoreHost) {
    this.#host = host;
    this.tables = host.tables;
  }

  on(listener: (event: StoreEvent) => void): () => boolean {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  overhear(frame: Frame): void {
    if (frame.id === ItemMessage.dungeon && isPotionRefused(new Reader(frame))) this.#dungeonUse = true;
  }

  receive(frame: Frame): void {
    const r = new Reader(frame);
    this.teachers.receive(frame);
    switch (frame.id) {
      case MADE_SETS_MESSAGE:
        this.tables.made = parseMadeSets(r) ?? this.tables.made;
        break;
      case ItemMessage.initCharacter:
        this.#init(decodeInitCharacter(r));
        break;
      case ItemMessage.characterStats:
        if (r.u32(8) !== this.charId) return;
        this.stats = decodeCharacterStats(r);
        break;
      case ItemMessage.hpMp: {
        const { objectId, ...vitals } = decodeVitals(r);
        if (objectId !== this.charId || !this.stats) return;
        Object.assign(this.stats, vitals);
        break;
      }
      case ItemMessage.level:
        if (r.u32(8) !== this.charId || !this.stats) return;
        Object.assign(this.stats, decodeLevelUp(r));
        break;
      case ItemMessage.inventory: {
        const { weight, items } = decodeInventory(r);
        this.bag = items;
        if (this.stats) this.stats.weight = weight;
        this.#moved = true;
        break;
      }
      case SORT_FRAME_ID:
        this.#sortReply(frame);
        break;
      case ItemMessage.storage: {
        const { money, items } = decodeStorage(r);
        [this.storageMoney, this.storage] = [money, items];
        this.#moved = true;
        break;
      }
      case ItemMessage.money: {
        const { error, storage, total } = decodeMoney(r);
        if (error !== 0) return this.#toast(itemErrorText(error));
        if (storage) this.storageMoney = total;
        else if (this.stats) {
          const gain = total - this.stats.money;
          this.stats.money = total;
          if (gain > 0 && !this.trade) this.#log(itemText("receiveGold", { n: gain }));
        }
        break;
      }
      case ItemMessage.updateItem:
        this.#update(decodeItemUpdate(r));
        break;
      case ItemMessage.useItem: {
        const { userId, code, error } = decodeUseItemResult(r);
        const info = this.tables.item(code);
        const extra = extraUsable.has(code);
        if (userId !== this.charId || !info || (info.type !== 2 && !extra)) return;
        const inDungeon = this.#dungeonUse;
        this.#dungeonUse = false;
        if (error !== 0)
          return inDungeon
            ? void 0
            : this.#toast(this.cooldownFraction(code) > 0 ? itemText("notReady") : itemErrorText(error));
        if (!extra) this.cool(code);
        break;
      }
      case ItemMessage.potionPause: {
        const pause = decodePotionPause(r);
        const now = this.#now();
        const [hp, mp] = this.#pauses as [Pause, Pause];
        if (!pause) return;
        Object.assign(hp, { ms: pause.hp * 1e3, until: now + pause.hpLeft * 1e3 });
        Object.assign(mp, { ms: pause.mp * 1e3, until: now + pause.mpLeft * 1e3 });
        break;
      }
      case ItemMessage.quick: {
        const { error, op, a, b } = decodeQuick(r);
        if (error !== 0) return this.#toast(itemErrorText(error));
        for (const { slot, type, id } of op === QuickOp.swap ? [a, b] : [a]) if (slot < 40) this.quick[slot] = { type, id };
        break;
      }
      case ItemMessage.skillBook:
        this.#skillBook(decodeSkillBook(r));
        break;
      case ItemMessage.error: {
        const { origin, code } = decodeErrorCode(r);
        if (origin === ShopRequest.repair) this.#toast(itemErrorText(code));
        else if (origin === ItemMessage.moveMoney) this.#toast(itemText("goldStuck"));
        return;
      }
      case ItemMessage.npcAppears:
      case ItemMessage.npcStands: {
        const { objectId, templateId, position } = decodeNpcPlace(r);
        const info = this.tables.npcs.get(templateId);
        if (info) this.#npcs.set(objectId, { objectId, info, position });
        return;
      }
      case ItemMessage.mapItemDrops:
      case ItemMessage.mapItemLies:
      case ItemMessage.mapItemOwner: {
        const item = decodeMapItem(r);
        const known = this.#ground.get(item.objectId);
        const since = known?.since ?? this.#now();
        const laid = known?.laid ?? (item.ownerId === this.charId && item.itemId === this.#laying.itemId && since < this.#laying.until);
        if (laid && !known) this.#laying.until = 0;
        this.#ground.set(item.objectId, { ...item, since, laid });
        if (!this.mayPickUp({ ...item, since })) setTimeout(() => this.#emit({ t: "ground" }), OWNER_MS + TIMER_SLACK_MS);
        if (frame.id === ItemMessage.mapItemDrops) this.#fresh.add(item.objectId);
        return this.#emit({ t: "ground" });
      }
      case ItemMessage.objectGone: {
        const id = decodeObjectGone(r);
        if (this.trade?.npc.objectId === id) this.closeTrade();
        this.#npcs.delete(id);
        this.#fresh.delete(id);
        if (this.#ground.delete(id)) this.#emit({ t: "ground" });
        return;
      }
      case ItemMessage.warp:
        if (r.u32(8) === this.charId && r.u16(26) !== WARP_SAME_MAP) this.#left();
        return;
      default:
        return;
    }
    this.#emit({ t: "change" });
  }

  #init(character: ItemCharacter): void {
    if (character.charId !== this.charId) this.reset();
    Object.assign(this, {
      charId: character.charId,
      gender: character.gender,
      stats: character.stats,
      equip: character.equipment,
      skills: character.skills,
      quick: character.quick,
    });
    this.#serial = character.serial;
  }

  reset(): void {
    Object.assign(this, {
      charId: 0,
      stats: null,
      bag: emptySlots(BAG_SLOTS),
      equip: emptySlots(13),
      storage: emptySlots(45),
      storageMoney: 0,
      intensify: emptySlots(2),
      weaponSet: 0,
      skills: [],
      quick: emptyQuick(),
    });
    this.eating = null;
    this.#sold.clear();
    this.#cools.clear();
    [this.sorts, this.#entered, this.#sortUntil] = [false, false, 0];
    for (const pause of this.#pauses) pause.ms = pause.until = 0;
    this.#dungeonUse = false;
    this.#left();
  }

  #left(): void {
    this.closeTrade();
    this.teachers.leave();
    this.#npcs.clear();
    this.#ground.clear();
    this.#fresh.clear();
    this.#emit({ t: "ground" });
  }

  #update({ charId, op, error, from, to }: ItemUpdate): void {
    if (charId === this.charId && error !== 0) return this.#toast(itemErrorText(error));
    if (QUIET_OPS.has(op)) return;
    if (op <= 1) {
      if (charId === this.charId) this.weaponSet = op;
      return;
    }
    if (op === 4 || op === 17) {
      const sold = this.soldTo(from.owner);
      if (op === 4) sold.splice(from.slot, 1);
      else if (from.item) {
        const info = this.tables.item(from.item.id);
        sold.push({
          item: from.item,
          price: info ? sellPrice(info, from.item.count, this.stats?.tendency, this.#npcs.get(from.owner)?.info, from.item.text) : 0,
        });
        if (sold.length > SOLD_MAX) sold.shift();
      }
      this.#sold.set(from.owner, sold);
      return this.#put(to);
    }
    const gain = GAIN_MESSAGES[op];
    if (gain && to.owner === this.charId && to.item) {
      const had = this.bag[to.slot];
      const n = had?.id === to.item.id ? to.item.count - had.count : to.item.count;
      this.#log(itemText(gain, { item: countedName(this.nameOf(to.item), n) }));
    }
    if (op === 34 && from.container === Container.intensify) this.intensify = emptySlots(2);
    if (op === 19) {
      const lost = this.#list(to.container)?.[to.slot];
      if (lost && to.owner === this.charId) this.#toast(itemText("youLost", { item: this.nameOf(lost) }));
    }
    if (!ONE_SIDED_OPS.has(op) && op !== 9) this.#put(from);
    this.#put(to);
  }

  #list(container: number): (Item | null)[] | null {
    return container === Container.bag
      ? this.bag
      : container === Container.equipment
        ? this.equip
        : container === Container.storage
          ? this.storage
          : container === Container.intensify
            ? this.intensify
            : null;
  }

  #put({ owner, container, slot, item }: ItemSlot): void {
    const list = owner === this.charId && this.charId !== 0 ? this.#list(container) : null;
    if (list && slot < list.length) list[slot] = item;
  }

  #skillBook({ error, skills, skillPoints }: { error: number; skills: number[]; skillPoints: number }): void {
    if (error !== 0) return this.#toast(error === 40 ? this.teachers.line("skills") : skillErrorText(error));
    for (const code of skills)
      if (!this.skills.includes(code))
        this.#log(
          itemText("learned", { skill: this.tables.skill(code)?.name ?? itemText("aSkill"), level: (code % 10) + 1 }),
        );
    this.skills = skills;
    if (this.stats) this.stats.skillPoints = skillPoints;
  }

  info(item: Item | null | undefined): ItemInfo | undefined {
    return item ? this.tables.item(item.id) : void 0;
  }

  nameOf(item: Item): string {
    return `${this.info(item)?.name ?? itemText("itemNumber", { id: String(item.id) })}${item.intensify > 0 ? ` ${signed(item.intensify)}` : ""}`;
  }

  at({ place, slot }: Spot): Item | null {
    return this[place][slot] ?? null;
  }

  countOf(itemId: number): number {
    return this.bag.reduce((sum, item) => sum + (item?.id === itemId ? item.count : 0), 0);
  }

  iconOf(info: ItemInfo): number {
    return this.gender === 2 ? info.iconWoman : info.iconMan;
  }

  cool(itemId: number): void {
    const ms = this.tables.item(itemId)?.cooldownMs ?? 0;
    if (ms > 0) this.#cools.set(itemId, this.#now() + ms);
  }

  cooldownFraction(itemId: number): number {
    const info = this.tables.item(itemId);
    let ms = info?.cooldownMs ?? 0;
    let until = this.#cools.get(itemId) ?? 0;
    if (info)
      for (const pause of this.#pauses)
        if (pause.until > until && hasUseEffect(info, pause.effect)) [ms, until] = [pause.ms, pause.until];
    return ms > 0 ? Math.min(1, Math.max(0, (until - this.#now()) / ms)) : 0;
  }

  sharedPauseMs(info: ItemInfo): number {
    return Math.max(0, ...this.#pauses.map((pause) => (hasUseEffect(info, pause.effect) ? pause.ms : 0)));
  }

  soldTo(npcId: number): Sold[] {
    return this.#sold.get(npcId) ?? [];
  }

  trades(objectId: number): boolean {
    const info = this.#npcs.get(objectId)?.info;
    return !!info && (info.storage || this.tables.shops.has(info.shopId));
  }

  groundHas(objectId: number): boolean {
    return this.#ground.has(objectId);
  }

  npcs(): NpcHere[] {
    return [...this.#npcs.values()];
  }

  repairCost(spots: Spot[]): number {
    const npc = this.trade?.npc.info;
    return spots.reduce((sum, spot) => {
      const item = this.at(spot);
      const info = this.info(item);
      return sum + (item && info ? repairPrice(info, item.durability, this.stats?.tendency, npc) : 0);
    }, 0);
  }

  get wornSpots(): Spot[] {
    return this.equip.map((_, slot) => ({ place: "equip", slot }));
  }

  mayPickUp({ ownerId, partyId, since }: { ownerId: number; partyId: number; since: number }): boolean {
    if (this.#now() - since >= OWNER_MS) return true;
    return partyId === 0
      ? ownerId === 0 || ownerId === this.charId
      : partyId === (this.#host.partyId?.() ?? 0) || ownerId === this.charId;
  }

  ground(): GroundItem[] {
    return [...this.#ground.values()].map((item) => {
      const info = this.tables.item(item.itemId);
      const money = item.itemId === GOLD_ITEM_ID;
      const name = money
        ? itemText("gold", { n: item.count })
        : countedName(info?.name ?? itemText("itemNumber", { id: String(item.itemId) }), item.count);
      return {
        ...item,
        name,
        money,
        mine: this.mayPickUp(item),
        dropModel: info?.dropModel ?? 0,
        fresh: this.#fresh.has(item.objectId),
      };
    });
  }

  move(from: Spot, to: Spot, count?: number): boolean {
    const item = this.at(from);
    const info = this.info(item);
    if (!item || (from.place === to.place && from.slot === to.slot)) return false;
    if (
      (from.place === "equip" && to.place === "equip") ||
      ([from.place, to.place].includes("equip") && [from.place, to.place].includes("storage"))
    )
      return this.#refuse(itemText("takeOffFirst"));
    if (to.place === "equip" && !this.#fits(info, to.slot)) return false;
    const there = this.at(to);
    if (from.place === "equip" && there && !this.#fits(this.info(there), from.slot)) return false;
    if (count !== void 0 && count < item.count && there && !sameItem(item, there))
      return this.#refuse(itemText("pileNeedsRoom"));
    if ((to.place === "storage" && from.place !== "storage" && info ? storageFee(info) : 0) > (this.stats?.money ?? 0))
      return this.#refuse(itemErrorText(57));
    const n = Math.min(item.count, Math.max(1, count ?? item.count));
    return this.#send(encodeMoveItem(this.charId, this.#slot(from, { ...item, count: n }), this.#slot(to, there)));
  }

  #fits(info: ItemInfo | undefined, slot: number): boolean {
    if (!info || !this.stats || !canWearAt(info, slot, this.equip, this.tables))
      return this.#refuse(itemText("doesNotFit"));
    const [unmet] = unmetNeeds(info, this.stats);
    return (
      unmet === void 0 ||
      this.#refuse(itemErrorText(unmet === "class" ? 213 : unmet === "level" ? 70 : [74, 77, 76, 79, 78][unmet]!))
    );
  }

  wear(slot: number): boolean {
    const info = this.info(this.bag[slot]);
    if (!info) return false;
    const to = pickWearSlot(info, this.equip, this.weaponSet, this.tables);
    return to < 0 ? this.#refuse(itemText("cannotBeWorn")) : this.move({ place: "bag", slot }, { place: "equip", slot: to });
  }

  moveTo(from: Spot, place: Place, count?: number): boolean {
    const item = this.at(from);
    if (!item) return false;
    const list = this[place];
    const most = this.info(item)?.maxStack ?? 1;
    const n = count ?? item.count;
    let slot =
      from.place === "equip"
        ? -1
        : list.findIndex((other) => other !== null && sameItem(other, item) && other.count + n <= most);
    if (slot < 0) slot = list.indexOf(null);
    return slot < 0 ? this.#refuse(itemErrorText(123)) : this.move(from, { place, slot }, count);
  }

  moveToPage(from: Spot, place: Place, page: number, count?: number): boolean {
    const item = this.at(from);
    const first = page * 20;
    const slots = this[place].slice(first, first + 20);
    if (!item || (from.place === place && Math.floor(from.slot / 20) === page)) return false;
    let slot = slots.indexOf(null);
    if (slot < 0 && from.place !== "equip")
      slot = slots.findIndex(
        (other) =>
          other !== null && sameItem(other, item) && other.count + (count ?? item.count) <= (this.info(item)?.maxStack ?? 1),
      );
    return slot < 0
      ? this.#refuse(itemText("pageFull", { n: page + 1 }))
      : this.move(from, { place, slot: first + slot }, count);
  }

  entered(): void {
    if (!this.#entered) {
      this.#entered = true;
      this.#send(sortHello());
    }
  }

  get sorting(): boolean {
    return this.#now() < this.#sortUntil;
  }

  sort(place: string): boolean {
    if (!this.sorts || this.sorting) return false;
    [this.#sortUntil, this.#moved] = [this.#now() + SORT_WAIT_MS, false];
    this.#send(sortRequest(place));
    this.#emit({ t: "change" });
    return true;
  }

  #sortReply(frame: Frame): void {
    const reply = parseSortReply(frame);
    if (reply?.t === "can") this.sorts = true;
    if (reply && reply.t !== "can") {
      this.#sortUntil = 0;
      if (reply.t === "done") {
        if (this.#moved) this.sorted++;
        else this.#toast(itemText("inOrder"));
      } else
        this.#toast(
          reply.why === "trade"
            ? itemText("sortTrade")
            : reply.why === "shop"
              ? itemText("sortShop")
              : reply.why === "enhance"
                ? itemText("sortEnhance")
                : itemErrorText(reply.why === "far" ? 40 : 125),
        );
    }
  }

  chooseWeapons(set: number): boolean {
    return this.#send(encodeItemOp(this.charId, set));
  }

  use(slot: number): boolean {
    const item = this.bag[slot];
    const info = this.info(item);
    if (!item || !info || !this.stats) return false;
    if (isEquipment(info)) return this.wear(slot);
    if (!isUsable(info)) return this.#refuse(doesNothing(info) ? itemText("doesNothing") : itemErrorText(103));
    if (this.cooldownFraction(item.id) > 0) return this.#refuse(itemText("notReady"));
    const wood = firewoodNeeded(info);
    if (this.countOf(5318010) < wood) return this.#refuse(itemText("eFirewood", { n: wood }));
    if (this.tables.eatMs > 0 && isFood(item.id)) {
      if (this.eating?.code === item.id && this.#now() < this.eating.until) return true;
      this.eating = { code: item.id, until: this.#now() + EAT_MS };
      this.#emit({ t: "eats" });
    }
    const usable = extraUsable as Map<number, (() => number | null | undefined) | undefined>;
    const target = usable.get(item.id)?.() ?? (usable.has(item.id) ? null : 0);
    return target !== null && this.#send(encodeUseItem(this.charId, item.id, slot, this.stats.hp, this.stats.mp, target));
  }

  drop(slot: number, count?: number): boolean {
    const item = this.bag[slot];
    if (!item) return false;
    const ground: ItemSlot = { owner: this.charId, container: Container.ground, slot: 0, item: null };
    this.#laying = { itemId: item.id, until: this.#now() + LAY_MS };
    return this.#send(
      encodeMoveItem(
        this.charId,
        this.#slot({ place: "bag", slot }, { ...item, count: Math.min(item.count, count ?? item.count) }),
        ground,
      ),
    );
  }

  dropMoney(amount: number): boolean {
    if (amount <= 0 || amount > (this.stats?.money ?? 0)) return this.#refuse(itemErrorText(703));
    this.#laying = { itemId: GOLD_ITEM_ID, until: this.#now() + LAY_MS };
    return this.#send(encodeMoveMoney(this.charId, MoneyMove.drop, amount));
  }

  pickUp(objectId: number): boolean {
    const item = this.#ground.get(objectId);
    if (!item) return false;
    if (!this.mayPickUp(item)) return this.#refuse(itemText("notYours"));
    if (!this.#near(objectId, item.position, 25, 175)) return false;
    if (item.itemId === 7e4) return this.#send(encodeMoveMoney(this.charId, MoneyMove.pickUp, objectId));
    const from: ItemSlot = {
      owner: objectId,
      container: Container.ground,
      slot: 0,
      item: makeItem(item.itemId, Math.min(255, item.count)),
    };
    return this.#send(encodeMoveItem(this.charId, from, { owner: this.charId, container: Container.bag, slot: 0, item: null }));
  }

  fits(objectId: number): boolean {
    const item = this.#ground.get(objectId);
    if (!item) return false;
    if (item.itemId === 7e4 || this.bag.includes(null)) return true;
    const made = makeItem(item.itemId, item.count);
    const most = this.info(made)?.maxStack ?? 1;
    return this.bag.some((other) => other !== null && sameItem(other, made) && other.count + item.count <= most);
  }

  pickUpNearest(): boolean {
    const me = this.#host.position?.();
    const mine = [...this.#ground.values()].filter((item) => this.mayPickUp(item));
    if (me)
      mine.sort(
        (a, b) =>
          Math.hypot(a.position.x - me.x, a.position.y - me.y) - Math.hypot(b.position.x - me.x, b.position.y - me.y),
      );
    return mine[0] ? this.pickUp(mine[0].objectId) : false;
  }

  openTrade(objectId: number): boolean {
    const npc = this.#npcs.get(objectId);
    if (!npc || !this.trades(objectId) || !this.#near(objectId, npc.position, 250)) return false;
    if (npc.info.storage) this.#send({ id: ItemMessage.selectTarget, body: encodeEmpty(objectId) });
    this.#setTrade({ kind: npc.info.storage ? "storage" : "shop", npc });
    return true;
  }

  closeTrade(): void {
    if (this.trade) this.#setTrade(null);
  }

  #setTrade(trade: Trade | null): void {
    this.trade = trade;
    this.#emit({ t: "trade", trade });
  }

  stock(): Goods[] {
    const npc = this.trade?.kind === "shop" ? this.trade.npc.info : void 0;
    return (((npc ? this.tables.shops.get(npc.shopId) : void 0) as number[] | undefined) ?? []).flatMap((itemId, index) => {
      const info = this.tables.item(itemId);
      return info && info.price > 0 ? [{ index, info, price: buyPrice(info, 1, this.stats?.tendency, npc) }] : [];
    });
  }

  mostToBuy(info: ItemInfo, price: number): number {
    const { money = 0, weight = 0, maxWeight = 0 } = this.stats ?? {};
    const made = makeItem(info.id);
    const room = this.bag.reduce(
      (sum, item) => sum + (item ? (sameItem(item, made) ? Math.max(0, info.maxStack - item.count) : 0) : info.maxStack),
      0,
    );
    return Math.max(
      0,
      Math.min(
        Math.max(1, room),
        price > 0 ? Math.floor(money / price) : room,
        info.weight > 0 ? Math.floor((maxWeight - weight) / info.weight) : room,
      ),
    );
  }

  buy(index: number, count = 1): boolean {
    const goods = this.stock().find((other) => other.index === index);
    if (!goods || !this.trade) return false;
    if (goods.price * count > (this.stats?.money ?? 0)) return this.#refuse(itemErrorText(57));
    if (count < 1) return this.#refuse(itemErrorText(703));
    if (count > this.mostToBuy(goods.info, goods.price)) return this.#refuse(itemErrorText(135));
    for (let left = count; left > 0; left -= goods.info.maxStack) {
      const from: ItemSlot = {
        owner: this.trade.npc.objectId,
        container: Container.shop,
        slot: index,
        item: makeItem(goods.info.id, Math.min(left, goods.info.maxStack)),
      };
      this.#send(encodeMoveItem(this.charId, from, { owner: this.charId, container: Container.bag, slot: 0, item: null }));
    }
    return true;
  }

  alike(slot: number): number[] {
    const item = this.bag[slot];
    return item ? [slot, ...this.bag.flatMap((other, i) => (other && i !== slot && sameItem(other, item) ? [i] : []))] : [];
  }

  sell(slot: number, count?: number): boolean {
    const item = this.bag[slot];
    const info = this.info(item);
    if (!item || this.trade?.kind !== "shop") return false;
    if (!info || info.price <= 0) return this.#refuse(itemErrorText(130));
    const npcId = this.trade.npc.objectId;
    let left = count ?? item.count;
    for (const i of this.alike(slot)) {
      const pile = this.bag[i]!;
      const n = Math.min(left, pile.count);
      if (n < 1) break;
      left -= n;
      this.#send(
        encodeMoveItem(this.charId, this.#slot({ place: "bag", slot: i }, { ...pile, count: n }), {
          owner: npcId,
          container: Container.shop,
          slot: 0,
          item: null,
        }),
      );
    }
    return true;
  }

  buyBack(index: number): boolean {
    const npcId = this.trade?.npc.objectId ?? 0;
    const sold = this.soldTo(npcId)[index];
    return sold
      ? sold.price > (this.stats?.money ?? 0)
        ? this.#refuse(itemErrorText(57))
        : this.#send(encodeBuyBack(this.charId, npcId, sold.item.id, index))
      : false;
  }

  repair(spot: Spot): boolean {
    return this.trade?.kind !== "shop" || this.#cannotRepair(this.repairCost([spot]))
      ? false
      : this.#send(encodeRepair(this.charId, this.trade.npc.objectId, CONTAINER_OF_PLACE[spot.place], spot.slot));
  }

  repairAll(): boolean {
    return this.trade?.kind !== "shop" || this.#cannotRepair(this.repairCost(this.wornSpots))
      ? false
      : this.#send(encodeRepairAll(this.charId, this.trade.npc.objectId));
  }

  #cannotRepair(cost: number): boolean {
    return cost <= 0
      ? !this.#refuse(itemText("nothingToRepair"))
      : cost > (this.stats?.money ?? 0) && !this.#refuse(itemErrorText(57));
  }

  storeMoney(amount: number): boolean {
    return this.trade?.kind !== "storage" || amount === 0
      ? false
      : amount > (this.stats?.money ?? 0) || -amount > this.storageMoney
        ? this.#refuse(itemErrorText(57))
        : this.#send(encodeMoveMoney(this.charId, MoneyMove.storage, amount));
  }

  learn(skill: SkillInfo): boolean {
    if (!this.stats) return false;
    if (!this.teachers.near("skills")) return this.#refuse(this.teachers.line("skills"));
    const { next, problems } = nextSkillLevel(skill, this.skills, this.stats);
    return !next || problems.length > 0
      ? this.#refuse(
          skillErrorText(
            { maxLevel: 204, class: 24, level: 70, before: 201, points: 205, bookFull: 73 }[problems[0] ?? "maxLevel"],
          ),
        )
      : this.#send(encodeSkillBook(this.charId, next.code, this.stats.skillPoints, this.teachers.who("skills")));
  }

  spendStat(stat: number, count = 1): boolean {
    return !this.stats || this.stats.statPoints < count
      ? this.#refuse(itemText("noPointsLeft"))
      : this.#send(encodeStatPoint(this.charId, this.#serial, stat + 1, count));
  }

  setQuick(slot: number, entry: QuickSlot): boolean {
    if (entry.type === "skill" && this.tables.skill(entry.id)?.passive !== false)
      return this.#refuse(itemText("worksByItself"));
    const info = this.tables.item(entry.id);
    return entry.type === "item" && !(info && isUsable(info))
      ? this.#refuse(itemText("onlyUsable"))
      : this.#send(
          encodeQuick(this.charId, entry.type === "empty" ? QuickOp.remove : QuickOp.assign, {
            ...(entry.type === "empty" ? this.quick[slot]! : entry),
            slot,
          }),
        );
  }

  swapQuick(a: number, b: number): boolean {
    return (
      a !== b &&
      this.#send(encodeQuick(this.charId, QuickOp.swap, { ...this.quick[a]!, slot: a }, { ...this.quick[b]!, slot: b }))
    );
  }

  slideQuick(slot: number): boolean {
    const free = this.quick.slice(0, slot).findIndex((entry) => entry.type === "empty");
    for (let i = free; i > 0; i--)
      this.#send(
        encodeQuick(this.charId, QuickOp.swap, { ...this.quick[i - 1]!, slot: i - 1 }, { type: "empty", id: 0, slot: i }),
      );
    return free >= 0;
  }

  request(frame: Frame): boolean {
    return this.#send(frame);
  }

  say(kind: string, text: string): void {
    this.#emit({ t: "message", kind, text });
  }

  position(): { x: number; y: number } | null {
    return this.#host.position?.() ?? null;
  }

  now(): number {
    return this.#now();
  }

  near(objectId: number, position: { x: number; y: number }, range: number, within = range): boolean {
    return this.#near(objectId, position, range, within);
  }

  from<T>(objectId: number, range: number, run: () => T): T {
    this.#from = { objectId, range };
    try {
      return run();
    } finally {
      this.#from = null;
    }
  }

  #from: { objectId: number; range: number } | null = null;

  #near(objectId: number, position: { x: number; y: number }, range: number, within = range): boolean {
    const me = this.#host.position?.();
    return (
      !me ||
      Math.hypot(position.x - me.x, position.y - me.y) <=
        (this.#from?.objectId === objectId ? Math.max(range, this.#from.range) : range) ||
      (this.#emit({ t: "approach", objectId, position, range, within }), false)
    );
  }

  #slot({ place, slot }: Spot, item: Item | null): ItemSlot {
    return { owner: this.charId, container: CONTAINER_OF_PLACE[place], slot, item };
  }

  #now(): number {
    return this.#host.now?.() ?? performance.now();
  }

  #send(frame: Frame): true {
    this.#host.send(frame);
    return true;
  }

  #refuse(text: string): false {
    this.#toast(text);
    return false;
  }

  #toast(text: string): void {
    this.#emit({ t: "message", kind: "toast", text });
  }

  #log(text: string): void {
    this.#emit({ t: "message", kind: "log", text });
  }

  #emit(event: StoreEvent): void {
    for (const listener of [...this.#listeners]) listener(event);
  }
}
