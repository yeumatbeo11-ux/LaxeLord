import { eq } from "drizzle-orm";
import { ClientMessage, OPEN_TEXT } from "@laxelore/protocol/ids.js";
import { promotedClass } from "@laxelore/protocol/promotion.js";
import { decodeDeleteCharacter } from "@laxelore/protocol/wire.js";
import type { ServerContext } from "./context.js";
import type { GameSession } from "./session.js";
import { gameClosed } from "./process.js";
import {
  classTemplate,
  deleteCharacter,
  insertCharacter,
  listCharacters,
  loadCharacter,
  nameTaken,
} from "./characters.js";
import { CreateError, MAX_CHARACTERS, checkName, checkStats, startKit, startPosition } from "./creation.js";
import { LoginError, throttled } from "./login.js";
import { PER_IP, countFailure, lockedOut } from "./login-throttle.js";
import { verifyPassword } from "./password.js";
import { accounts } from "./schema.js";
import { acceptFirst, npcOf } from "../game/npc/index.js";
import { maps } from "../game/world/schema.js";
import { characterList, deleteCharacterResult, logout, makeCharacterResult, openText, userLoginPos } from "./wire.js";

export const LogoutReason = { another: 2, placement: 3 } as const;

export const CHAT_CHARS = 180;

export function registerSelect(ctx: ServerContext): void {
  const sendList = async (s: GameSession): Promise<void> => {
    s.send(characterList(s.accountId, 0, await listCharacters(ctx.db, s.accountId), ctx.enc));
  };

  const tokenOk = (s: GameSession, token: number): boolean => token !== 0 && token === s.token;

  ctx.on(
    ClientMessage.GameServerLogin,
    async (s, r) => {
      // Kicked while this was queued: taking the account back would make both logins wait on each other.
      if (!s.conn.isOpen) return;
      const token = r.u32(4);
      // Counted apart from wrong passwords, so those do not keep out who has just logged in from the same address.
      const guesses = `token ${s.conn.remote}`;
      // A session's own token is no guess: the way back to the character list stays open.
      if (!tokenOk(s, token) && lockedOut(guesses)) return s.send(characterList(0, LoginError.tooMany, [], ctx.enc));
      const owner = ctx.tokens.get(token) ?? (tokenOk(s, token) ? { accountId: s.accountId, account: s.account } : undefined);
      if (!owner) {
        countFailure(guesses, PER_IP);
        return s.send(characterList(0, 1, [], ctx.enc));
      }
      // Checked again after the login: the last place may have gone in between.
      if (ctx.seats.fullFor(owner.accountId, ctx.config.maxUsers)) return s.send(characterList(0, LoginError.failed, [], ctx.enc));
      const other = ctx.online.get(owner.accountId);
      if (other && other !== s) {
        other.send(logout(LogoutReason.another));
        other.conn.close(1000, "another login");
      }
      ctx.tokens.renew(token);
      Object.assign(s, { accountId: owner.accountId, account: owner.account, token, phase: "select" as const });
      ctx.online.set(owner.accountId, s);
      ctx.seats.release(owner.accountId);
      // The old session's last save has to land before this one can load the character.
      if (other && other !== s) await other.conn.enqueue("kick", () => gameClosed(ctx, other));
      await sendList(s);
    },
    ["auth", "select"],
  );

  ctx.on(OPEN_TEXT, (s) => s.send(openText(CHAT_CHARS, false)), ["select", "loading", "world"]);

  ctx.on(
    ClientMessage.MakeCharacter,
    async (s, r) => {
      const name = r.text(8, 20);
      const classId = r.u8(29);
      const fail = (code: number): void => s.send(makeCharacterResult(s.accountId, code, 0, classId));
      if (!tokenOk(s, r.u32(4))) return fail(CreateError.failed);
      const nameError = checkName(name, ctx.enc);
      if (nameError) return fail(nameError);
      const stats = [r.u16(30), r.u16(32), r.u16(34), r.u16(36), r.u16(38)];
      const t = await classTemplate(ctx.db, classId);
      if (!t || t.tribe !== r.u8(28) || !checkStats(t, stats)) return fail(CreateError.failed);
      const list = await listCharacters(ctx.db, s.accountId);
      if (list.length >= MAX_CHARACTERS) return fail(CreateError.full);
      // Staff rights go by name: a name in STAFF without a character must not go to whoever makes it first.
      const reserved = ctx.config.staff.some((n) => n.toLowerCase() === name.toLowerCase());
      if (reserved || (await nameTaken(ctx.db, name))) return fail(CreateError.taken);
      let slot = 1;
      while (list.some((c) => c.slot === slot)) slot++;
      const [strength, condition, agility, intelligence, wisdom] = stats as [number, number, number, number, number];
      const pos = await startPosition(ctx.db, classId);
      const kit = await startKit(ctx.db, t);
      const base = {
        accountId: s.accountId,
        slot,
        name,
        tribe: t.tribe,
        classId,
        level: 1,
        gender: r.u8(40),
        face: r.u8(41),
        hairStyle: r.u8(42),
        hairColor: r.u8(43),
        eye: r.u8(44),
        bodySize: r.u8(45),
        strength,
        condition,
        agility,
        intelligence,
        wisdom,
        mapId: pos.mapId,
        x: pos.x,
        y: pos.y,
        skills: kit.skills,
        quickBar: kit.quickBar,
      };
      const derived = ctx.rules.deriveStats(base);
      // Loaded before the transaction: inside it, a read on the outer connection would wait forever.
      const npcData = await npcOf(ctx).tables();
      try {
        const made = await ctx.db.transaction(async (tx) => {
          const c = await insertCharacter(tx, { ...base, hp: derived.maxHp, mp: derived.maxMp }, kit.items);
          await acceptFirst(npcData, tx, c);
          return c;
        });
        s.send(makeCharacterResult(s.accountId, 0, made.id, classId));
      } catch (e) {
        console.error("[create]", e);
        fail((await nameTaken(ctx.db, name)) ? CreateError.taken : CreateError.failed);
      }
    },
    ["select"],
  );

  ctx.on(
    ClientMessage.DeleteCharacter,
    async (s, r) => {
      const { charId, password } = decodeDeleteCharacter(r);
      const error = await throttled(s.conn.remote, s.accountId, async () => {
        const [acc] = await ctx.db.select({ hash: accounts.passwordHash }).from(accounts).where(eq(accounts.id, s.accountId));
        return acc && (await verifyPassword(password, acc.hash)) ? 0 : LoginError.password;
      });
      if (error) return s.send(deleteCharacterResult(s.accountId, error, charId));
      const own = await loadCharacter(ctx.db, s.accountId, charId);
      if (own) {
        for (const ask of ctx.hooks.mayDeleteCharacter) {
          const why = await ask(charId);
          if (why) return s.send(deleteCharacterResult(s.accountId, why, charId));
        }
        for (const fn of ctx.hooks.deleteCharacter) await fn(charId);
      }
      const ok = own !== undefined && (await deleteCharacter(ctx.db, s.accountId, charId));
      s.send(deleteCharacterResult(s.accountId, ok ? 0 : 1, charId));
    },
    ["select"],
  );

  ctx.on(
    ClientMessage.SelectCharacter,
    async (s, r) => {
      const charId = r.u32(42);
      const char = tokenOk(s, r.u32(36)) ? await loadCharacter(ctx.db, s.accountId, charId) : undefined;
      if (!char) return s.send(logout(LogoutReason.placement));
      const [map] = await ctx.db.select({ id: maps.id }).from(maps).where(eq(maps.id, char.mapId));
      if (!map) {
        const pos = await startPosition(ctx.db, char.classId);
        console.warn(`[select] ${char.name} (${char.id}) was on map ${char.mapId}, which does not exist: moved to the start on map ${pos.mapId}`);
        Object.assign(char, pos);
      }
      // For who passed the level before there were promotions.
      char.classId = promotedClass(char.classId, char.level);
      s.char = char;
      s.phase = "loading";
      s.send(userLoginPos(char.mapId, char.x, char.y));
    },
    ["select"],
  );
}
