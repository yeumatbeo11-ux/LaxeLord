import type { Frame } from "@laxelore/protocol/framing.js";
import type { Connection } from "./connection.js";
import type { characters } from "./schema.js";

export type CharacterRow = typeof characters.$inferSelect;

export class LoginSession {
  readonly conn: Connection;
  accountId = 0;
  account = "";
  token = 0;

  constructor(conn: Connection) {
    this.conn = conn;
  }

  send(f: Frame): void {
    this.conn.send(f);
  }
}

export type Phase = "auth" | "select" | "loading" | "world" | "closed";

export class GameSession {
  readonly conn: Connection;
  phase: Phase = "auth";
  accountId = 0;
  account = "";
  token = 0;
  char: CharacterRow | undefined;
  private readonly bag = new Map<string, unknown>();

  constructor(conn: Connection) {
    this.conn = conn;
  }

  get charId(): number {
    return this.char?.id ?? 0;
  }

  get objectId(): number {
    return this.char?.id ?? this.accountId;
  }

  send(f: Frame): void {
    this.conn.send(f);
  }

  sendAll(frames: Iterable<Frame>): void {
    this.conn.sendAll(frames);
  }

  state<T>(key: string, init: () => T): T {
    if (!this.bag.has(key)) this.bag.set(key, init());
    return this.bag.get(key) as T;
  }

  dropState(key: string): void {
    this.bag.delete(key);
  }
}
