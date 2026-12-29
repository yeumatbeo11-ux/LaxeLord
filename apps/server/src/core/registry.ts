import { Reader } from "@laxelore/protocol/reader.js";
import type { Frame } from "@laxelore/protocol/framing.js";
import type { TextCodec } from "@laxelore/protocol/text-codec.js";
import type { GameSession, LoginSession, Phase } from "./session.js";

type Result = boolean | void | Promise<boolean | void>;
export type GameHandler = (s: GameSession, r: Reader, f: Frame) => Result;
export type LoginHandler = (s: LoginSession, r: Reader, f: Frame) => Result;

/** The ids come from the client: without an end to it, made-up ones would fill the log and the memory. */
const MAX_UNKNOWN = 500;

interface GameEntry {
  fn: GameHandler;
  phases: readonly Phase[];
}

export class Registry {
  private readonly gameHandlers = new Map<number, GameEntry[]>();
  private readonly loginHandlers = new Map<number, LoginHandler[]>();
  private readonly unknown = new Set<string>();
  private readonly enc: TextCodec;

  constructor(enc: TextCodec) {
    this.enc = enc;
  }

  game(id: number, fn: GameHandler, phases: readonly Phase[] = ["world"]): void {
    const list = this.gameHandlers.get(id) ?? [];
    list.push({ fn, phases });
    this.gameHandlers.set(id, list);
  }

  login(id: number, fn: LoginHandler): void {
    const list = this.loginHandlers.get(id) ?? [];
    list.push(fn);
    this.loginHandlers.set(id, list);
  }

  async dispatchGame(s: GameSession, f: Frame): Promise<void> {
    const list = this.gameHandlers.get(f.id)?.filter((e) => e.phases.includes(s.phase));
    if (!list?.length) return this.miss("/game", f, s.phase);
    for (const e of list) if ((await e.fn(s, new Reader(f, this.enc), f)) === true) return;
  }

  async dispatchLogin(s: LoginSession, f: Frame): Promise<void> {
    const list = this.loginHandlers.get(f.id);
    if (!list?.length) return this.miss("/login", f, "login");
    for (const fn of list) if ((await fn(s, new Reader(f, this.enc), f)) === true) return;
  }

  private miss(path: string, f: Frame, phase: string): void {
    const key = `${path} ${f.id} ${phase}`;
    if (this.unknown.has(key) || this.unknown.size >= MAX_UNKNOWN) return;
    this.unknown.add(key);
    if (process.env.LOG_UNHANDLED !== "0") console.log(`[no handler] ${path} id=${f.id} phase=${phase} (${f.body.length}B)`);
  }
}
