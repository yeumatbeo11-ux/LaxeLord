import type { QuestDef } from "./data.js";
import type { WorldModel } from "./model.js";

export interface Spot {
  x: number;
  y: number;
}

export interface SelfSpot extends Spot {
  facing: number;
}

export interface Aim extends Spot {
  r: number;
}

export interface WorldMark extends Spot {
  kind: "shop" | "own" | "portal" | "post" | "way" | string;
  mapId: number;
  label?: string;
}

export interface PartyMate extends Spot {
  key: number;
  objectId: number;
  name: string;
  known: boolean;
  mapId: number;
  dead: boolean;
  note?: string;
}

export interface MarketArea extends Spot {
  mapId: number;
  size: number;
  picture: string;
}

export interface ItemIcon {
  url: string;
  x: number;
  y: number;
  size: number;
}

export interface WorldTexts {
  story: Record<string, string[]>;
  greet: Record<string, string[]>;
}

export interface Portal {
  id: number;
  map: number;
  npc: number;
  at: [number, number];
  to: [portalId: number, fee: number][];
}

export interface GuidePlace {
  map: number;
  kind: "npc" | "area";
  areas: Aim[];
}

export interface Exit extends Spot {
  map: number;
  to: number;
  kind: "gate" | "ship" | "portal";
  price: number;
  /** Who takes the fee for the ship. */
  npc?: number;
  out?: Spot;
}

export interface Guide {
  quest: QuestDef;
  done: boolean;
  place: GuidePlace;
  way: Exit | null;
  aims: Aim[];
}

export interface Bearing {
  aim: Aim;
  far: number;
  angle: number;
  there: boolean;
}

export interface Guiding {
  readonly guide: Guide | null;
  readonly bearing: Bearing | null;
  readonly quest: QuestDef | null;
  readonly last: number;
  follow(questId: number): void;
  of(quest: QuestDef): Guide | null;
  hint(): string;
  /** The quest auto-run walks for, or 0. */
  readonly running: number;
  /** Begins auto-run for the quest, or ends the one under way. */
  run(questId: number): void;
}

export interface WorldActions {
  accept(quest: QuestDef, npcTemplate: number): void;
  complete(quest: QuestDef, npcTemplate: number, choice?: number): void;
  abandon(quest: QuestDef): void;
  service(service: string): void;
  reset(kind: string): void;
  travel(from: number, to: number): void;
  warpToPoint(slot: number): void;
  /** To one of our own maps, at once and free. */
  toOwnMap(mapId: number): void;
  defaultPoint(slot: number): void;
  wayBack(): void;
  leave(): void;
}

export interface GateWays {
  on(mapId: number): { at?: [number, number]; arrive?: [number, number]; minLevel?: number } | null | undefined;
  ways(mapId: number, self: WorldModel["self"]): { gate: { map: number }; price: number; closed: unknown }[];
}

export interface WorldContext {
  model: WorldModel;
  act: WorldActions;
  me(): SelfSpot | null;
  others(): Iterable<Spot & { kind: string; id: number }>;
  guiding: Guiding;
  resets(): { kind: string; label: string }[];
  marks(): WorldMark[];
  party(): PartyMate[];
  marketArea(): MarketArea | null;
  hour(): number | null;
  walkable(x: number, y: number): boolean;
  monsterLevel(templateId: number): number | undefined;
  /** Also of our own monsters, which the world data does not know. */
  monsterName(templateId: number): string;
  itemIcon(itemId: number): ItemIcon | null;
  hasMap(mapId: number): boolean;
  gates(): GateWays | null | undefined;
  mapPicture(mapId: number): string;
  texts(): Promise<WorldTexts>;
}

export interface GuideContext {
  model: WorldModel;
  hasMap(mapId: number): boolean;
  gates: GateWays | null | undefined;
  me: SelfSpot | null;
}
