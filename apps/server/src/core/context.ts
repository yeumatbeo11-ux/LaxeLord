import { TextCodec } from "@laxelore/protocol/text-codec.js";
import type { Config } from "../config.js";
import type { Db } from "../db/client.js";
import { Registry, type GameHandler, type LoginHandler } from "./registry.js";
import { CharacterSaves } from "./saves.js";
import { Seats } from "./seats.js";
import type { GameSession, Phase } from "./session.js";
import { Tokens } from "./tokens.js";
import { World, type Ticker } from "./world.js";
import { deriveStats, type DeriveStats } from "./stats.js";

export type Hook = (s: GameSession) => void | Promise<void>;

export class Hooks {
  readonly enterWorld: Hook[] = [];
  readonly leaveWorld: Hook[] = [];
  /** Asked before anything of a character is deleted: 0, or the result code that tells its player why it stays. */
  readonly mayDeleteCharacter: ((charId: number) => Promise<number>)[] = [];
  /** Run before the character is deleted; one that throws keeps it. */
  readonly deleteCharacter: ((charId: number) => Promise<void>)[] = [];

  async run(list: Hook[], s: GameSession): Promise<void> {
    for (const fn of list) {
      try {
        await fn(s);
      } catch (e) {
        console.error("[hook]", e);
      }
    }
  }
}

export class ServerContext {
  readonly config: Config;
  readonly db: Db;
  readonly enc = new TextCodec("euc-kr");
  readonly registry = new Registry(this.enc);
  readonly hooks = new Hooks();
  readonly world = new World();
  readonly tokens = new Tokens();
  readonly saves: CharacterSaves;
  readonly online = new Map<number, GameSession>();
  readonly seats = new Seats(this.online);
  rules: { deriveStats: DeriveStats } = { deriveStats };

  constructor(config: Config, db: Db) {
    this.config = config;
    this.db = db;
    this.saves = new CharacterSaves(db);
  }

  /** The player in the world with that name, in any letter case. */
  inWorld(name: string): GameSession | undefined {
    const wanted = name.toLowerCase();
    return [...this.online.values()].find((o) => o.phase === "world" && o.char?.name.toLowerCase() === wanted);
  }

  on(id: number, fn: GameHandler, phases?: readonly Phase[]): void {
    this.registry.game(id, fn, phases);
  }

  onLogin(id: number, fn: LoginHandler): void {
    this.registry.login(id, fn);
  }

  onTick(fn: Ticker): void {
    this.world.onTick(fn);
  }

  onEnterWorld(fn: Hook): void {
    this.hooks.enterWorld.push(fn);
  }

  onLeaveWorld(fn: Hook): void {
    this.hooks.leaveWorld.push(fn);
  }

  onMayDeleteCharacter(fn: (charId: number) => Promise<number>): void {
    this.hooks.mayDeleteCharacter.push(fn);
  }

  onDeleteCharacter(fn: (charId: number) => Promise<void>): void {
    this.hooks.deleteCharacter.push(fn);
  }
}
