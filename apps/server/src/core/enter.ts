import type { Frame } from "@laxelore/protocol/framing.js";
import { ClientMessage } from "@laxelore/protocol/ids.js";
import { WarpType } from "@laxelore/protocol/wire.js";
import type { ServerContext } from "./context.js";
import type { GameSession, Phase } from "./session.js";
import { Container, bySlot, loadItems, loadQuests } from "./characters.js";
import { CELL, KNOWN_WEIGHT } from "./creation.js";
import {
  BAG_SLOTS,
  EQUIPMENT_SLOTS,
  announce,
  changeMotion,
  eatOffer,
  friendList,
  hpMp,
  initMChar,
  inventory,
  jsonFrame,
  questBook,
  type MyCharacterView,
} from "./wire.js";

const MOTION_STAND = 2;

export async function enterBundle(ctx: ServerContext, s: GameSession): Promise<Frame[]> {
  const c = s.char!;
  const [equip, bag, quests] = await Promise.all([
    loadItems(ctx.db, c.id, Container.equipment),
    loadItems(ctx.db, c.id, Container.bag),
    loadQuests(ctx.db, c.id),
  ]);
  const d = ctx.rules.deriveStats(c);
  const weight = bag.reduce((sum, i) => sum + i.count * (KNOWN_WEIGHT[i.itemId] ?? 0), 0);
  const me: MyCharacterView = {
    charId: c.id,
    name: c.name,
    mapId: c.mapId,
    tileX: Math.floor(c.x / CELL),
    tileY: Math.floor(c.y / CELL),
    classId: c.classId,
    level: c.level,
    exp: c.exp,
    money: c.money,
    stats: [c.strength, c.condition, c.agility, c.intelligence, c.wisdom],
    bonus: c.bonus,
    hp: Math.min(c.hp, d.maxHp),
    mp: Math.min(c.mp, d.maxMp),
    statPoints: c.statPoints,
    skillPoints: c.skillPoints,
    gender: c.gender,
    face: c.face,
    faceVariant: c.faceVariant,
    hairStyle: c.hairStyle,
    hairColor: c.hairColor,
    tendency: c.tendency,
    weight,
    derived: d,
    skills: c.skills,
    quickBar: c.quickBar,
    equipment: bySlot(equip, EQUIPMENT_SLOTS),
    state: c.state,
    recipes: c.recipes,
    points: c.points,
    defaultPoint: c.defaultPoint,
  };
  const id = c.id;
  return [
    initMChar(me, ctx.enc),
    hpMp(id, me.hp, me.mp, d.maxHp, d.maxMp),
    jsonFrame(310002, 0, { t: "rules", times: 3 }),
    eatOffer(5000),
    changeMotion(id, MOTION_STAND, d.moveSpeed, d.attackSpeed),
    jsonFrame(310004, 0, { t: "rules", seconds: 20 }),
    jsonFrame(310003, 0, { t: "rules", list: [], above: 0 }),
    inventory(id, weight, bySlot(bag, BAG_SLOTS)),
    jsonFrame(310010, 0, { t: "pause", hp: 5, mp: 5, hpLeft: 0, mpLeft: 0 }),
    questBook(id, quests.active.map((questId) => ({ questId })), quests.completed),
    announce(ctx.config.announce, ctx.enc),
    friendList(id),
    jsonFrame(48110, id, { t: "staff", names: ctx.config.staff }),
    jsonFrame(48110, id, { t: "marks", all: true, list: [] }),
  ];
}

export async function leaveWorld(ctx: ServerContext, s: GameSession, next: Phase): Promise<void> {
  const was = s.phase;
  s.phase = next;
  if (was === "world") {
    await ctx.hooks.run(ctx.hooks.leaveWorld, s);
    ctx.world.leave(s);
  }
  if (s.char && (was === "world" || was === "loading")) await ctx.saves.save(s.char);
}

export function registerEnter(ctx: ServerContext): void {
  ctx.on(
    ClientMessage.Warp,
    async (s, r) => {
      if (r.u16(26) !== WarpType.loaded || !s.char) return false;
      s.sendAll(await enterBundle(ctx, s));
      s.phase = "world";
      ctx.world.join(s, s.char.mapId);
      await ctx.hooks.run(ctx.hooks.enterWorld, s);
      return true;
    },
    ["loading"],
  );
}
