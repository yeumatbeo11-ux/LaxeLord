import { MARKET_KEEPER_ID, QuestWhat } from "./data.js";
import type { MapDef, QuestDef, WorldData } from "./data.js";
import { WarpType } from "./protocol.js";
import type { QuestBlock, ReturnPoint, WorldMessage } from "./protocol.js";
import { worldText } from "./texts.js";
import type { Portal } from "./context.js";

export type MarkerState = "ready" | "available" | "progress" | "soon";

export interface Goal {
  label: string;
  have: number;
  need: number;
  target: number;
  index: number;
}

export interface QuestRow {
  quest: QuestDef;
  here: boolean;
  state: MarkerState;
}

export interface WorldNpc {
  objectId: number;
  templateId: number;
  x: number;
  y: number;
}

export interface WorldSelf {
  charId: number;
  serial: number;
  name: string;
  classId: number;
  level: number;
  money: number;
  dead: boolean;
}

export type WorldEvent =
  | { t: "entered" }
  | { t: "npcs" }
  | { t: "quests" }
  | { t: "progress"; quest: QuestDef; goals: Goal[]; done: boolean }
  | { t: "self" }
  | { t: "promoted"; classId: number }
  | { t: "died" }
  | { t: "mapChange"; mapId: number; tileX: number; tileY: number; walked?: true }
  | { t: "points" }
  | { t: "pointFailed"; result: number }
  | { t: "error"; messageId: number; code: number }
  | { t: "offer"; quest: QuestDef }
  | { t: "accepted"; quest: QuestDef }
  | { t: "abandoned"; quest: QuestDef }
  | { t: "handedIn"; quest: QuestDef }
  | { t: "refused"; subtype: number; quest: QuestDef | undefined; result: number };

export const MARKER_EFFECTS: Record<MarkerState, number> = {
  ready: 490000004,
  available: 490000002,
  progress: 490000003,
  soon: 490000001,
};

export const TRAINER_BASE = 41211;

export class WorldModel {
  data: WorldData;
  self: WorldSelf = { charId: 0, serial: 0, name: "", classId: 0, level: 0, money: 0, dead: false };
  mapId = 0;
  npcs = new Map<number, WorldNpc>();
  keeper: () => { mapId: number; x: number; y: number } | null = () => null;
  active = new Map<number, QuestBlock>();
  completed = new Set<number>();
  points: ReturnPoint[] = [];
  defaultPoint = 0;
  version = 0;

  constructor(data: WorldData) {
    this.data = data;
  }

  apply(msg: WorldMessage): WorldEvent[] {
    this.version++;
    switch (msg.t) {
      case "init":
        this.self = {
          charId: msg.charId,
          serial: msg.serial,
          name: msg.name,
          classId: msg.classId,
          level: msg.level,
          money: msg.money,
          dead: msg.dead,
        };
        this.points = msg.points;
        this.defaultPoint = msg.defaultPoint;
        if (msg.mapId !== this.mapId) this.npcs.clear();
        this.mapId = msg.mapId;
        return [{ t: "entered" }];
      case "npc":
      case "gate":
        this.npcs.set(msg.objectId, { objectId: msg.objectId, templateId: msg.templateId, x: msg.x, y: msg.y });
        return [{ t: "npcs" }];
      case "gone":
        return this.npcs.delete(msg.objectId) ? [{ t: "npcs" }] : [];
      case "questBook":
        this.active.clear();
        this.completed.clear();
        for (const quest of msg.active) this.active.set(quest.questId, quest.block);
        for (const id of msg.completed) this.completed.add(id);
        return [{ t: "quests" }];
      case "questProgress": {
        const quest = this.data.quests.get(msg.questId);
        const before = this.active.get(msg.questId);
        if (!quest || !before) return [];
        const changed = msg.block.remaining.map((left, i) => left !== before.remaining[i]);
        this.active.set(msg.questId, msg.block);
        const goals = this.goals(quest).filter((goal) => changed[goal.index]);
        return [{ t: "quests" }, ...(goals.length ? [{ t: "progress" as const, quest, goals, done: this.done(quest) }] : [])];
      }
      case "process":
        return this.process(msg);
      case "promote":
        if (msg.objectId !== this.self.charId) return [];
        this.self.classId = msg.classId;
        return [{ t: "self" }, { t: "promoted", classId: msg.classId }];
      case "charUi":
        Object.assign(this.self, { classId: msg.classId, level: msg.level, money: msg.money });
        return [{ t: "self" }];
      case "level":
        if (msg.objectId !== this.self.charId) return [];
        this.self.level = msg.level;
        return [{ t: "self" }];
      case "money":
        this.self.money = msg.total;
        return [{ t: "self" }];
      case "hp":
        if (msg.objectId !== this.self.charId || this.self.dead === (msg.hp === 0)) return [];
        this.self.dead = msg.hp === 0;
        return this.self.dead ? [{ t: "self" }, { t: "died" }] : [{ t: "self" }];
      case "warp":
        if (msg.type === 2) return [];
        this.npcs.clear();
        this.mapId = msg.mapId;
        return [
          {
            t: "mapChange",
            mapId: msg.mapId,
            tileX: msg.tileX,
            tileY: msg.tileY,
            ...(msg.type === WarpType.walked && { walked: true as const }),
          },
        ];
      case "pointSaved":
        if (msg.result !== 0) return [{ t: "pointFailed", result: msg.result }];
        this.points = this.points.map((point) => (point.slot === msg.point.slot ? { ...msg.point, unlocked: point.unlocked } : point));
        return [{ t: "points" }];
      case "pointRemoved":
        if (msg.result !== 0) return [{ t: "pointFailed", result: msg.result }];
        this.points = this.points.map((point) =>
          point.slot === msg.slot ? { ...point, mapId: 0, tileX: 0, tileY: 0, name: "" } : point,
        );
        return [{ t: "points" }];
      case "pointDefault":
        if (msg.result !== 0) return [{ t: "pointFailed", result: msg.result }];
        this.defaultPoint = msg.slot;
        return [{ t: "points" }];
      case "error":
        return [{ t: "error", messageId: msg.messageId, code: msg.code }];
    }
  }

  process(msg: Extract<WorldMessage, { t: "process" }>): WorldEvent[] {
    const quest = this.data.quests.get(msg.questId);
    if (msg.subtype !== 800 && msg.subtype !== 801 && msg.subtype !== 803 && msg.subtype !== 807) return [];
    if (msg.result !== 0) return [{ t: "refused", subtype: msg.subtype, quest, result: msg.result }];
    if (!quest) return [];
    if (msg.subtype === 807) return [{ t: "offer", quest }];
    if (msg.subtype === 801) return [{ t: "accepted", quest }];
    if (msg.subtype === 803) return [{ t: "abandoned", quest }];
    return msg.arg === 100 ? [{ t: "handedIn", quest }] : [];
  }

  done(quest: QuestDef): boolean {
    const block = this.active.get(quest.id);
    return !!block && (quest.what === undefined || block.remaining.every((left) => left <= 0));
  }

  goals(quest: QuestDef): Goal[] {
    const block = this.active.get(quest.id);
    if (quest.what === undefined || quest.what === QuestWhat.talk) return [];
    return (quest.need ?? []).flatMap(([target, need], index) => {
      if (need <= 0) return [];
      const have = Math.max(0, Math.min(need, need - (block ? block.remaining[index]! : need)));
      const what = quest.what;
      const label =
        what === QuestWhat.collect
          ? worldText("collect", { item: quest.names?.[target] ?? this.data.itemName(target) })
          : what === QuestWhat.kill || what === QuestWhat.killAll
            ? worldText("hunt", { monster: quest.names?.[target] ?? this.data.monsterName(target) })
            : what === QuestWhat.combo
              ? worldText("killStreak")
              : what === QuestWhat.gauge
                ? worldText("fillGauge")
                : what === QuestWhat.skill
                  ? worldText("useSkill")
                  : what === QuestWhat.tame
                    ? worldText("tame", { monster: quest.names?.[target] ?? this.data.monsterName(target) })
                    : quest.goal;
      return [{ label, have, need, target, index }];
    });
  }

  availability(quest: QuestDef): "available" | "soon" | null {
    if (
      this.active.has(quest.id) ||
      this.completed.has(quest.id) ||
      (quest.class && this.self.classId % 8 != (quest.class & 7)) ||
      (quest.after && !this.completed.has(quest.after))
    )
      return null;
    return this.self.level >= quest.level ? "available" : this.self.level >= quest.level - 3 ? "soon" : null;
  }

  questsOf(npcId: number): QuestRow[] {
    const rows: QuestRow[] = [];
    for (const id of this.data.npc(npcId)?.quests ?? []) {
      const quest = this.data.quests.get(id);
      if (!quest) continue;
      const here = quest.end === npcId;
      if (this.active.has(id)) rows.push({ quest, here, state: here && this.done(quest) ? "ready" : "progress" });
      else if (quest.start === npcId) {
        const state = this.availability(quest);
        if (state) rows.push({ quest, here, state });
      }
    }
    const order = ["ready", "available", "progress", "soon"];
    return rows.sort((a, b) => order.indexOf(a.state) - order.indexOf(b.state));
  }

  markerOf(npcId: number): MarkerState | null {
    return this.questsOf(npcId).filter((row) => row.state !== "progress" || row.here).map((row) => row.state)[0] ?? null;
  }

  otherTrainer(npcId: number): ReturnType<WorldData["npc"]> | null {
    const base = this.self.classId % 8;
    const index = npcId - TRAINER_BASE;
    if (index < 0 || index > 7 || this.self.classId < 1 || (index + 1) % 8 === base) return null;
    return this.data.npc(TRAINER_BASE + ((base + 7) % 8)) ?? null;
  }

  greeting(lines: string[], npcId: number): string {
    const npc = this.data.npc(npcId);
    const gap = (npc?.level ?? 0) - this.self.level;
    const known = +!!(npc?.quests ?? []).some((id) => this.completed.has(id));
    const band = gap > 10 ? 0 : gap < -10 ? 2 : 1;
    return lines[known * 3 + band] || lines[band] || lines.find(Boolean) || "";
  }

  get map(): MapDef | undefined {
    return this.data.map(this.mapId);
  }

  mapName(mapId = this.mapId): string {
    return this.data.map(mapId)?.name ?? worldText("unknownLands");
  }

  areaName(x: number, y: number): string {
    let name = "";
    let smallest = Infinity;
    for (const area of this.map?.areas ?? []) {
      for (const [x0, y0, x1, y1] of area.rects) {
        if (x >= x0 && x <= x1 && y >= y0 && y <= y1 && (x1 - x0) * (y1 - y0) < smallest) {
          name = area.name;
          smallest = (x1 - x0) * (y1 - y0);
        }
      }
    }
    return name;
  }

  portalOf(npcId: number): Portal | undefined {
    return this.data.portals.find((portal) => portal.npc === npcId && portal.map === this.mapId);
  }

  destinations(portal: Portal): { portal: Portal; fee: number }[] {
    return portal.to.flatMap(([id, fee]) => {
      const to = this.data.portals.find((p) => p.id === id);
      return to ? [{ portal: to, fee }] : [];
    });
  }

  moved(objectId: number, x: number, y: number): void {
    const npc = this.npcs.get(objectId);
    if (npc) {
      npc.x = x;
      npc.y = y;
    }
  }

  posts(mapId = this.mapId): [npcId: number, x: number, y: number][] {
    const posts = (this.data.map(mapId)?.npcs ?? []).map(([id, x, y]): [number, number, number] => [id, x, y]);
    const keeper = this.keeper();
    if (keeper?.mapId === mapId && !posts.some(([id]) => id === 42143)) posts.push([MARKET_KEEPER_ID, keeper.x, keeper.y]);
    return posts;
  }

  places(): [npcId: number, x: number, y: number][] {
    const posts = this.posts();
    const free = new Set(posts);
    for (const npc of this.npcs.values()) {
      const x = npc.x / 25;
      const y = npc.y / 25;
      let best: [number, number, number] | null = null;
      let bestDistance = Infinity;
      for (const post of free) {
        const distance = Math.hypot(post[1] - x, post[2] - y);
        if (post[0] === npc.templateId && distance < bestDistance) {
          best = post;
          bestDistance = distance;
        }
      }
      if (best) {
        free.delete(best);
        best[1] = x;
        best[2] = y;
      }
    }
    return posts;
  }

  npcPlace(npcId: number, mapId = this.mapId): [number, number] | null {
    if (mapId === this.mapId) {
      for (const npc of this.npcs.values()) if (npc.templateId === npcId) return [npc.x / 25, npc.y / 25];
    }
    const post = this.posts(mapId).find(([id]) => id === npcId);
    return post ? [post[1], post[2]] : null;
  }

  npcMap(npcId: number): number | null {
    return this.npcPlace(npcId) ? this.mapId : (NPC_SEARCH_MAPS.find((mapId) => this.npcPlace(npcId, mapId)) ?? null);
  }

  usable(point: ReturnPoint): boolean {
    return point.slot < 3 || point.unlocked;
  }
}

export const NPC_SEARCH_MAPS = [40001, 40006, 40002, 40003, 4e4, 50001, 50002];

export function refusalText(code: number): string {
  switch (code) {
    case 40:
      return worldText("tooFar");
    case 54:
      return worldText("nobodyThere");
    case 57:
    case 105:
      return worldText("notEnoughGold");
    case 70:
      return worldText("levelTooLow");
    case 100:
    case 101:
      return worldText("itemMissing");
    case 123:
      return worldText("noRoom");
    case 135:
      return worldText("tooHeavy");
    default:
      return worldText("notNow");
  }
}
