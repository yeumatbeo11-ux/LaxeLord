import { encodeGateNews } from "@laxelore/protocol/space-gate.js";
import { withinLimit, type Limit } from "../../core/rate.js";
import type { GameSession } from "../../core/session.js";
import { combatOf } from "../combat/index.js";
import { customMonsters } from "../monsters/index.js";
import { isOffGround, spaceGatesOf, type MapData } from "../world/index.js";
import { CELL } from "../world/objects.js";
import { QuestWhat, type QuestDef } from "./data.js";
import { ACTIVE, quests } from "./quests.js";
import type { NpcService, QuestState } from "./service.js";

const TRAVELS: Limit = { burst: 3, everyMs: 5_000 };
/** In cells. Smaller spawn circles hold a stray or two: BIG_AREA in the client's hud/world/guide.ts. */
const BIG_AREA = 20;

/** In cells; `r` is how far around it the monsters are. */
export interface Landing {
  map: number;
  x: number;
  y: number;
  r: number;
}

async function droppers(n: NpcService, items: number[]): Promise<number[]> {
  const { drops } = await combatOf(n.ctx).data();
  const own = [...customMonsters.values()].map((m) => [m.templateId, m.drops.map((d) => d.itemId)] as const);
  return [...new Map([...drops, ...own])].filter(([, left]) => left.some((id) => items.includes(id))).map(([monster]) => monster);
}

/** Every place where the quest goes on, the same as the client's guide shows: questPlaces() in its hud/world/guide.ts. */
export async function landings(n: NpcService, q: QuestDef, st: QuestState): Promise<Landing[]> {
  const maps = await n.world.atlas();
  const left = q.need.filter((_, i) => (st.progress[i] ?? 0) > 0).map(([target]) => target);
  if (!q.what || q.what === QuestWhat.tame || !left.length) {
    const npcs = (m: MapData) => [...m.npcs.map((o) => [o.npcId, o.x, o.y] as const), ...(m.observed?.extraNpcs ?? [])];
    // On the very cell of the NPC: the server has no terrain, and only that one is known to be ground.
    return maps.flatMap((m) => npcs(m).flatMap(([id, x, y]) => (id === q.end ? [{ map: m.id, x, y, r: 0 }] : [])));
  }
  const prey = q.what === QuestWhat.collect ? await droppers(n, left) : left;
  return maps.flatMap((m) =>
    m.spawns
      .filter((a) => prey.includes(a.monsterId))
      .flatMap((a) => ((!a.custom && m.observed?.grids[a.monsterId]) || [[a.x, a.y] as const]).map(([x, y]) => ({ map: m.id, x, y, r: a.radius })))
      .filter((a) => !isOffGround(m.id, a.x, a.y)),
  );
}

/** Takes the player to where an active quest of theirs goes on, free and from anywhere. Without such a place nothing is said: the client walks as it did before. */
export async function travelTo(n: NpcService, s: GameSession, questId: number): Promise<void> {
  const refuse = (why: string): void => s.send(encodeGateNews({ t: "refused", why }));
  const q = (await n.tables()).quests.get(questId);
  const st = (await quests(n, s, n.ctx.db)).get(questId);
  if (!q || st?.state !== ACTIVE) return refuse("closed");
  if (!withinLimit(s, "quest.travel", TRAVELS)) return refuse("wait");
  const places = await landings(n, q, st);
  const me = n.world.standing(s);
  if (!me) return refuse("wait");
  const here = places.filter((p) => p.map === me.mapId);
  const at = me.at(n.world.now());
  const far = (p: Landing): number => Math.hypot(p.x * CELL - at.x, p.y * CELL - at.y);
  // On this map the nearest, on another the one with the most monsters.
  if (here.length) here.sort((a, b) => Number(b.r >= BIG_AREA) - Number(a.r >= BIG_AREA) || far(a) - far(b));
  else places.sort((a, b) => a.map - b.map || b.r - a.r);
  let why: string | undefined;
  for (const p of here.length ? here : places) {
    why = await spaceGatesOf(n.ctx).take(s, p.map, { x: (Math.floor(p.x) + 0.5) * CELL, y: (Math.floor(p.y) + 0.5) * CELL });
    // Another map with the same monsters may be open to this level.
    if (why !== "level" && why !== "closed") break;
  }
  if (why) refuse(why);
}
