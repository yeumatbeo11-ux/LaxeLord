import type { PartsGame } from "../../hud/parts.js";
import type { LinkedItem } from "./item-links.js";
import type { SocialStore } from "./social-store.js";

export interface BagItem {
  slot: number;
  itemId: number;
  count: number;
  intensify: number;
  item?: LinkedItem;
}

export interface ItemAction {
  label: string;
  run(): void;
}

type PartsItems = PartsGame["items"];

export interface SocialItems extends PartsItems {
  bag(): BagItem[];
  linked?(item: LinkedItem): { name: string; grade: number };
  show?(item: LinkedItem, anchor: HTMLElement, focus: boolean, action?: ItemAction | false | undefined): void;
  hover?(item: LinkedItem | null, anchor?: HTMLElement): void;
  redrawn?(find: (el: HTMLElement) => HTMLElement | null): void;
}

export interface SocialTranslation {
  agreed(): boolean;
  ask(id: number): void;
}

export interface SocialContext {
  model: SocialStore;
  items: SocialItems;
  mapName(mapId: number): string;
  selectTarget(objectId: number): void;
  follow(objectId: number): void;
  openMenu(name: string): void;
  openChat(): void;
  confirm(text: string, label: string, run: () => void): void;
  dialog: { open(title: string, ...body: (Node | null)[]): void; close(): void };
  redraw(): void;
  duelLimit(): number | null;
  toast(text: string): void;
  translation?: SocialTranslation;
}

export type RowAction = [string, () => void, boolean?];

export interface Row {
  id: string;
  name: string;
  classId: number;
  meta: string;
  actions: RowAction[];
  off?: boolean;
  leads?: boolean;
  tag?: string;
}

export interface RowHelpers {
  key(rows: Row[]): unknown;
  whisper(name: string): RowAction;
  place(mapId: number): string;
}
