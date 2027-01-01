import { addToMaps, loadCustomMaps, loadMapAdditions } from "../../data/game-data.js";
import { fetchTexts, pair } from "../../i18n/i18n.js";
import { encodeQuestGo } from "@laxelore/protocol/quest-go.js";
import { encodeMove } from "@laxelore/protocol/wire.js";
import type {
  Bearing,
  Exit,
  GateWays,
  Guide,
  GuideContext,
  Guiding,
  ItemIcon,
  MarketArea,
  PartyMate,
  SelfSpot,
  WorldActions,
  WorldMark,
  WorldTexts,
} from "./context.js";
import { MARKET_KEEPER_ID, createWorldData, keeperGreetings } from "./data.js";
import type { MapGate, QuestDef, WorldCoreJson } from "./data.js";
import { GuideMemory } from "./guide-memory.js";
import { bearingTo, guideHint, isFar, planGuide } from "./guide.js";
import { MARKER_EFFECTS, WorldModel, refusalText } from "./model.js";
import type { Goal, MarkerState, WorldEvent, WorldNpc } from "./model.js";
import {
  WarpType,
  abandonQuestMessage,
  acceptQuestMessage,
  completeQuestMessage,
  decodeWorldMessage,
  defaultPointMessage,
  readClassQuests,
  releaseTargetMessage,
  removePointMessage,
  savePointMessage,
  selectTargetMessage,
  travelMessage,
  warpToPointMessage,
} from "./protocol.js";
import { localizeTexts, worldText } from "./texts.js";
import { WorldUi } from "./world-ui.js";
import type { WorldToggle } from "./world-ui.js";

export interface WorldEntity {
  id: number;
  isSelf?: boolean;
  dead?: boolean;
  hidden?: boolean;
  kind: string;
  facing: number;
  pos: { x: number; y: number };
}

export interface WorldOptions {
  send(id: number, body: Uint8Array): void;
  entities(): Iterable<WorldEntity>;
  base?: string;
  hasMap?(mapId: number): boolean;
  itemIcon?(itemId: number): ItemIcon | null;
  keys?: boolean;
  stays?(): boolean;
  gates?(): GateWays | null | undefined;
  marketKeeper?(): { mapId: number; x: number; y: number } | null;
  resets?(): { kind: string; label: string }[];
  marks?(): WorldMark[];
  party?(): PartyMate[];
  marketArea?(): MarketArea | null;
  hour?(): number | null;
  walkable?(x: number, y: number): boolean;
  monsterLevel?(templateId: number): number | undefined;
  project?(objectId: number): { x: number; y: number; above?: number; scale?: number } | null | undefined;
  cameraYaw?(): number;
  /** The quest auto-run walks for, or 0. */
  running?(): number;
  /** Begins auto-run for the quest; 0 ends it. */
  run?(questId: number): void;
}

export type WorldEmit =
  | { t: "text"; text: string; toast: boolean }
  | { t: "walkTo"; x: number; y: number; npcId: number }
  | { t: "service"; service: string; npcId: number; templateId: number; name: string }
  | { t: "reset"; kind: string; npcId: number }
  | { t: "promoted"; classId: number; className: string }
  | { t: "mapUnavailable"; mapId: number }
  | { t: "markers" }
  /** The player has been told why. */
  | { t: "travelRefused" }
  | { t: "leave" };

export interface WorldPerson {
  id: number;
  name: string;
  title: string;
  services?: string[];
  map: number;
  x: number;
  y: number;
  icon?: number;
  greet: string[];
}

export type WorldMarker = WorldNpc & { state: MarkerState; effectId: number };

export interface World {
  ready: Promise<void>;
  receive(packet: { id: number; body: Uint8Array }): void;
  addQuests(quests: QuestDef[], story: Record<string, string[]>): void;
  addPerson(person: WorldPerson): void;
  addDrops(drops: [monsterId: number, items: number[]][]): void;
  stopTalking(): void;
  mount(root: HTMLElement): void;
  unmount(): void;
  update(): void;
  talkTo(objectId: number): boolean;
  toggle(what: WorldToggle): void;
  cancel(): boolean;
  readonly isOpen: boolean;
  markers(): WorldMarker[];
  readonly talkingTo: number | null;
  /** The guide of the quest the player follows. */
  readonly guide: Guide | null;
  hint(): string;
  /** Talks with the nearest person of this template; false when nobody is in sight. */
  talkToNpc(npcId: number): boolean;
  /** Opens the captain's window at this destination; paying is left to the player. */
  offerShip(way: Exit): boolean;
  readonly shipOffered: boolean;
  /** The player asked for a journey and the server has not answered yet. */
  readonly travelling: boolean;
  on(listener: (event: WorldEmit) => void): () => void;
  readonly model: WorldModel;
  readonly el: HTMLElement;
  readonly windows: WorldUi["windows"];
  readonly modal: boolean;
}

export type WorldCore = WorldCoreJson;

const TALK_DISTANCE = 5;
const GUIDE_EVERY_MS = 50;
const MOVE_OPCODE = 33600;
/** World units a second; the server refuses a walk faster than the base speed (65 in its combat/stats.ts). */
const WALK_SPEED = 160;
const TRAVEL_ERROR_MS = 4e3;

async function fetchJson<T>(url: string): Promise<T> {
  const response = await fetch(url);
  if (!response.ok) throw Error(`${url}: ${response.status}`);
  return response.json() as Promise<T>;
}

const coreCache = new Map<string, Promise<WorldCore>>();

export function loadWorldCore(base = "/data/world/"): Promise<WorldCore> {
  let load = coreCache.get(base);
  if (!load) {
    load = Promise.all([fetchJson<WorldCore>(`${base}core.json`), loadCustomMaps(), loadMapAdditions(), fetchTexts("names"), fetchTexts("items")]).then(
      ([core, customMaps, added]) => ({ ...core, maps: addToMaps({ ...core.maps, ...customMaps }, added) }),
    );
    coreCache.set(base, load);
    load.catch(() => coreCache.delete(base));
  }
  return load;
}

export function createWorld(options: WorldOptions): World {
  const { base = "/data/world/", hasMap = () => true, itemIcon = () => null, keys = true } = options;
  const listeners = new Set<(event: WorldEmit) => void>();
  const memory = new GuideMemory(
    (function () {
      try {
        return localStorage;
      } catch {
        return null;
      }
    })(),
  );
  const emit = (event: WorldEmit): void => {
    for (const listener of [...listeners]) listener(event);
  };
  const say = (text: string, toast = false): void => emit({ t: "text", text, toast });
  const send = (msg: { id: number; body: Uint8Array }): void => options.send(msg.id, msg.body);
  const pending: { id: number; body: Uint8Array }[] = [];
  const extra: { quests: QuestDef[]; story: Record<string, string[]> } = { quests: [], story: {} };
  const people: WorldPerson[] = [];
  const drops: [number, number[]][] = [];
  const greets: Record<string, string[]> = {};
  let model!: WorldModel;
  let ui!: WorldUi;
  let root: HTMLElement | null = null;
  let texts: Promise<WorldTexts> | null = null;
  let talking: WorldNpc | null = null;
  let walking: WorldNpc | null = null;
  let travelAt = 0;
  let byScroll = false;
  let previousMap = 0;
  let guidedAt = 0;
  let ranFor = 0;
  let markersKey = "";
  let markers: WorldMarker[] = [];
  let walkedTo = { x: 0, y: 0 };
  let moveTimer: ReturnType<typeof setTimeout> | undefined;
  let lastTile: { tileX: number; tileY: number } | null = null;

  const travelling = (): boolean => travelAt > 0 && performance.now() - travelAt < TRAVEL_ERROR_MS;

  const me = (): SelfSpot | null => {
    for (const entity of options.entities()) {
      if (entity.isSelf) return { x: entity.pos.x / 25, y: entity.pos.y / 25, facing: entity.facing };
    }
    return null;
  };

  function* others(): Generator<{ x: number; y: number; kind: string; id: number }> {
    for (const entity of options.entities()) {
      if (entity.isSelf || entity.dead || entity.hidden || (entity.kind !== "monster" && entity.kind !== "player")) continue;
      yield { x: entity.pos.x / 25, y: entity.pos.y / 25, kind: entity.kind, id: entity.id };
    }
  }

  function sync(): void {
    for (const entity of options.entities()) if (entity.kind === "npc") model.moved(entity.id, entity.pos.x, entity.pos.y);
    for (const marker of markers) {
      const npc = model.npcs.get(marker.objectId);
      if (npc) {
        marker.x = npc.x;
        marker.y = npc.y;
      }
    }
    if (walking && Math.hypot(walking.x - walkedTo.x, walking.y - walkedTo.y) > 25) walkTo(walking);
  }

  function walkTo(npc: WorldNpc): void {
    walking = npc;
    walkedTo = { x: npc.x, y: npc.y };
    emit({ t: "walkTo", x: npc.x, y: npc.y, npcId: npc.objectId });
  }

  const distanceTo = (npc: WorldNpc): number => {
    const self = me();
    return self ? Math.hypot(self.x - npc.x / 25, self.y - npc.y / 25) : 0;
  };

  function stopTalking(): void {
    walking = null;
    if (talking) {
      send(releaseTargetMessage(talking.objectId));
      endTalk();
    }
  }

  function endTalk(): void {
    talking = null;
    ui.dialogue.close();
    ui.travel.close();
  }

  function talk(npc: WorldNpc): void {
    if (talking && talking.objectId !== npc.objectId) send(releaseTargetMessage(talking.objectId));
    walking = null;
    talking = npc;
    send(selectTargetMessage(npc.objectId));
    ui.talk(npc);
  }

  const act: WorldActions = {
    accept: (quest, npcTemplate) => send(acceptQuestMessage(npcTemplate, quest.id)),
    complete: (quest, npcTemplate, choice) => send(completeQuestMessage(model.self.serial, npcTemplate, quest.id, choice)),
    abandon: (quest) => send(abandonQuestMessage(model.self.serial, quest.id)),
    service(service) {
      const npc = talking;
      if (!npc) return;
      if (service === "travel") {
        const portal = model.portalOf(npc.templateId);
        if (!portal) {
          say(worldText("noShip"), true);
          return;
        }
        ui.dialogue.close();
        ui.travel.open(portal);
      } else {
        if (service === "mount" || service === "post") stopTalking();
        else endTalk();
        emit({ t: "service", service, npcId: npc.objectId, templateId: npc.templateId, name: model.data.npc(npc.templateId)?.name ?? "" });
      }
    },
    reset(kind) {
      const npc = talking;
      if (npc) {
        endTalk();
        emit({ t: "reset", kind, npcId: npc.objectId });
      }
    },
    travel: (from, to) => {
      if (options.stays?.()) return;
      travelAt = performance.now();
      byScroll = false;
      send(travelMessage(model.self.charId, model.self.serial, from, to));
    },
    savePoint(name) {
      const self = me();
      if (self) {
        send(savePointMessage(model.self.charId, { mapId: model.mapId, tileX: Math.floor(self.x), tileY: Math.floor(self.y), name }));
      }
    },
    removePoint: (slot) => send(removePointMessage(model.self.charId, slot)),
    warpToPoint: (slot) => {
      if (options.stays?.()) return;
      travelAt = performance.now();
      byScroll = true;
      send(warpToPointMessage(model.self.charId, slot));
    },
    defaultPoint: (slot) => send(defaultPointMessage(model.self.charId, slot)),
    wayBack: function () {
      const target = wayBackTarget();
      if (!target) return;
      if (target.gate) {
        const [x0, y0, x1, y1] = target.gate.rect;
        const clamp = (v: number, min: number, max: number): number => Math.min(max, Math.max(min, v));
        stepTo({ x: clamp(lastTile?.tileX ?? x0, x0, x1), y: clamp(lastTile?.tileY ?? y0, y0, y1) }, () => undefined);
        return;
      }
      const at = model.npcPlace(target.npc);
      if (at) stepTo({ x: at[0], y: at[1] }, () => act.travel(target.from, target.to));
    },
    leave: () => emit({ t: "leave" }),
  };

  type WayBack = { map: number; gate: MapGate } | { map: number; gate: null; npc: number; from: number; to: number };

  function wayBackTarget(): WayBack | null {
    const ways: WayBack[] = [
      ...(model.map?.gates ?? []).map((gate) => ({ map: gate.to, gate })),
      ...model.data.portals
        .filter((portal) => portal.map === model.mapId)
        .flatMap((portal) =>
          model.destinations(portal).map((d) => ({ map: d.portal.map, gate: null, npc: portal.npc, from: portal.id, to: d.portal.id })),
        ),
    ].filter((way) => hasMap(way.map));
    return ways.find((way) => way.map === previousMap) ?? ways[0] ?? null;
  }

  function stepTo(tile: { x: number; y: number }, then: () => void): void {
    const from = lastTile ?? { tileX: Math.floor(tile.x), tileY: Math.floor(tile.y) };
    const objectId = model.self.charId;
    const current = { x: (from.tileX + 0.5) * 25, y: (from.tileY + 0.5) * 25, z: 0 };
    const destination = { x: (tile.x + 0.5) * 25, y: (tile.y + 0.5) * 25, z: 0 };
    const length = Math.hypot(destination.x - current.x, destination.y - current.y);
    const safe = length || 1;
    const directionX = (destination.x - current.x) / safe;
    const directionY = (destination.y - current.y) / safe;
    options.send(MOVE_OPCODE, encodeMove({ objectId, destination, current, directionX, directionY }));
    clearTimeout(moveTimer);
    moveTimer = setTimeout(
      () => {
        options.send(MOVE_OPCODE, encodeMove({ objectId, destination, current: destination, directionX, directionY }));
        lastTile = { tileX: Math.floor(tile.x), tileY: Math.floor(tile.y) };
        then();
      },
      (length / WALK_SPEED) * 1e3,
    );
  }

  let guide: Guide | null = null;
  let bearing: Bearing | null = null;
  const guideContext = (): GuideContext => ({ model, hasMap, gates: options.gates?.(), me: me() });
  const guidedQuest = (): QuestDef | null =>
    model.data.quests.get(memory.among([...model.active.keys()].filter((id) => ui.tracker.isTracked(id)))) ?? null;

  function updateGuide(): void {
    const quest = guidedQuest();
    const self = me();
    const previous = guide?.quest === quest ? bearing?.aim : undefined;
    guide = quest && planGuide(guideContext(), quest);
    bearing = guide && self && bearingTo(guide.aims, self, previous);
  }

  const guiding: Guiding = {
    get guide() {
      return guide;
    },
    get bearing() {
      return bearing;
    },
    get quest() {
      return guidedQuest();
    },
    get last() {
      guidedQuest();
      return memory.last;
    },
    follow(questId) {
      if (questId) memory.choose(questId);
      else memory.off();
      updateGuide();
      ui.refresh();
    },
    of: (quest) => planGuide(guideContext(), quest),
    hint: () => (guide ? guideHint(model, guide, bearing) : ""),
    get running() {
      return options.running?.() ?? 0;
    },
    run(questId) {
      if (guiding.running === questId) {
        options.run?.(0);
        return;
      }
      ui.tracker.show(questId);
      guiding.follow(questId);
      options.run?.(questId);
      // It sets out on foot all the same: that is what is left when the server refuses or knows no place.
      const self = me();
      if (guide && self && isFar(guide, model.mapId, self)) send(encodeQuestGo(questId));
    },
  };

  const nearestNpc = (npcId: number): WorldNpc | undefined =>
    [...model.npcs.values()].filter((npc) => npc.templateId === npcId).sort((a, b) => distanceTo(a) - distanceTo(b))[0];

  const goalToast = (goal: Goal): string => `${goal.label} (${pair(String(goal.have), String(goal.need), "/")})`.replace(/<[^>]*>/g, "");

  function handle(event: WorldEvent): void {
    switch (event.t) {
      case "progress":
        ui.tracker.progressed(event.quest.id);
        for (const goal of event.goals) say(goalToast(goal), true);
        if (event.done) {
          say(
            worldText(event.quest.start === event.quest.end ? "completedReturn" : "completedGo", {
              quest: event.quest.title,
              npc: model.data.npc(event.quest.end)?.name ?? worldText("theClient"),
            }),
          );
        }
        break;
      case "accepted":
        memory.accepted(event.quest.id);
        say(worldText("acceptedQuest", { quest: event.quest.title }), true);
        ui.tracker.progressed(event.quest.id);
        ui.dialogue.accepted();
        break;
      case "handedIn":
        say(worldText("completedQuest", { quest: event.quest.title }), true);
        ui.dialogue.handedIn(event.quest);
        break;
      case "abandoned":
        say(worldText("abandonedQuest", { quest: event.quest.title }), true);
        break;
      case "offer":
        ui.offered(event.quest);
        break;
      case "refused":
        say(refusalText(event.result), true);
        ui.dialogue.failed();
        break;
      case "pointFailed":
        say(refusalText(event.result), true);
        break;
      case "error":
        if (travelling()) {
          travelAt = 0;
          say(byScroll && event.code === 101 ? worldText("noTeleportScroll") : refusalText(event.code), true);
          ui.travel.changed();
          ui.stillClosed();
          emit({ t: "travelRefused" });
        }
        break;
      case "promoted": {
        const className = model.data.classes[event.classId] ?? "";
        ui.promoted(event.classId);
        say(worldText("promotedTo", { class: className }));
        emit({ t: "promoted", classId: event.classId, className });
        break;
      }
      case "died":
        stopTalking();
        break;
      case "mapChange":
        clearTimeout(moveTimer);
        talking = walking = null;
        travelAt = 0;
        lastTile = event;
        if (event.walked) {
          ui.walkedOn();
          break;
        }
        ui.closeAll();
        if (hasMap(event.mapId)) say(worldText("movingTo", { map: model.mapName(event.mapId) }));
        else {
          ui.unavailable(event.mapId, wayBackTarget() !== null);
          emit({ t: "mapUnavailable", mapId: event.mapId });
        }
        break;
      case "npcs":
        if (talking && !model.npcs.has(talking.objectId)) endTalk();
    }
  }

  function receive(packet: { id: number; body: Uint8Array }): void {
    if (!model) {
      pending.push(packet);
      return;
    }
    const classQuests = readClassQuests(packet);
    if (classQuests) {
      addQuests(classQuests.quests, classQuests.story);
      return;
    }
    const msg = decodeWorldMessage(packet);
    if (!msg) return;
    if (msg.t === "warp" && msg.type !== WarpType.loaded) previousMap = model.mapId;
    const events = model.apply(msg);
    if (msg.t === "init") memory.begin(model.self.name);
    for (const event of events) handle(event);
    if (events.some((event) => event.t !== "npcs" && event.t !== "error")) {
      updateGuide();
      ui.refresh();
    }
    updateMarkers();
  }

  function updateMarkers(): void {
    markers = [...model.npcs.values()].flatMap((npc) => {
      const state = model.markerOf(npc.templateId);
      return state ? [{ ...npc, state, effectId: MARKER_EFFECTS[state] }] : [];
    });
    const key = markers.map((marker) => `${marker.objectId}${marker.state}`).join();
    if (key !== markersKey) {
      markersKey = key;
      emit({ t: "markers" });
    }
  }

  const settle = ({ id, name, title, services, map, x, y, icon }: WorldPerson): void =>
    model.data.settle(id, { name, title, services, ...(icon && { icon }) }, map, x, y);

  function addQuests(quests: QuestDef[], story: Record<string, string[]>): void {
    extra.quests.push(...quests);
    Object.assign(extra.story, story);
    if (model) model.data.add(quests);
  }

  return {
    ready: loadWorldCore(base).then((core) => {
      model = new WorldModel(createWorldData(core));
      people.forEach(settle);
      for (const [monsterId, items] of drops) model.data.leave(monsterId, items);
      model.data.add(extra.quests);
      model.keeper = () => options.marketKeeper?.() ?? null;
      ui = new WorldUi(
        {
          model,
          act,
          me,
          others,
          guiding,
          resets: () => options.resets?.() ?? [],
          marks: () => options.marks?.() ?? [],
          party: () => (options.party?.() ?? []).map((mate) => ({ ...mate, x: mate.x / 25, y: mate.y / 25 })),
          marketArea: () => options.marketArea?.() ?? null,
          hour: () => options.hour?.() ?? null,
          walkable: (x, y) => options.walkable?.((x + 0.5) * 25, (y + 0.5) * 25) ?? true,
          monsterLevel: (templateId) => options.monsterLevel?.(templateId),
          itemIcon,
          hasMap,
          mapPicture: (mapId) => `${base}maps/${mapId}.webp`,
          texts: () =>
            (texts ??= fetchJson<WorldTexts>(`${base}texts.json`)
              .then(async (json) => (await fetchTexts("story"), { ...localizeTexts({ ...json, story: { ...json.story, ...extra.story } }) }))
              .then((localized) => ({ ...localized, greet: { ...localized.greet, [MARKET_KEEPER_ID]: keeperGreetings(), ...greets } }))
              .catch((error: unknown) => {
                texts = null;
                throw error;
              })),
        },
        stopTalking,
        keys,
      );
      if (root) ui.mount(root);
      for (const packet of pending.splice(0)) receive(packet);
    }),
    receive,
    addQuests,
    addPerson: function (person) {
      const at = people.findIndex((p) => p.id === person.id);
      if (at < 0) people.push(person);
      else people[at] = person;
      greets[person.id] = person.greet;
      texts?.then(
        (loaded) => {
          loaded.greet[person.id] = person.greet;
        },
        () => undefined,
      );
      if (model) settle(person);
    },
    addDrops: function (list) {
      drops.push(...list);
      if (model) for (const [monsterId, items] of list) model.data.leave(monsterId, items);
    },
    stopTalking: () => {
      if (model) stopTalking();
    },
    mount(node) {
      root = node;
      if (model) ui.mount(node);
    },
    unmount() {
      root = null;
      clearTimeout(moveTimer);
      if (model) ui.unmount();
    },
    update() {
      if (!model) return;
      sync();
      if (walking && distanceTo(walking) <= TALK_DISTANCE) talk(walking);
      if (talking && distanceTo(talking) > 12) stopTalking();
      if (options.project) ui.drawMarkers(markers, options.project);
      const now = performance.now();
      if (now - guidedAt >= GUIDE_EVERY_MS) {
        guidedAt = now;
        updateGuide();
        ui.frame();
      } else if (ui.minimap.turning) ui.minimap.draw();
      ui.tracker.turn(options.cameraYaw?.() ?? Math.PI / 2);
      if (ranFor !== guiding.running) {
        ranFor = guiding.running;
        ui.refresh();
      }
    },
    get guide() {
      return guide;
    },
    hint: guiding.hint,
    talkToNpc(npcId) {
      const npc = nearestNpc(npcId);
      return npc !== undefined && this.talkTo(npc.objectId);
    },
    offerShip(way) {
      const npc = way.npc === undefined ? undefined : nearestNpc(way.npc);
      const portal = npc && model.portalOf(npc.templateId);
      if (!portal || distanceTo(npc) > TALK_DISTANCE) return false;
      talk(npc);
      ui.dialogue.close();
      ui.travel.open(portal, way.to);
      return true;
    },
    get shipOffered() {
      return !!model && ui.travel.window.isOpen;
    },
    get travelling() {
      return travelling();
    },
    talkTo(objectId) {
      const npc = model?.npcs.get(objectId);
      if (!npc || model.self.dead) return false;
      if (distanceTo(npc) <= TALK_DISTANCE) {
        if (talking?.objectId !== objectId) talk(npc);
        return true;
      }
      stopTalking();
      walkTo(npc);
      return true;
    },
    toggle: (what) => {
      if (model && !ui.toggle(what)) say(worldText("noMap"), true);
    },
    cancel: () => !!model && ui.cancel(),
    get isOpen() {
      return !!model && ui.isOpen;
    },
    markers: () => markers,
    get talkingTo() {
      return talking?.objectId ?? null;
    },
    on(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    get model() {
      return model;
    },
    get el() {
      return ui.el;
    },
    get windows() {
      return ui.windows;
    },
    get modal() {
      return !!model && ui.modal;
    },
  };
}
