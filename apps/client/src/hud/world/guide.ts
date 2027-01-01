import { namespace } from "../../i18n/i18n.js";
import { wayTexts } from "../../data/gate-texts.js";
import type { Aim, Bearing, Exit, Guide, GuideContext, GuidePlace, Spot } from "./context.js";
import { QuestWhat } from "./data.js";
import type { QuestDef } from "./data.js";
import type { WorldModel } from "./model.js";

export const guideText = namespace("guide", wayTexts);

const MERGE_OVERLAP = 0.7;
const MERGE_MAX = 80;
const BIG_AREA = 20;
const HOP_COST = 1e5;
const BROKE_COST = 1e7;

export function mergeAreas(areas: Aim[]): Aim[] {
  const out = areas.map((area) => ({ ...area }));
  for (let i = 0; i < out.length; i++) {
    for (let j = i + 1; j < out.length; j++) {
      const a = out[i]!;
      const b = out[j]!;
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      if (d >= (a.r + b.r) * MERGE_OVERLAP) continue;
      const [big, small] = a.r >= b.r ? [a, b] : [b, a];
      const r = Math.max(big.r, (d + a.r + b.r) / 2);
      if (r > MERGE_MAX) continue;
      const k = d ? (r - big.r) / d : 0;
      out[i] = { x: big.x + (small.x - big.x) * k, y: big.y + (small.y - big.y) * k, r };
      out.splice(j, 1);
      i = -1;
      break;
    }
  }
  return out;
}

const missing = (model: WorldModel, quest: QuestDef): number[] =>
  model.goals(quest).filter((goal) => goal.have < goal.need).map((goal) => goal.target);

/** The server counts the kills of the very monster only, not of others with its name, which hunted() names too. */
const preyFor = ({ data }: WorldModel, { what }: QuestDef, id: number): number[] =>
  what === QuestWhat.kill || what === QuestWhat.killAll ? [id] : data.hunted(what!, id);

/** What to fight for the rest of the quest, and what to take from it; null when fighting does not win it. */
export function questPrey(model: WorldModel, quest: QuestDef): { monsters: number[]; items: number[] } | null {
  const collects = quest.what === QuestWhat.collect;
  if (!collects && quest.what !== QuestWhat.kill && quest.what !== QuestWhat.killAll) return null;
  const targets = missing(model, quest);
  const monsters = targets.flatMap((id) => preyFor(model, quest, id));
  return monsters.length ? { monsters, items: collects ? targets : [] } : null;
}

export function questPlaces(model: WorldModel, quest: QuestDef): GuidePlace[] {
  const { data } = model;
  const places: GuidePlace[] = [];
  const toNpc = model.done(quest) || quest.what === undefined || quest.what === QuestWhat.talk || quest.what === QuestWhat.tame;
  const targets = toNpc ? [] : missing(model, quest).flatMap((id) => preyFor(model, quest, id));
  for (const mapId of data.mapIds) {
    const map = data.map(mapId)!;
    if (toNpc) {
      const found = (mapId === model.mapId ? model.places() : map.npcs).filter(([id]) => id === quest.end);
      if (found.length) places.push({ map: mapId, kind: "npc", areas: found.map(([, x, y]) => ({ x, y, r: 0 })) });
      continue;
    }
    const all = mergeAreas(targets.flatMap((id) => (map.spawns?.[id] ?? []).map(([x, y, r = 30]) => ({ x, y, r }))));
    const big = all.filter((area) => area.r >= BIG_AREA);
    const areas = big.length ? big : all;
    if (areas.length) places.push({ map: mapId, kind: "area", areas });
  }
  return places;
}

export function exitsOf({ model, hasMap, gates }: GuideContext, mapId: number): Exit[] {
  const { data, self } = model;
  const middle = (a: number, b: number): number => (a + b + 1) / 2;
  const gateAt = gates?.on(mapId)?.at;
  const exits: Exit[] = [
    ...(data.map(mapId)?.gates ?? []).map(
      (gate): Exit => ({
        map: mapId,
        to: gate.to,
        kind: "gate",
        price: 0,
        x: middle(gate.rect[0], gate.rect[2]),
        y: middle(gate.rect[1], gate.rect[3]),
        out: { x: gate.at[0], y: gate.at[1] },
      }),
    ),
    ...data.portals
      .filter((portal) => portal.map === mapId)
      .flatMap((portal) => {
        const at = model.npcPlace(portal.npc, mapId) ?? portal.at;
        return model.destinations(portal).map(
          (d): Exit => ({
            map: mapId,
            to: d.portal.map,
            kind: "ship",
            price: d.fee,
            npc: portal.npc,
            x: at[0],
            y: at[1],
            out: { x: d.portal.at[0], y: d.portal.at[1] },
          }),
        );
      }),
    ...(gateAt
      ? gates!
          .ways(mapId, self)
          .filter((way) => way.closed === null)
          .map((way): Exit => {
            const arrive = gates!.on(way.gate.map)?.arrive;
            return {
              map: mapId,
              to: way.gate.map,
              kind: "portal",
              price: way.price,
              x: gateAt[0],
              y: gateAt[1],
              ...(arrive && { out: { x: arrive[0], y: arrive[1] } }),
            };
          })
      : []),
  ];
  return exits.filter((exit) => exit.to !== mapId && hasMap(exit.to));
}

export const distance = (from: Spot | null | undefined, to: Spot): number => (from ? Math.hypot(from.x - to.x, from.y - to.y) : 0);

interface RouteNode {
  map: number;
  at: Spot | null | undefined;
  cost: number;
  first: Exit | null;
  end: boolean;
}

export function findRoute(ctx: GuideContext, from: number, targets: Set<number>, places: GuidePlace[] = []): { way: Exit; to: number } | null {
  const open: RouteNode[] = [{ map: from, at: ctx.me, cost: 0, first: null, end: false }];
  const used = new Set<Exit>();
  const exits = new Map<number, Exit[]>();
  const left = ({ map, at }: RouteNode): number => {
    const areas = places.find((place) => place.map === map)?.areas ?? [];
    return areas.length ? Math.min(...areas.map((area) => Math.max(0, distance(at, area) - area.r))) : 0;
  };
  while (open.length) {
    const node = open.reduce((best, next) => (next.cost < best.cost ? next : best));
    open.splice(open.indexOf(node), 1);
    if (node.end) return { way: node.first!, to: node.map };
    if (node.first && targets.has(node.map)) open.push({ ...node, cost: node.cost + left(node), end: true });
    else {
      if (!exits.has(node.map)) exits.set(node.map, exitsOf(ctx, node.map));
      for (const exit of exits.get(node.map)!) {
        if (exit.to === from || used.has(exit)) continue;
        if (node.first) used.add(exit);
        open.push({
          map: exit.to,
          at: exit.out,
          cost: node.cost + HOP_COST + distance(node.at, exit) + exit.price + (exit.price > ctx.model.self.money ? BROKE_COST : 0),
          first: node.first ?? exit,
          end: false,
        });
      }
    }
  }
  return null;
}

export function planGuide(ctx: GuideContext, quest: QuestDef): Guide | null {
  const { model } = ctx;
  const places = questPlaces(model, quest);
  const done = model.done(quest);
  const here = places.find((place) => place.map === model.mapId);
  if (here) return { quest, done, place: here, way: null, aims: here.areas };
  const route = findRoute(ctx, model.mapId, new Set(places.map((place) => place.map)), places);
  if (route) {
    return {
      quest,
      done,
      place: places.find((place) => place.map === route.to)!,
      way: route.way,
      aims: [{ x: route.way.x, y: route.way.y, r: 0 }],
    };
  }
  return places[0] ? { quest, done, place: places[0], way: null, aims: [] } : null;
}

/** In tiles, about two screens: from here on the guide calls it more than "a short walk" (WALK_STEPS). */
const TELEPORT_BEYOND = 70;

/** Auto-run asks the server to be taken there instead of walking. */
export const isFar = ({ place, aims }: Guide, mapId: number, me: Spot): boolean =>
  place.map !== mapId || (bearingTo(aims, me, undefined)?.far ?? 0) > TELEPORT_BEYOND;

const THERE_DISTANCE = 5;
const STICKY = 0.75;

export function bearingTo(aims: Aim[], me: Spot, previous: Aim | undefined): Bearing | null {
  const gap = (aim: Aim): number => Math.max(0, Math.hypot(aim.x - me.x, aim.y - me.y) - aim.r);
  let aim = aims[0];
  if (!aim) return null;
  for (const other of aims) if (gap(other) < gap(aim)) aim = other;
  const kept = previous && aims.find((other) => other.x === previous.x && other.y === previous.y);
  if (kept && gap(aim) > 0 && gap(aim) > gap(kept) * STICKY) aim = kept;
  const far = gap(aim);
  return { aim, far, angle: Math.atan2(aim.y - me.y, aim.x - me.x), there: aim.r ? far === 0 : far <= THERE_DISTANCE };
}

export const WALK_STEPS: [number, string][] = [
  [25, "closeBy"],
  [70, "shortWalk"],
  [180, "fairWalk"],
  [1 / 0, "longWalk"],
];

export const walkText = (far: number): string => guideText(WALK_STEPS.find(([max]) => far < max)![1]);

const WAY_TEXT: Record<Exit["kind"], string> = { ship: "shipTo", gate: "wayTo", portal: "gateTo" };

export function guideHint(model: WorldModel, guide: Guide, bearing: Bearing | null): string {
  const { way, place } = guide;
  if (way) {
    const line = guideText(WAY_TEXT[way.kind], { map: model.mapName(way.to) });
    return way.price > model.self.money ? guideText("withPrice", { line, gold: way.price }) : line;
  }
  return bearing
    ? bearing.there
      ? place.kind === "area"
        ? guideText("rightPlace")
        : guideText("rightHere")
      : walkText(bearing.far)
    : guideText("onMap", { map: model.mapName(place.map) });
}
