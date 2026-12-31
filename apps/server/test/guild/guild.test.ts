import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import type { Frame } from "@laxelore/protocol/framing.js";
import {
  GUILD_INVITE_PATTERN,
  GUILD_MAX,
  GUILD_MESSAGE,
  GuildActionType,
  GuildFrame,
  GuildRight,
  decodeGuildRequest,
  encodeGuildAction,
  encodeGuildInfo,
  encodeGuildMessage,
  encodeGuildRequest,
  guildInviteText,
  type GuildInfoMember,
  type GuildRanks,
  type GuildRequest,
} from "@laxelore/protocol/guild.js";
import { ClientMessage, ServerMessage } from "@laxelore/protocol/ids.js";
import { Reader } from "@laxelore/protocol/reader.js";
import { ChatType, ProcessRequest, encodeChat, encodeDeleteCharacter, encodeProcessRequest, encodeSelectCharacter } from "@laxelore/protocol/wire.js";
import { limitsUsed } from "../../src/core/rate.js";
import { characters } from "../../src/core/schema.js";
import type { GameSession } from "../../src/core/session.js";
import { combatOf } from "../../src/game/combat/service.js";
import { FIRST_RIGHTS, INVITE_MS, NEWS_MS } from "../../src/game/guild/data.js";
import { guildOf } from "../../src/game/guild/index.js";
import { guildMembers, guilds } from "../../src/game/guild/schema.js";
import { levelDrops } from "../../src/game/monsters/index.js";
import { partyOf } from "../../src/game/party/index.js";
import { worldOf } from "../../src/game/world/index.js";
import { PASSWORD, startTestServer, whileFailing, type TestServer } from "../helpers.js";
import { CELL, MIODEN, TWILIGHT, ask, create, loaded, select, type Player } from "../security/player.js";

// Not literals: their types lead to the browser's, which the server's type check does not have.
const storeFile: string = "../../../client/src/panels/social/social-store.js";
const decodeFile: string = "../../../client/src/panels/social/decode.js";
const { SocialStore } = await import(storeFile);
const { decodeSocialMessage } = await import(decodeFile);
const titleFile: string = "../../../client/src/ui/name-title.js";
const { nameTitle } = (await import(titleFile)) as { nameTitle(id: number, name: string): { text: string } | null };

/** The part of the client's own SocialStore used here. */
interface Store {
  guild: { id: number; name: string; master: boolean; notice: string; members: GuildInfoMember[] } | null;
  ranks: GuildRanks | null;
  guildProblem: string;
  prompt: { kind: string; from: string; guild: string } | null;
  lines: { kind: string; text: string }[];
  receive(f: Frame): boolean;
  foundGuild(name: string): boolean;
  act(action: "guildInvite", name: string): boolean;
  problem(action: "guildInvite", name: string): string | null;
  answer(yes: boolean): void;
  guildAsk(q: GuildRequest): void;
  guildKick(name: string): void;
  leaveGuild(): void;
  submit(raw: string): boolean;
}
interface Member extends Player {
  name: string;
  store: Store;
}

let server: TestServer;
let all: Member[] = [];
let round = 0;

before(async () => {
  server = await startTestServer();
});
after(() => server.stop());
beforeEach(() => {
  round++;
  for (const m of all) m.c.close();
  all = [];
});

/** Everything the server sent so far goes through each client, and so do the answers it gives by itself. */
async function settle(): Promise<void> {
  for (let i = 0; i < 4; i++) for (const m of all) if (!m.c.closed) for (const f of await ask(m.c)) m.store.receive(f);
}

async function enter(name: string, id: number): Promise<Member> {
  const { c, token, accountId } = await select(server, name);
  const store: Store = new SocialStore({ on() {}, send: (f: Frame) => c.send(f.id, f.body), openText: () => true, chatChars: () => 180 });
  const enterFrame = { id: ClientMessage.SelectCharacter, body: encodeSelectCharacter(name, token, 1, id, server.app.ctx.enc) };
  for (const f of await ask(c, enterFrame, loaded())) store.receive(f);
  const m = { c, s: server.app.ctx.online.get(accountId)!, id, name, store };
  all.push(m);
  await settle();
  return m;
}

const join1 = async (name: string): Promise<Member> => enter(name, await create(server, name));

const people = async (n: number): Promise<Member[]> => {
  const out: Member[] = [];
  for (let i = 0; i < n; i++) out.push(await join1(`lxg${round}n${i}`));
  return out;
};

const fresh = (): void => {
  limitsUsed.clear();
};

async function found(m: Member, name: string): Promise<string> {
  fresh();
  if (m.store.foundGuild(name)) await settle();
  return m.store.guildProblem;
}

async function invite(from: Member, to: Member, yes = true): Promise<void> {
  fresh();
  assert.equal(from.store.problem("guildInvite", to.name), null);
  from.store.act("guildInvite", to.name);
  await settle();
  assert.equal(to.store.prompt?.kind, "guild");
  to.store.answer(yes);
  await settle();
}

/** The first one is the master, the others are Associates. */
async function guildOfSize(n: number): Promise<Member[]> {
  const members = await people(n);
  assert.equal(await found(members[0]!, `Guild ${round}`), "");
  for (const m of members.slice(1)) await invite(members[0]!, m);
  return members;
}

async function asks(m: Member, q: GuildRequest): Promise<string> {
  fresh();
  const lines = m.store.lines.length;
  m.store.guildAsk(q);
  await settle();
  return m.store.lines.slice(lines).map((l) => l.text).join("|");
}

const says = async (m: Member, line: string): Promise<string> => {
  fresh();
  const lines = m.store.lines.length;
  m.store.submit(line);
  await settle();
  return m.store.lines.slice(lines).map((l) => l.text).join("|");
};

const said = (m: Member): string[] => m.store.lines.map((l) => l.text);
const roster = (m: Member): string[] | undefined => m.store.guild?.members.map((x) => x.name);
const rank = (seenBy: Member, m: Member): number | undefined => seenBy.store.ranks?.members.find((x) => x.key === m.id)?.rank;
const inDb = async (m: Member) => (await server.app.ctx.db.select().from(guildMembers).where(eq(guildMembers.characterId, m.id)))[0];
const guildRow = async (id: number) => (await server.app.ctx.db.select().from(guilds).where(eq(guilds.id, id)))[0];
const offline = async (m: Member): Promise<void> => {
  m.c.close();
  for (let i = 0; i < 100 && server.app.ctx.online.get(m.s.accountId) === m.s; i++) await new Promise((r) => setTimeout(r, 20));
  assert.notEqual(server.app.ctx.online.get(m.s.accountId), m.s);
};

const RANK_NO = "Your guild rank does not allow that.";
const ONLY_MASTER = "Only the guild master can do that.";

test("every frame comes out of the other side's decoder as it went in, at the client's offsets", () => {
  const trip = (id: number, body: Uint8Array) => decodeSocialMessage({ id, body });
  const member = (key: number, online: boolean): GuildInfoMember =>
    ({ key, name: `라크${key}`, title: "가나다라마바사아", master: key === 5, classId: 3, level: 44, mapId: MIODEN, online });
  const info = { id: 7, name: "라크 길드", master: true, notice: "Chào 한 \u{1F600}", members: [member(5, true), member(6, false)] };
  const body = encodeGuildInfo(5, info);
  assert.deepEqual(trip(GuildFrame.info, body), { t: "guildInfo", ...info });
  assert.equal(body.length, 342 + 2 * 66 - 4);
  const r = new Reader({ id: GuildFrame.info, body });
  assert.deepEqual([r.u32(20), r.u8(40), r.u8(341), r.u32(362), r.u16(342 + 66 + 63), r.u8(342 + 66 + 65)], [7, 1, 2, 5, MIODEN, 0]);
  // Cut at a whole character, never into the member count.
  assert.equal(trip(GuildFrame.info, encodeGuildInfo(5, { ...info, notice: "한".repeat(60) })).notice, "한".repeat(58));

  const action = { key: 5, type: 7, result: 1, guildId: 9, name: "라크 길드" };
  const actionBody = encodeGuildAction(5, action);
  assert.deepEqual(trip(GuildFrame.action, actionBody), { t: "guildMsg", ...action });
  assert.equal(actionBody.length, 48);
  assert.deepEqual([16, 20, 24, 28].map((at) => new Reader({ id: GuildFrame.action, body: actionBody }).u32(at)), [5, 7, 1, 9]);

  const ranks: GuildRanks = {
    ...{ t: "guildRanks", id: 7, max: 10, name: "라크 길드", leave: 0, disband: 0, names: ["", "Boss", "", "", "", ""] },
    ...{ rights: FIRST_RIGHTS, notices: ["a", "", "Chào"], members: [{ key: 5, rank: 0, title: "가" }] },
  };
  for (const m of [ranks, { t: "guildHello", name: { letters: 10, bytes: 30 } }, { t: "guildTag", id: 7, name: "라크 길드" }] as const) {
    const f = encodeGuildMessage(m);
    assert.equal(f.id, GUILD_MESSAGE);
    assert.deepEqual(trip(f.id, f.body), m);
  }

  const requests: GuildRequest[] = [
    { op: "ready" },
    { op: "decline" },
    { op: "found", text: "길드" },
    { op: "up", key: 5 },
    { op: "down", key: 5 },
    { op: "title", key: 5, text: "x" },
    { op: "master", key: 5, text: "x" },
    { op: "notice", n: 3, text: "" },
    { op: "rights", rank: 5, rights: 511 },
    { op: "name", rank: 0, text: "x" },
  ];
  for (const q of requests) assert.deepEqual(decodeGuildRequest(encodeGuildRequest(q)), q);
  for (const bad of [null, [], "x", {}, { op: "toString" }, { op: "found" }, { op: "up", key: "5" }, { op: "up", key: -1 }, { op: "up", key: 1.5 }, { op: "rights", rank: 1 }]) {
    assert.equal(decodeGuildRequest(encodeGuildRequest(bad as unknown as GuildRequest)), null, JSON.stringify(bad));
  }
  assert.equal(decodeGuildRequest({ id: GUILD_MESSAGE, body: new Uint8Array(3) }), null);

  assert.deepEqual(GUILD_INVITE_PATTERN.exec(guildInviteText("라크", "My guild"))?.slice(1), ["라크", "My guild"]);
});

test("everybody near reads the guild's name over a member's head, whoever comes later too, until it is out", async () => {
  // All clients of this test share the one list of names, so each step is told anew.
  const [a, b] = (await people(2)) as [Member, Member];
  const tags = async (m: Member) =>
    (await ask(m.c)).flatMap((f) => {
      m.store.receive(f);
      const g = decodeSocialMessage(f);
      return g?.t === "guildTag" ? [[g.id, g.name]] : [];
    });
  const name = `Tag ${round}`;
  for (let i = 0; i < 100 && !worldOf(server.app.ctx).watchers(worldOf(server.app.ctx).playerOf(a.s)!).includes(b.s); i++) await new Promise((r) => setTimeout(r, 20));
  await settle();
  assert.equal(nameTitle(a.id, a.name), null);
  fresh();
  a.store.foundGuild(name);
  await tags(a);
  assert.deepEqual(await tags(b), [[a.id, name]]);
  assert.equal(nameTitle(a.id, a.name)?.text, `[${name}]`);

  const w = worldOf(server.app.ctx);
  await w.relook(a.s);
  assert.deepEqual(await tags(b), [[a.id, name]], "told again after it appeared anew");
  a.store.leaveGuild();
  await tags(a);
  assert.deepEqual(await tags(b), [[a.id, ""]]);
  assert.equal(nameTitle(a.id, a.name), null);
  await w.relook(a.s);
  assert.deepEqual(await tags(b), []);
});

test("founding makes the founder the master; names are checked and unique in any letter case", async () => {
  const [a, b] = await people(2);
  const name = `Lions ${round}`;
  assert.equal(await found(a!, name), "");
  assert.deepEqual([a!.store.guild!.name, a!.store.guild!.master, rank(a!, a!)], [name, true, 0]);
  const row = (await guildRow(a!.store.guild!.id))!;
  assert.deepEqual([row.name, row.masterId, (await inDb(a!))!.rank], [name, a!.id, 0]);

  assert.equal(await found(b!, name.toUpperCase()), "That guild name is taken.");
  for (const bad of ["Tiger!", "a  b", "Tướng", "a.b", "<b>"]) assert.equal(await found(b!, bad), "A guild name has only letters and digits.", bad);
  // Past the client's own check.
  for (const bad of ["", "   ", "x".repeat(11), "x".repeat(900)]) assert.match(await asks(b!, { op: "found", text: bad }), /1 to 10 characters/);
  assert.equal(b!.store.guild, null);

  assert.equal(await asks(a!, { op: "found", text: "Second" }), "You are in a guild already.");
  assert.equal(a!.store.guild!.name, name);

  await whileFailing(server.app.ctx.db, "insert", "guild_members", async () => {
    assert.match(await found(b!, "Unlucky"), /could not be founded/);
  });
  assert.ok(!(await server.app.ctx.db.select().from(guilds)).some((g) => g.name === "Unlucky"));

  // The binary frame, for a client that was told no name limit.
  fresh();
  for (const f of await ask(b!.c, { id: GuildFrame.action, body: encodeGuildAction(0, { key: 1, type: GuildActionType.found, result: 0, guildId: 0, name: "라크길드" }) })) b!.store.receive(f);
  assert.equal(b!.store.guild!.name, "라크길드");
});

test("founding costs what the server is set to, and is limited", async () => {
  const [a] = await people(1);
  const { config } = server.app.ctx;
  config.guildCost = 500;
  try {
    a!.s.char!.money = 499;
    assert.equal(await found(a!, "Rich"), "Founding a guild costs 500.");
    assert.equal(a!.s.char!.money, 499);
    a!.s.char!.money = 501;
    assert.equal(await found(a!, "Rich"), "");
    assert.equal(a!.s.char!.money, 1);
  } finally {
    config.guildCost = 0;
  }
  limitsUsed.clear();
  const tries: string[] = [];
  for (let i = 0; i < 6; i++) {
    a!.store.guildAsk({ op: "found", text: "Again" });
    await settle();
    tries.push(said(a!).at(-1)!);
  }
  assert.deepEqual(tries, [...Array(5).fill("You are in a guild already."), "You cannot do that now."]);
});

test("an invitation is accepted, declined, too late, or refused with the reason", async () => {
  const [a, b, c, d] = await people(4);
  assert.equal(await says(a!, `.ginvite ${b!.name}`), "You are in no guild.");
  assert.equal(await says(b!, ".gaccept"), "There is no open guild invitation.");
  await found(a!, `Guild ${round}`);

  await invite(a!, b!, false);
  assert.equal(b!.store.guild, null);
  assert.equal(said(a!).at(-1), `${b!.name} declined the guild invitation.`);
  assert.equal(await says(b!, ".gaccept"), "There is no open guild invitation.");

  await invite(a!, b!);
  for (const m of [a!, b!]) {
    assert.deepEqual(roster(m), [a!.name, b!.name]);
    assert.equal(said(m).at(-1), `${b!.name} joined the guild Guild ${round}.`);
  }
  assert.deepEqual([rank(a!, b!), b!.store.guild!.master, (await inDb(b!))!.rank], [5, false, 5]);

  assert.equal(await says(a!, ".ginvite Nobody"), "Nobody is not online.");
  await found(d!, `Other ${round}`);
  assert.equal(await says(a!, `.ginvite ${d!.name}`), `${d!.name} is in a guild already.`);

  // Two at once: the second hears that the player is busy.
  assert.equal(await says(a!, `.ginvite ${c!.name}`), `${c!.name} was invited.`);
  assert.equal(await says(d!, `.ginvite ${c!.name}`), "That player is busy.");
  const { invites } = guildOf(server.app.ctx) as unknown as { invites: Map<number, { until: number }> };
  invites.get(c!.id)!.until -= INVITE_MS;
  c!.store.answer(true);
  await settle();
  assert.equal(c!.store.guild, null);

  // The inviter lost the right while the question was open.
  await asks(a!, { op: "rights", rank: 5, rights: GuildRight.invite });
  await says(b!, `.ginvite ${c!.name}`);
  await says(a!, `.gkick ${b!.name}`);
  c!.store.answer(true);
  await settle();
  assert.equal(c!.store.guild, null);

  fresh();
  const answers: string[] = [];
  for (let i = 0; i < 4; i++) {
    a!.store.submit(".ginvite Nobody");
    await settle();
    answers.push(said(a!).at(-1)!);
  }
  assert.deepEqual(answers, [...Array(3).fill("Nobody is not online."), "You are inviting too fast. Please wait a moment."]);
});

test("a guild is full at ten, also for who was invited before", async () => {
  const members = await guildOfSize(GUILD_MAX - 1);
  const [x, y] = await people2();
  const master = members[0]!;
  for (const m of [x, y]) await says(master, `.ginvite ${m.name}`);
  x.store.answer(true);
  await settle();
  y.store.answer(true);
  await settle();
  assert.equal(roster(x)!.length, GUILD_MAX);
  assert.equal(y.store.guild, null);
  assert.equal(said(y).at(-1), "The guild is full.");
  assert.equal(await says(master, `.ginvite ${y.name}`), "The guild is full.");
});
const people2 = async (): Promise<[Member, Member]> => [await join1(`lxg${round}x`), await join1(`lxg${round}y`)];

test("the server refuses what a rank does not allow, whatever a client sends", async () => {
  const [a, b, c, d, e] = await guildOfSize(5);
  const id = a!.store.guild!.id;
  const before = JSON.stringify([await guildRow(id), await inDb(b!), await inDb(c!)]);
  const none: [GuildRequest, string][] = [
    [{ op: "up", key: c!.id }, RANK_NO],
    [{ op: "up", key: b!.id }, RANK_NO],
    [{ op: "down", key: a!.id }, RANK_NO],
    [{ op: "title", key: b!.id, text: "me" }, RANK_NO],
    [{ op: "title", key: a!.id, text: "him" }, RANK_NO],
    [{ op: "notice", n: 1, text: "hi" }, RANK_NO],
    [{ op: "rights", rank: 5, rights: 511 }, ONLY_MASTER],
    [{ op: "name", rank: 5, text: "Boss" }, ONLY_MASTER],
    [{ op: "master", key: b!.id, text: b!.name }, ONLY_MASTER],
  ];
  for (const [q, why] of none) assert.equal(await asks(b!, q), why, JSON.stringify(q));
  assert.equal(await says(b!, ".ginvite Nobody"), RANK_NO);
  assert.equal(await says(b!, ".gnotice hi"), RANK_NO);
  assert.equal(await says(b!, `.gkick ${c!.name}`), RANK_NO);
  assert.equal(JSON.stringify([await guildRow(id), await inDb(b!), await inDb(c!)]), before);

  // b up to vice master, c to elder; rank 0 is only handed over.
  for (let i = 0; i < 4; i++) assert.equal(await asks(a!, { op: "up", key: b!.id }), `${b!.name} was promoted in the guild.`);
  assert.equal(await asks(a!, { op: "up", key: b!.id }), RANK_NO);
  for (let i = 0; i < 3; i++) await asks(b!, { op: "up", key: c!.id });
  assert.equal(await asks(b!, { op: "up", key: c!.id }), RANK_NO, "not to one's own rank");
  assert.deepEqual([b!, c!, d!].map((m) => rank(e!, m)), [1, 2, 5]);
  assert.equal((await inDb(c!))!.rank, 2);

  // An elder of a new guild invites, removes and writes notices, below its own rank.
  assert.equal(await says(c!, `.gkick ${b!.name}`), `${b!.name} cannot be removed.`);
  assert.equal(await says(c!, `.gkick ${c!.name}`), `${c!.name} cannot be removed.`);
  assert.equal(await says(c!, ".gkick Nobody"), "Nobody cannot be removed.");
  assert.equal(await says(c!, `.gkick ${d!.name}`), `${c!.name} removed ${d!.name} from the guild.`);
  assert.equal(d!.store.guild, null);
  assert.equal(await asks(c!, { op: "up", key: e!.id }), RANK_NO);
  assert.equal(await asks(c!, { op: "notice", n: 2, text: "Chào \u0007all" }), `${c!.name} changed guild notice 2.`);
  assert.deepEqual(e!.store.ranks!.notices, ["", "Chào all", ""]);

  assert.equal(await asks(c!, { op: "title", key: c!.id, text: "Ông lớn" }), "");
  assert.equal(e!.store.ranks!.members.find((m) => m.key === c!.id)!.title, "Ông lớn");
  assert.equal(await asks(c!, { op: "title", key: c!.id, text: "x".repeat(9) }), "You cannot do that now.");

  // Ranks out of range, unknown rights and other guilds' members.
  for (const q of [
    { op: "rights", rank: 0, rights: 0 },
    { op: "rights", rank: 6, rights: 1 },
    { op: "rights", rank: 5, rights: 512 },
    { op: "name", rank: 6, text: "x" },
    { op: "name", rank: 1, text: "x".repeat(17) },
    { op: "notice", n: 0, text: "x" },
    { op: "notice", n: 4, text: "x" },
    { op: "notice", n: 1, text: "x".repeat(61) },
    { op: "master", key: b!.id, text: "somebody" },
    { op: "master", key: a!.id, text: a!.name },
  ] satisfies GuildRequest[]) assert.equal(await asks(a!, q), "You cannot do that now.", JSON.stringify(q));
  assert.equal(await asks(a!, { op: "up", key: d!.id }), RANK_NO, "not a member any more");

  await asks(a!, { op: "rights", rank: 5, rights: GuildRight.invite });
  await asks(a!, { op: "name", rank: 5, text: "Neuling" });
  assert.deepEqual([e!.store.ranks!.rights[5], e!.store.ranks!.names[5]], [GuildRight.invite, "Neuling"]);
  assert.equal(await says(e!, `.ginvite ${d!.name}`), `${d!.name} was invited.`);
});

test("leaving, handing over and disbanding", async () => {
  const [a, b, c] = await guildOfSize(3);
  const id = a!.store.guild!.id;
  c!.store.leaveGuild();
  await settle();
  assert.equal(c!.store.guild, null);
  assert.equal(said(c!).at(-1), `You are no longer in the guild Guild ${round}.`);
  assert.equal(said(b!).at(-1), `${c!.name} left the guild.`);
  assert.deepEqual([roster(a!), await inDb(c!)], [[a!.name, b!.name], undefined]);

  // Not about this guild: nobody loses one by an old window.
  const quit = (m: Member, guildId: number) => ask(m.c, { id: GuildFrame.action, body: encodeGuildAction(0, { key: m.id, type: 8, result: 0, guildId, name: "" }) });
  await quit(a!, id + 1);
  assert.ok(await guildRow(id));

  await asks(a!, { op: "master", key: b!.id, text: b!.name.toUpperCase() });
  assert.deepEqual([rank(a!, a!), rank(a!, b!), a!.store.guild!.master, b!.store.guild!.master], [1, 0, false, true]);
  assert.deepEqual([(await guildRow(id))!.masterId, (await inDb(a!))!.rank, (await inDb(b!))!.rank], [b!.id, 1, 0]);

  b!.store.leaveGuild();
  await settle();
  for (const m of [a!, b!]) {
    assert.equal(m.store.guild, null);
    assert.equal(said(m).at(-1), `The guild Guild ${round} was disbanded.`);
    assert.equal(await inDb(m), undefined);
  }
  assert.equal(await guildRow(id), undefined);
  assert.equal(await found(a!, `Guild ${round}`), "", "the name is free again");
});

test("a member whose name the roster frame cuts can be removed as the client shows it", async () => {
  const [a] = await people(1);
  await found(a!, `Guild ${round}`);
  // Longer than an account's name may be.
  const account = `lxg${round}long`;
  const id = await create(server, account);
  const name = `Lxg${round}abcdefghijklmnop`.slice(0, 19);
  await server.app.ctx.db.update(characters).set({ name }).where(eq(characters.id, id));
  const long = Object.assign(await enter(account, id), { name });
  await invite(a!, long);
  const shown = roster(a!)![1]!;
  assert.deepEqual(shown, name.slice(0, 15));
  a!.store.guildKick(shown);
  await settle();
  assert.deepEqual([roster(a!), long.store.guild], [[a!.name], null]);
});

test("guild chat reaches the guild's readers and nobody else, and needs the right to write", async () => {
  const [a, b, c] = await guildOfSize(3);
  const [x, y] = await people2();
  await found(x, `Other ${round}`);
  const heard = (text: string): Member[] => all.filter((m) => said(m).includes(text));
  await says(b!, "/g hello guild");
  assert.deepEqual(heard("hello guild"), [a, b, c]);
  await says(x, "/g other guild");
  assert.deepEqual(heard("other guild"), [x]);
  const raw = encodeChat(0, ChatType.guild, "", "", "let me in", undefined, true, 180);
  assert.ok((await ask(y.c, { id: ClientMessage.Chat, body: raw })).some((f) => f.id === ServerMessage.Announce));

  await asks(a!, { op: "up", key: c!.id });
  await asks(a!, { op: "rights", rank: 5, rights: GuildRight.talk });
  await says(b!, "/g deaf");
  await says(c!, "/g not for b");
  assert.deepEqual([heard("deaf"), heard("not for b")], [[a, b, c], [a, c]]);
  await asks(a!, { op: "rights", rank: 5, rights: GuildRight.listen });
  assert.equal(await says(b!, "/g mute"), RANK_NO);
  assert.deepEqual(heard("mute"), []);
});

test("the roster follows who is online, levels and maps, and a relog brings the guild back", async () => {
  const [a, b] = await guildOfSize(2);
  let now = worldOf(server.app.ctx).now();
  const seen = async (): Promise<GuildInfoMember> => {
    guildOf(server.app.ctx).tick((now += NEWS_MS));
    await settle();
    return a!.store.guild!.members.find((m) => m.key === b!.id)!;
  };
  assert.deepEqual(await seen(), { key: b!.id, name: b!.name, title: "", master: false, classId: 1, level: 1, mapId: MIODEN, online: true });
  b!.s.char!.level = 9;
  assert.equal((await seen()).level, 9);
  // Whoever changed nothing is not told about again.
  guildOf(server.app.ctx).tick((now += NEWS_MS));
  assert.ok(!(await ask(a!.c)).some((f) => f.id === GuildFrame.info));

  await offline(b!);
  const gone = await seen();
  assert.deepEqual([gone.online, gone.level], [false, 9]);
  const back = await enter(b!.name, b!.id);
  assert.deepEqual([back.store.guild!.name, roster(back), (await seen()).online], [`Guild ${round}`, [a!.name, b!.name], true]);
});

test("deleting the master's character hands the guild on, deleting the last member ends it", async () => {
  const [a, b, c] = await guildOfSize(3);
  const id = a!.store.guild!.id;
  await asks(a!, { op: "up", key: c!.id });
  const remove = async (m: Member, charId: number): Promise<void> => {
    if (!m.c.closed) await offline(m);
    const { c: conn } = await select(server, m.name);
    await ask(conn, { id: ClientMessage.DeleteCharacter, body: encodeDeleteCharacter(0, charId, PASSWORD, server.app.ctx.enc) });
    conn.close();
  };
  // Somebody else's character is not theirs to delete, nor to take out of its guild.
  const [x] = await people2();
  await remove(x, b!.id);
  assert.equal((await inDb(b!))!.guildId, id);

  await remove(a!, a!.id);
  await settle();
  assert.deepEqual([roster(b!), rank(b!, c!), c!.store.guild!.master], [[b!.name, c!.name], 0, true]);
  assert.equal((await guildRow(id))!.masterId, c!.id);

  await remove(c!, c!.id);
  await remove(b!, b!.id);
  assert.equal(await guildRow(id), undefined);
  assert.equal(await found(x, `Guild ${round}`), "");
});

test("a guild survives a restart and a new seed of the game data", async () => {
  const [mem, dataDir] = [server, mkdtempSync(join(tmpdir(), "laxelore-guild-"))];
  try {
    server = await startTestServer({ dataDir });
    const [a, b] = await guildOfSize(2);
    await asks(a!, { op: "up", key: b!.id });
    await asks(a!, { op: "title", key: b!.id, text: "Tướng" });
    await asks(a!, { op: "notice", n: 3, text: "Chào" });
    await asks(a!, { op: "name", rank: 4, text: "Freund" });
    await asks(a!, { op: "rights", rank: 4, rights: 3 });
    const { ranks } = a!.store;
    assert.equal(ranks!.members[1]!.title, "Tướng");
    await server.stop();
    all = [];

    // Seeds again, too.
    server = await startTestServer({ dataDir });
    const again = await enter(b!.name, b!.id);
    assert.deepEqual(again.store.ranks, ranks);
    assert.deepEqual(again.store.guild!.members.map((m) => [m.name, m.master, m.online]), [[a!.name, true, false], [b!.name, false, true]]);
    assert.ok(said(again).includes("Guild notice: Chào"));
  } finally {
    await server.stop();
    server = mem;
    all = [];
    rmSync(dataDir, { recursive: true, force: true });
  }
});

test("logging in again gives no new tries to found or invite", async () => {
  const [a] = await people(1);
  await found(a!, `Guild ${round}`);
  fresh();
  const last = async (m: Member, act: () => void): Promise<string> => {
    act();
    await settle();
    return said(m).at(-1)!;
  };
  const invites = (m: Member) => last(m, () => void m.store.submit(".ginvite Nobody"));
  const founds = (m: Member) => last(m, () => m.store.guildAsk({ op: "found", text: "Again" }));
  for (let i = 0; i < 3; i++) assert.equal(await invites(a!), "Nobody is not online.");
  for (let i = 0; i < 5; i++) assert.equal(await founds(a!), "You are in a guild already.");
  await offline(a!);
  const back = await enter(a!.name, a!.id);
  assert.equal(await invites(back), "You are inviting too fast. Please wait a moment.");
  assert.equal(await founds(back), "You cannot do that now.");
});

test("a second login, the character list and a change of map keep one place in the guild", async () => {
  const [a, b] = await guildOfSize(2);
  const { ctx } = server.app;
  const once = async (who: Member, what: string, mapId = MIODEN): Promise<void> => {
    guildOf(ctx).tick(Infinity);
    (guildOf(ctx) as unknown as { nextNews: number }).nextNews = 0;
    await settle();
    assert.deepEqual(guildOf(ctx).of(b!.id)!.members.map((m) => m.session), [a!.s, who.s], what);
    for (const m of [a!, who]) {
      assert.deepEqual(m.store.guild!.members.map((x) => [x.key, x.online, x.mapId]), [[a!.id, true, MIODEN], [b!.id, true, mapId]], what);
      assert.equal(m.store.ranks!.members.length, 2, what);
    }
    const line = `hello ${what}`;
    await says(a!, `/g ${line}`);
    assert.equal(said(who).filter((l) => l === line).length, 1, what);
  };

  // The first one is still on when the next logs in.
  all = all.filter((m) => m !== b);
  const second = await enter(b!.name, b!.id);
  assert.equal(b!.s.phase, "closed");
  await once(second, "second login");

  await ask(second.c, { id: ClientMessage.ProcessRequest, body: encodeProcessRequest(second.id, ProcessRequest.returnToCharacterSelect) });
  const again = { id: ClientMessage.SelectCharacter, body: encodeSelectCharacter(b!.name, second.s.token, 1, b!.id, ctx.enc) };
  for (const f of await ask(second.c, again, loaded())) second.store.receive(f);
  await once(second, "character list");

  assert.ok(await worldOf(ctx).teleport(second.s, TWILIGHT, { x: 300 * CELL, y: 300 * CELL }));
  await once(second, "between two maps", TWILIGHT);
  for (const f of await ask(second.c, loaded())) second.store.receive(f);
  await once(second, "on the new map", TWILIGHT);
});

test("a rare drop is told to the owner, its party and its whole guild, and to nobody else", async (t) => {
  const { ctx } = server.app;
  const combat = combatOf(ctx);
  const [a, b] = await guildOfSize(2);
  const [friend, other] = await people2();
  t.mock.method(partyOf(ctx), "online", (s: GameSession) => (s === a!.s ? [a!.s, friend.s] : undefined));
  t.mock.method(combat, "rng", () => 0.00005);
  const m = (await worldOf(ctx).spawnOnce(a!.s, 10001))!;
  await combat.killed(a!.s, m);
  await settle();
  const told = (who: Member): string[] => said(who).filter((l) => l.startsWith("Rare drop"));
  const lines = levelDrops(m.level).filter((d) => d.announce).map((d) => `Rare drop for ${a!.name}: ${d.name}`);
  assert.ok(lines.length);
  assert.deepEqual([a!, b!, friend, other].map(told), [lines, lines, lines, []]);
});
