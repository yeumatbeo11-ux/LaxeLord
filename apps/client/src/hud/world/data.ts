import { dataText } from "../../i18n/i18n.js";
import { ownMonster } from "../../data/own.js";
import { classNames } from "../../ui/classes.js";
import { localizeQuest, worldText } from "./texts.js";
import type { Portal } from "./context.js";

export const QuestWhat = {
  talk: 1e3,
  kill: 1400,
  killAll: 1500,
  collect: 1600,
  combo: 4002,
  gauge: 4003,
  skill: 4007,
  tame: 4910,
} as const;

export interface QuestReward {
  exp?: number;
  money?: number;
  items?: [itemId: number, count: number][];
  pick?: [itemId: number, count: number][];
  pickStep?: number;
  promotes?: boolean | number;
}

export interface QuestDef {
  id: number;
  title: string;
  goal: string;
  start: number;
  end: number;
  level: number;
  what?: number;
  need?: [id: number, count: number][];
  bring?: [itemId: number, count: number][];
  reward: QuestReward;
  class?: number;
  after?: number;
  next?: number;
  names?: Record<number, string>;
  [key: string]: unknown;
}

export interface NpcDef {
  name: string;
  title: string;
  level: number;
  icon: number;
  services?: string[];
  quests?: number[];
  [key: string]: unknown;
}

export interface MapArea {
  name: string;
  rects: [number, number, number, number][];
  [key: string]: unknown;
}

export interface MapGate {
  rect: [number, number, number, number];
  to: number;
  at: [number, number];
  [key: string]: unknown;
}

export interface MapDef {
  name: string;
  rect: [x0: number, y0: number, x1: number, y1: number];
  gates: MapGate[];
  size: [width: number, height: number];
  npcs: [npcId: number, x: number, y: number][];
  areas?: MapArea[];
  spawns?: Record<string, [x: number, y: number, r?: number][]>;
  [key: string]: unknown;
}

export interface WorldCoreJson {
  quests: QuestDef[];
  npcs: Record<string, NpcDef>;
  maps: Record<string, MapDef>;
  monsters: Record<string, string>;
  items: Record<string, string>;
  drops: Record<string, number[]>;
  portals: Portal[];
  [key: string]: unknown;
}

export interface WorldData {
  quests: Map<number, QuestDef>;
  portals: Portal[];
  classes: readonly string[];
  mapIds: number[];
  npc(id: number): NpcDef | undefined;
  map(id: number): MapDef | undefined;
  monsterName(id: number): string;
  itemName(id: number): string;
  add(quests: QuestDef[]): void;
  leave(monsterId: number, items: number[]): void;
  settle(npcId: number, info: Partial<NpcDef>, mapId: number, x: number, y: number): void;
  hunted(what: number, id: number): number[];
}

export const MARKET_KEEPER_ID = 42143;

export const marketKeeper = (): NpcDef => ({
  name: dataText(`npc.${MARKET_KEEPER_ID}.name`, "Esty"),
  title: worldText("keeperTitle"),
  level: 30,
  icon: 4,
  services: ["market"],
});

export const keeperGreetings = (): string[] => Array<string>(9).fill(worldText("keeperGreeting"));

export function createWorldData(core: WorldCoreJson): WorldData {
  const quests = new Map(core.quests.map((quest) => [quest.id, localizeQuest(quest)]));
  const extraNpcs = new Map<number, NpcDef>([[MARKET_KEEPER_ID, marketKeeper()]]);
  const npcs = new Map(
    Object.entries(core.npcs).map(([id, npc]) => [
      Number(id),
      { ...npc, name: dataText(`npc.${id}.name`, npc.name), title: dataText(`npc.${id}.title`, npc.title) },
    ]),
  );
  const maps = new Map(
    Object.entries(core.maps).map(([id, map]) => [
      Number(id),
      {
        ...map,
        name: dataText(`map.${id}`, map.name),
        ...(map.areas && { areas: map.areas.map((area, i) => ({ ...area, name: dataText(`area.${id}.${i}`, area.name) })) }),
      } as MapDef,
    ]),
  );
  const sameName = new Map<string, number[]>();
  const left = new Map<number, number[]>();
  for (const [id, name] of Object.entries(core.monsters)) sameName.set(name, [...(sameName.get(name) ?? []), Number(id)]);
  const kin = (id: number): number[] => sameName.get(core.monsters[id] ?? "") ?? [id];
  return {
    quests,
    portals: core.portals,
    classes: classNames,
    mapIds: Object.keys(core.maps).map(Number),
    npc: (id) => extraNpcs.get(id) ?? npcs.get(id),
    map: (id) => maps.get(id),
    monsterName: (id) => dataText(`monster.${id}`, core.monsters[id] ?? (ownMonster(id)?.name as string | undefined) ?? "") || worldText("monster"),
    itemName: (id) => dataText(`item.${id}.name`, core.items[id] ?? "") || worldText("item"),
    add(list) {
      for (const quest of list) {
        if (quests.has(quest.id)) continue;
        quests.set(quest.id, localizeQuest(quest));
        for (const npcId of new Set([quest.start, quest.end])) {
          const npc = this.npc(npcId);
          if (npc) extraNpcs.set(npcId, { ...npc, quests: [...(npc.quests ?? []), quest.id] });
        }
      }
    },
    leave: (monsterId, items) => void left.set(monsterId, items),
    settle(npcId, info, mapId, x, y) {
      const map = maps.get(mapId);
      const npc = this.npc(npcId);
      extraNpcs.set(npcId, { ...npc, level: npc?.level ?? 0, icon: npc?.icon ?? 0, ...info } as NpcDef);
      if (map && !map.npcs.some(([id]) => id === npcId)) maps.set(mapId, { ...map, npcs: [...map.npcs, [npcId, x, y]] });
    },
    hunted: (what, id) =>
      what === QuestWhat.collect
        ? (left.get(id) ?? core.drops[id] ?? [])
        : id
          ? what === QuestWhat.kill || what === QuestWhat.killAll
            ? kin(id)
            : [id]
          : [],
  };
}
