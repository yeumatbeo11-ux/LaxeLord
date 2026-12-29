import type { Frame } from "@laxelore/protocol/framing.js";
import type { GameSession } from "./session.js";

export type Ticker = (dtMs: number, now: number) => void | Promise<void>;

export class World {
  readonly tickMs: number;
  private readonly rooms = new Map<number, Set<GameSession>>();
  private readonly where = new Map<GameSession, number>();
  private readonly tickers: Ticker[] = [];
  private timer: ReturnType<typeof setInterval> | undefined;
  private last = 0;
  private objectIds = 0x4000_0000;
  private running = false;

  constructor(tickMs = 100) {
    this.tickMs = tickMs;
  }

  nextObjectId(): number {
    return ++this.objectIds;
  }

  join(s: GameSession, mapId: number): void {
    this.leave(s);
    let room = this.rooms.get(mapId);
    if (!room) this.rooms.set(mapId, (room = new Set()));
    room.add(s);
    this.where.set(s, mapId);
  }

  leave(s: GameSession): void {
    const mapId = this.where.get(s);
    if (mapId === undefined) return;
    this.rooms.get(mapId)?.delete(s);
    this.where.delete(s);
  }

  mapOf(s: GameSession): number | undefined {
    return this.where.get(s);
  }

  playersIn(mapId: number): GameSession[] {
    return [...(this.rooms.get(mapId) ?? [])];
  }

  broadcast(mapId: number, f: Frame | Frame[], except?: GameSession): void {
    const frames = Array.isArray(f) ? f : [f];
    for (const s of this.rooms.get(mapId) ?? []) if (s !== except) s.sendAll(frames);
  }

  onTick(fn: Ticker): void {
    this.tickers.push(fn);
  }

  start(): void {
    if (this.timer) return;
    this.last = performance.now();
    this.timer = setInterval(() => void this.tick(), this.tickMs);
    this.timer.unref?.();
  }

  stop(): void {
    clearInterval(this.timer);
    this.timer = undefined;
  }

  private async tick(): Promise<void> {
    if (this.running) return;
    this.running = true;
    const now = performance.now();
    const dt = now - this.last;
    this.last = now;
    try {
      for (const fn of this.tickers) await fn(dt, now);
    } catch (e) {
      console.error("[tick]", e);
    } finally {
      this.running = false;
    }
  }
}
