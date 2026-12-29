import type { Frame } from "@laxelore/protocol/framing.js";
import { dataText } from "../i18n/i18n.js";
import { mountsSetting, mountsText } from "../app/mounts-setting.js";
import { extraUsable } from "../panels/social/card/item-rules.js";
import { rideState } from "../game/rides.js";
import { convertClassQuests } from "../hud/world/protocol.js";

const TAME_FRAME = 310095;
const JSON_AT = 12;

function decodeTame({ id, body }: Frame): TameNews | null {
  if (id !== 310095 || body.byteLength <= JSON_AT) return null;
  try {
    return JSON.parse(new TextDecoder().decode(body.subarray(JSON_AT))) as TameNews;
  } catch {
    return null;
  }
}

const TAME_OPS = { hello: 0, lost: 4 };

function tameMessage(op: keyof typeof TAME_OPS, value = 0): Frame {
  const body = new Uint8Array(24);
  const view = new DataView(body.buffer);
  view.setUint32(0, body.byteLength + 4, true);
  [TAME_OPS[op], value].forEach((v, i) => view.setUint32(JSON_AT + 4 * i, v, true));
  return { id: TAME_FRAME, body };
}

const NONE = new Set<number>();
const TILE = 25;
const PEN_TURN = -0.5;

export interface TameAnimal {
  id: number;
  item: number;
  collar: number;
  level: number;
  wild?: number[];
  percent?: number;
  at: [number, number, number];
}

export interface TameMaster {
  npc: number;
  name: string;
  title: string;
  map: number;
  x: number;
  y: number;
  mount?: number;
  pen?: number[];
  angle?: number;
  look?: number;
}

interface TameItem {
  id: number;
  name: string;
  text: string;
  mount?: number;
  icon: number;
  cooldown?: number;
  cast?: number;
  price?: number;
  level?: number;
  bound?: boolean;
}

interface TameRecipe {
  id: number;
  item: number;
  needs: [number, number][];
  pattern?: number;
}

export interface TameWorld {
  t: "world";
  animals: TameAnimal[];
  masters: TameMaster[];
  items: TameItem[];
  recipes: TameRecipe[];
  health?: number;
  shop?: { id: number; items: unknown };
  drops?: unknown;
}

type TameNews =
  | TameWorld
  | { t: "quests"; quests: unknown[] }
  | { t: "mine"; tamed: number[]; lost: number[]; patterns: number[] }
  | { t: "got"; id: number }
  | { t: "first"; id: number }
  | { t: "lost"; why: string }
  | { t: "refused"; why: string };

class TameModel {
  world: TameWorld | null = null;
  tamed = NONE;
  lost = NONE;
  patterns = NONE;

  get on(): boolean {
    return this.world !== null;
  }

  get animals(): TameAnimal[] {
    return this.world?.animals ?? [];
  }

  get masters(): TameMaster[] {
    return this.world?.masters ?? [];
  }

  take(mine: { tamed: number[]; lost: number[]; patterns: number[] }): void {
    [this.tamed, this.lost, this.patterns] = [mine.tamed, mine.lost, mine.patterns].map((l) => new Set(l)) as [
      Set<number>,
      Set<number>,
      Set<number>,
    ];
  }

  clear(): void {
    this.world = null;
    this.tamed = this.lost = this.patterns = NONE;
  }

  withCollar(collar: number): TameAnimal | undefined {
    return this.animals.find((a) => a.collar === collar);
  }

  from(template: number): TameAnimal | undefined {
    return this.animals.find((a) => a.wild?.includes(template));
  }

  master(mapId: number, mount = 0): TameMaster | undefined {
    const { masters } = this;
    const fits = (m: TameMaster) => !mount || m.mount === mount;
    return masters.find((m) => m.map === mapId && fits(m)) ?? masters.find(fits) ?? masters[0];
  }

  pen(mapId: number): { mount: number; x: number; y: number; facing: number } | null {
    const master = this.masters.find((m) => m.map === mapId && m.mount && m.pen?.length === 2);
    if (!master) return null;
    const [x, y] = master.pen as [number, number];
    return {
      mount: master.mount!,
      x: (x + 0.5) * TILE,
      y: (y + 0.5) * TILE,
      facing: Math.atan2(master.y - y, master.x - x) + PEN_TURN,
    };
  }
}

type Refusal = "have" | "level" | "target" | "strong" | "master";

interface TameTarget {
  template: number;
  hp: number;
  maxHp: number;
  dead?: boolean;
}

function whyNot(
  animal: TameAnimal,
  model: TameModel,
  self: { level: number; atMaster: boolean },
  target: TameTarget | null,
): Refusal | null {
  return model.tamed.has(animal.id)
    ? "have"
    : self.level < animal.level
      ? "level"
      : animal.wild?.length
        ? !target || target.dead || !animal.wild.includes(target.template)
          ? "target"
          : weakEnough(model, target)
            ? null
            : "strong"
        : self.atMaster
          ? null
          : "master";
}

const weakEnough = (model: TameModel, { hp, maxHp }: { hp: number; maxHp: number }): boolean =>
  hp * 100 <= (model.world?.health ?? 100) * maxHp;

const ICON_SHEET = "/ui/icons.webp";
const ICON_MOUNTS = [10090, 10091, 10120, 10121];
const ICON_SIZE = 64;

interface ItemTables {
  item(id: number): { name?: string; needs: Record<string, unknown> } | undefined;
  items: Map<number, unknown>;
  shops: Map<number, unknown>;
  npcs: Map<number, unknown>;
  addSheet(url: string, width: number, height: number): number;
  recipes: { id: number; productId: number; materials: { itemId: number; count: number }[]; fee: number; learnItems: number[]; bit: number }[];
}

function mountIcon(tables: ItemTables, mount: number): number {
  const i = ICON_MOUNTS.indexOf(mount);
  return i < 0 ? -1 : tables.addSheet(ICON_SHEET, ICON_SIZE * ICON_MOUNTS.length, ICON_SIZE) + i;
}

const itemName = ({ id, name }: { id: number; name: string }): string => dataText(`mount.${id}.name`, name);
const masterName = ({ npc, name }: { npc: number; name: string }): string => dataText(`mount.npc.${npc}.name`, name);

const MOUNT_SPEED_EFFECT = 10170;

interface WorldLike {
  addPerson(person: Record<string, unknown>): void;
  addDrops(drops: unknown): void;
  addQuests(quests: unknown[], story: unknown): void;
  model?: { mapId: number; data: { map(id: number): { name: string; areas?: { name: string; rects: number[][] }[] } | undefined } };
}

interface GameData {
  npc(id: number): Record<string, unknown> | undefined;
  turnNpc?: (map: number, npc: number, angle: number) => void;
  monster(id: number): { name: string } | undefined;
}

function applyWorld(world: TameWorld, deps: { items: ItemTables; data: GameData; world: WorldLike | null | undefined }): void {
  const { items } = deps;
  for (const it of world.items) {
    const info = items.item(it.id);
    const percent = world.animals.find((a) => a.id === it.mount)?.percent;
    const icon = it.mount ? mountIcon(items, it.mount) : it.icon;
    if (info)
      items.items.set(it.id, {
        ...info,
        name: itemName(it),
        desc: dataText(`mount.${it.id}.text`, it.text),
        iconMan: icon,
        iconWoman: icon,
        cooldownMs: it.cooldown ?? 0,
        castMs: it.cast ?? 0,
        ...((it.price || it.mount) && { price: it.price ?? 0 }),
        ...(it.level && { needs: { ...info.needs, level: it.level } }),
        ...(it.bound && { maxStack: 1 }),
        ...(percent && { effects: [{ id: MOUNT_SPEED_EFFECT, p0: 0, p1: percent, p2: 0, durationMs: 0 }] }),
      });
  }
  if (world.shop) items.shops.set(world.shop.id, world.shop.items);
  if (world.drops) deps.world?.addDrops(world.drops);
  for (const m of world.masters) {
    const name = masterName(m);
    const title = dataText(`mount.npc.${m.npc}.title`, m.title);
    const npc = deps.data.npc(m.npc);
    if (npc) Object.assign(npc, { name, role: title, ...(m.look && { modelId: m.look }) });
    deps.data.turnNpc?.(m.map, m.npc, m.angle ?? 0);
    if (world.shop)
      items.npcs.set(m.npc, { templateId: m.npc, name, title, storage: false, shopId: world.shop.id, tendency: 0 });
  }
  addMasters(world, deps.world, false);
}

function addMasters(world: TameWorld, place: WorldLike | null | undefined, lost: boolean, known = false): void {
  const services = [...(world.shop ? ["shop"] : []), "craft", ...(lost ? ["mount"] : [])];
  for (const m of world.masters) {
    const person = {
      id: m.npc,
      name: masterName(m),
      title: dataText(`mount.npc.${m.npc}.title`, m.title),
      services,
      greet: Array(9).fill(mountsText(known ? "greetKnown" : "greetNew")),
      map: m.map,
      x: m.x,
      y: m.y,
    };
    place?.addPerson(person);
  }
}

interface CraftStore {
  tables: { recipes: ItemTables["recipes"] };
  own: Set<number>;
}

function applyRecipes(world: TameWorld, craft: CraftStore, known: Set<number>): void {
  const { recipes } = craft.tables;
  for (const { id, item, needs } of world.recipes) {
    const at = recipes.findIndex((r) => r.id === id);
    const has = known.has(id);
    if (has) craft.own.add(id);
    else craft.own.delete(id);
    if (has && at < 0)
      recipes.push({
        id,
        productId: item,
        materials: needs.map(([itemId, count]) => ({ itemId, count })),
        fee: 0,
        learnItems: [],
        bit: -1,
      });
    else if (!has && at >= 0) recipes.splice(at, 1);
  }
}

function applyQuests(quests: unknown[], world: TameWorld, place: WorldLike | null | undefined): void {
  const { quests: list, story } = convertClassQuests(quests as never) as { quests: object[]; story: unknown };
  const names = Object.fromEntries(world.items.filter((it) => !it.mount).map((it) => [it.id, itemName(it)]));
  place?.addQuests(
    list.map((q) => ({ ...q, names })),
    story,
  );
}

const CHECK_MS = 250;
const BUSY_MAP = 40006;
const CROWD = 4;
const CROWD_RANGE = 1000;

const REFUSED_TEXTS: Record<string, Parameters<typeof mountsText>[0]> = {
  level: "rLevel",
  quest: "rQuest",
  items: "rItems",
  far: "rFar",
  owned: "haveIt",
  unknown: "rUnknown",
  busy: "rBusy",
  fight: "rFight",
  health: "rHealth",
  taken: "rTaken",
  none: "rNone",
  place: "rPlace",
  bag: "rBag",
};

interface SimEntity {
  kind: string;
  templateId: number;
  hp: number;
  maxHp: number;
  dead?: boolean;
  pos: { x: number; y: number };
}

export interface TamingOwner {
  send(frame: Frame): void;
  tell(text: string | null): boolean;
  taming(): boolean;
  before(): void;
  world(): WorldLike | null | undefined;
  craft: { store: CraftStore };
  items: {
    store: {
      tables: ItemTables;
      stats: { level?: number } | null | undefined;
      say(kind: string, text: string): void;
      cool(itemId: number): void;
      countOf(id: number): number;
    };
    ui: { update(): void };
  };
  game: {
    ui: { toast(text: string): void };
    data: GameData;
    scene?: unknown;
    intent(i: { t: string }): void;
    sim():
      | { self?: { id: number } | null; entity(id: number): SimEntity | undefined; entities(): Iterable<SimEntity> }
      | null
      | undefined;
  };
}

export class Taming {
  o: TamingOwner;
  model = new TameModel();
  #target: number | null = null;
  #weakTold: number | null = null;
  #riding = 0;
  #nextCheck = 0;
  #crowded = false;
  #toPrepare: number[] = [];
  #penKey = "";
  #unstand: (() => void) | null = null;
  #later: (() => void)[] = [];

  constructor(o: TamingOwner) {
    this.o = o;
  }

  entered(): void {
    this.o.send(tameMessage("hello"));
  }

  begin(): void {
    this.model.clear();
    this.#standYoung();
    extraUsable.clear();
    this.#later.length = this.#toPrepare.length = 0;
    [this.#target, this.#weakTold, this.#riding, this.#crowded] = [null, null, 0, false];
    this.o.tell(null);
    mountsSetting.offered = false;
    rideState.hide = rideState.mine = rideState.told = null;
  }

  receive(frame: Frame): void {
    const news = decodeTame(frame);
    const { model } = this;
    const { toast } = this.o.game.ui;
    if (!news) return;
    switch (news.t) {
      case "world":
        model.world = news;
        this.#applyWorld();
        break;
      case "quests":
        if (model.world) applyQuests(news.quests, model.world, this.o.world());
        break;
      case "mine":
        if (!model.world) break;
        model.take(news);
        applyRecipes(model.world, this.o.craft.store, model.patterns);
        addMasters(model.world, this.o.world(), model.lost.size > 0, model.tamed.size > 0);
        if (model.tamed.size > 0) this.o.tell(null);
        this.#toPrepare = [...model.tamed];
        this.o.items.ui.update();
        break;
      case "got": {
        const name = this.#monsterName(news.id);
        this.#whenFree(() => toast(mountsText("got", { name })));
        break;
      }
      case "first": {
        const master = model.master(this.#mapId, news.id);
        const hint = master && mountsText("hint", { place: this.#placeName(master.map, master.x, master.y) });
        if (hint && !this.o.tell(hint)) toast(hint);
        break;
      }
      case "lost":
        if (news.why !== "thrown") this.#whenFree(() => toast(mountsText("collarBack")));
        break;
      case "refused":
        toast(mountsText(Object.hasOwn(REFUSED_TEXTS, news.why) ? REFUSED_TEXTS[news.why]! : "rOther"));
    }
  }

  #applyWorld(): void {
    const world = this.model.world!;
    const { store, ui } = this.o.items;
    applyWorld(world, { items: store.tables, data: this.o.game.data, world: this.o.world() });
    extraUsable.clear();
    for (const { item, collar } of world.animals) {
      extraUsable.set(item, () => (this.o.taming() ? null : this.#mount()));
      extraUsable.set(collar, () => this.#useCollar(collar));
    }
    for (const { id, pattern } of world.recipes)
      if (pattern)
        extraUsable.set(pattern, () =>
          this.model.patterns.has(id) ? (this.o.game.ui.toast(mountsText("knowIt")), null) : 0,
        );
    mountsSetting.offered = true;
    rideState.hide = (id: number) => mountsSetting.on && this.#crowded && id !== this.o.game.sim()?.self?.id;
    rideState.told = (text: unknown) => {
      store.say("log", text as string);
    };
    rideState.mine = (mount: number) => {
      if (mount === 0 && this.#riding !== 0) for (const { item } of world.animals) store.cool(item);
      this.#riding = mount;
      ui.update();
    };
    ui.update();
  }

  #whenFree(run: () => void): void {
    if (this.o.taming()) this.#later.push(run);
    else run();
  }

  #mount(): number {
    this.o.before();
    if (this.#riding === 0) this.o.game.intent({ t: "stop" });
    return 0;
  }

  askBack(): void {
    for (const collar of this.model.lost) this.o.send(tameMessage("lost", collar));
  }

  get #mapId(): number {
    return this.o.world()?.model?.mapId ?? 0;
  }

  #monsterName(id: number): string {
    return this.o.game.data.monster(id)?.name ?? "";
  }

  #self(): SimEntity | undefined {
    const sim = this.o.game.sim();
    const id = sim?.self?.id;
    return id === undefined ? undefined : sim!.entity(id);
  }

  #placeName(mapId: number, x: number, y: number): string {
    const map = this.o.world()?.model?.data.map(mapId);
    const area = map?.areas?.find((a) => a.rects.some(([x1, y1, x2, y2]) => x >= x1! && x <= x2! && y >= y1! && y <= y2!));
    return area ? `${area.name}, ${map!.name}` : (map?.name ?? "");
  }

  #atMaster(animalId: number): boolean {
    const self = this.#self();
    const sim = this.o.game.sim();
    const npcs = this.model.masters.filter((m) => !m.mount || m.mount === animalId).map((m) => m.npc);
    if (self && sim) {
      for (const e of sim.entities())
        if (e.kind === "npc" && npcs.includes(e.templateId) && Math.hypot(e.pos.x - self.pos.x, e.pos.y - self.pos.y) <= 250)
          return true;
    }
    return false;
  }

  targetChanged(id: number | null): void {
    this.#target = id;
    this.#weakTold = null;
  }

  #targetMonster(): TameTarget | null {
    const e = this.#target === null ? undefined : this.o.game.sim()?.entity(this.#target);
    return e?.kind === "monster" ? { template: e.templateId, hp: e.hp, maxHp: e.maxHp, dead: e.dead } : null;
  }

  #whyNot(animal: TameAnimal): Refusal | null {
    return whyNot(
      animal,
      this.model,
      { level: this.o.items.store.stats?.level ?? 0, atMaster: this.#atMaster(animal.id) },
      this.#targetMonster(),
    );
  }

  #useCollar(collar: number): number | null {
    const animal = this.model.withCollar(collar);
    if (!animal || this.o.taming()) return null;
    const texts: Record<Refusal, () => string> = {
      have: () => mountsText("haveIt"),
      level: () => mountsText("rLevel"),
      master: () => mountsText("atMaster", { place: this.#placeName(...animal.at) }),
      target: () => mountsText("targetFirst", { name: this.#monsterName(animal.id) }),
      strong: () => mountsText("tooStrong", { n: this.model.world?.health ?? 100 }),
    };
    const why = this.#whyNot(animal);
    if (why) {
      this.o.game.ui.toast(texts[why]());
      return null;
    }
    this.#mount();
    return animal.wild?.length ? (this.#target ?? 0) : 0;
  }

  #tellWeak(): void {
    const target = this.#targetMonster();
    const animal = target && this.model.from(target.template);
    const { store } = this.o.items;
    if (
      animal &&
      target &&
      this.#weakTold !== this.#target &&
      !this.o.taming() &&
      weakEnough(this.model, target) &&
      store.countOf(animal.collar) !== 0 &&
      !this.#whyNot(animal)
    ) {
      this.#weakTold = this.#target;
      this.o.game.ui.toast(
        mountsText("weakNow", {
          name: this.#monsterName(animal.id),
          collar: store.tables.item(animal.collar)?.name ?? "",
        }),
      );
    }
  }

  #standYoung(): void {
    const pen = this.model.pen(this.#mapId);
    const key = pen ? `${this.#mapId} ${pen.mount} ${pen.x} ${pen.y}` : "";
    const { scene } = this.o.game;
    const { parts } = rideState as { parts: unknown };
    if (key === this.#penKey || (key && !(scene && parts))) return;
    this.#penKey = key;
    this.#unstand?.();
    this.#unstand = null;
    if (pen)
      import("../characters/young.js").then(
        ({ standYoung }) => {
          if (this.#penKey === key)
            this.#unstand = standYoung(
              scene as never,
              parts as never,
              pen,
              () => this.#self()?.pos ?? null,
              () => this.o.taming(),
            );
        },
        (error: unknown) => console.warn("no young animal", error),
      );
  }

  frame(now: number): void {
    if (now < this.#nextCheck) return;
    this.#nextCheck = now + CHECK_MS;
    if (!this.model.on) return;
    this.#standYoung();
    if (!this.o.taming()) for (const run of this.#later.splice(0)) run();
    const ride = rideState.now as { prepare(id: number): void } | null;
    if (ride) for (const id of this.#toPrepare.splice(0)) ride.prepare(id);
    this.#tellWeak();
    if (!mountsSetting.on) return;
    const self = this.#self();
    const sim = this.o.game.sim();
    if (!self || !sim) return;
    let near = 0;
    for (const e of sim.entities())
      if (e.kind === "npc" && Math.hypot(e.pos.x - self.pos.x, e.pos.y - self.pos.y) < CROWD_RANGE) near++;
    this.#crowded = this.#mapId === BUSY_MAP || near >= CROWD;
  }
}
