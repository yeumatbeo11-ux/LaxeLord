import type { ServerContext } from "../../core/context.js";
import type { GameSession } from "../../core/session.js";
import { combatOf } from "../combat/index.js";
import { GOLD } from "../items/data.js";
import { Inventory, itemData } from "../items/index.js";
import { EMPTY_SLOT, ItemOp, itemUpdate } from "../items/wire.js";
import { MOUNTS, mountsOf } from "../mounts/index.js";
import { bagChanged } from "../npc/index.js";
import { CELL } from "../world/objects.js";
import { worldOf } from "../world/index.js";
import { moneyFrame } from "../world/wire.js";

interface Command {
  usage: string;
  /** How many arguments it takes; every one is a whole number from 0 to MAX_ARG. */
  takes: number[];
  /** Returns what to tell the GM; the log gets the same line. */
  run(ctx: ServerContext, s: GameSession, args: number[]): Promise<string> | string;
}

/** The largest value of the integer columns that ids are looked up in. */
const MAX_ARG = 2 ** 31 - 1;

/** The client sends "/word" only for the words it knows: GM_COMMANDS in its chat-commands.ts. */
const COMMANDS = new Map<string, Command>([
  ["tp", { usage: "/tp <map> [x y]", takes: [1, 3], run: tp }],
  ["give", { usage: "/give <itemId> [count]", takes: [1, 2], run: give }],
  ["gold", { usage: "/gold <amount>", takes: [1], run: gold }],
  ["level", { usage: "/level <n>", takes: [1], run: level }],
  ["spawn", { usage: "/spawn <monsterId>", takes: [1], run: spawn }],
  ["mount", { usage: `/mount <${MOUNTS.map((m) => m.id).join("|")}>`, takes: [1], run: mount }],
  ["heal", { usage: "/heal", takes: [0], run: heal }],
]);

/** Runs "/word args" for staff and returns the answer; undefined when there is no such command for this player. */
export async function gmCommand(ctx: ServerContext, s: GameSession, text: string): Promise<string | undefined> {
  const [word = "", ...words] = text.slice(1).split(/\s+/);
  const command = COMMANDS.get(word.toLowerCase());
  const c = s.char;
  if (!command || !c) return undefined;
  const log = (outcome: string): void =>
    console.log(`[gm] ${new Date().toISOString()} account=${s.account} target=${c.name} command=${JSON.stringify(text)}: ${outcome}`);
  // Exact, unlike the name check at creation: outside ASCII the database may keep names apart that differ only in case.
  if (!ctx.config.staff.includes(c.name)) {
    log("REFUSED, not staff");
    return undefined;
  }
  let answer: string;
  const args = words.map((a) => (/^\d{1,10}$/.test(a) ? Number(a) : Number.NaN));
  const v = worldOf(ctx).viewer(s);
  if (!command.takes.includes(args.length) || !args.every((a) => a <= MAX_ARG)) answer = `Usage: ${command.usage}`;
  else if (!v || v.travel || c.hp <= 0) answer = "Not while dead or changing maps.";
  else {
    try {
      answer = await command.run(ctx, s, args);
    } catch (e) {
      console.error(`[gm] ${word}:`, e);
      answer = "It failed. The server log has the reason.";
    }
  }
  log(answer);
  return answer;
}

async function tp(ctx: ServerContext, s: GameSession, [mapId = 0, x, y]: number[]): Promise<string> {
  const w = worldOf(ctx);
  const map = await w.map(mapId);
  if (!map) return `There is no map ${mapId}.`;
  const { npcs, spawns, rect } = map.data;
  const to = x !== undefined && y !== undefined ? { x, y } : (npcs[0] ?? spawns[0]);
  if (!to) return `Map ${mapId} has no known place to stand: give x and y.`;
  // Stricter than map.inside(), whose margin is for players walking over an edge.
  const [left = 0, top = 0, right = 0, bottom = 0] = rect ?? [];
  if (to.x < left || to.y < top || to.x > right || to.y > bottom) return `Map ${mapId} goes from ${left},${top} to ${right},${bottom}.`;
  const at = { x: (Math.floor(to.x) + 0.5) * CELL, y: (Math.floor(to.y) + 0.5) * CELL };
  if (!(await w.teleport(s, mapId, at))) return "The teleport was refused.";
  return `Teleported to map ${mapId} at ${Math.floor(to.x)},${Math.floor(to.y)}.`;
}

async function give(ctx: ServerContext, s: GameSession, [itemId = 0, count = 1]: number[]): Promise<string> {
  const c = s.char!;
  const data = await itemData(ctx);
  if (itemId === GOLD || !data.rule(itemId)) return `There is no item ${itemId}.`;
  if (count < 1) return "The count starts at 1.";
  const placed = await ctx.saves.transact(c, async ({ db }) => (await Inventory.open(db, c.id, data)).add(itemId, count));
  if (!placed) return `The bag has no room for ${count} of item ${itemId}.`;
  s.sendAll(
    placed.map((p) => itemUpdate(c.id, ItemOp.picked, 0, EMPTY_SLOT, { owner: c.id, container: p.box, slot: p.slot, item: p.item })),
  );
  await bagChanged(ctx, s);
  return `Gave ${count} of item ${itemId}.`;
}

async function mount(ctx: ServerContext, s: GameSession, [id = 0]: number[]): Promise<string> {
  const m = MOUNTS.find((o) => o.id === id);
  if (!m) return `There is no mount ${id}.`;
  await mountsOf(ctx).tame(ctx.db, s.charId, id);
  await mountsOf(ctx).tellOwned(s, id);
  return `${m.name}: ${await give(ctx, s, [m.item])}`;
}

async function gold(ctx: ServerContext, s: GameSession, [amount = 0]: number[]): Promise<string> {
  if (amount < 1) return "The amount starts at 1.";
  const c = s.char!;
  await ctx.saves.transact(c, async ({ c: draft }) => {
    draft.money += amount;
  });
  s.send(moneyFrame(c.id, c.money));
  return `Gave ${amount} gold.`;
}

/** Only up, by giving the missing experience: each level pays its points once, as in play, and none can be earned again. */
async function level(ctx: ServerContext, s: GameSession, [n = 0]: number[]): Promise<string> {
  const c = s.char!;
  const combat = combatOf(ctx);
  const data = await combat.data();
  if (n <= c.level || n > data.exp.length) return `The level can only go up, to ${data.exp.length} at most; it is ${c.level}.`;
  await combat.gainExp(s, data.expFor(n) - c.exp, false);
  return `Level ${c.level}.`;
}

async function spawn(ctx: ServerContext, s: GameSession, [monsterId = 0]: number[]): Promise<string> {
  const m = await worldOf(ctx).spawnOnce(s, monsterId);
  return m ? `Spawned monster ${monsterId}, level ${m.level}.` : `There is no monster ${monsterId}.`;
}

function heal(ctx: ServerContext, s: GameSession): string {
  combatOf(ctx).setVitals(s, Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER);
  return "Healed.";
}
