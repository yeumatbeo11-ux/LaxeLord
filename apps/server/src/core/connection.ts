import type { WebSocket } from "ws";
import { FrameDecoder, encodeFrame, type Frame } from "@laxelore/protocol/framing.js";
import type { Config } from "../config.js";

export type Path = "/login" | "/game";

const MAX_BUFFERED = 1 << 20;
/** How many seconds of messages may arrive at once, as they do after a network stall. */
const BURST_SECONDS = 10;
export const MAX_MISSED_PINGS = 3;

/** What only broken client data causes: a read past the end of the body, or a value the database cannot hold (SQLSTATE class 22). */
const isMalformed = (e: unknown): boolean =>
  e instanceof RangeError || String((e as { cause?: { code?: unknown } } | undefined)?.cause?.code).startsWith("22");

export type Limits = Pick<Config, "frameRate" | "maxBadFrames">;

let nextId = 1;

export class Connection {
  readonly id = nextId++;
  readonly path: Path;
  readonly remote: string;
  private readonly ws: WebSocket;
  private readonly decoder = new FrameDecoder();
  private outbox: Uint8Array[] = [];
  private flushing = false;
  private chain: Promise<void> = Promise.resolve();
  private closed = false;
  private dropped = false;
  private readonly limits: Limits;
  private tokens: number;
  private filledAt = performance.now();
  private malformed = 0;
  private missedPings = 0;

  constructor(ws: WebSocket, path: Path, remote: string, limits: Limits) {
    this.ws = ws;
    this.path = path;
    this.remote = remote;
    this.limits = limits;
    this.tokens = limits.frameRate * BURST_SECONDS;
  }

  get isOpen(): boolean {
    return !this.closed && this.ws.readyState === this.ws.OPEN;
  }

  listen(onFrame: (f: Frame) => Promise<void> | void, onClose: (code: number, reason: string) => void): void {
    this.ws.on("message", (data, isBinary) => {
      if (this.dropped) return;
      this.missedPings = 0;
      let frames: Frame[] = [];
      if (isBinary) {
        const chunk = Array.isArray(data) ? Buffer.concat(data) : Buffer.from(data as ArrayBuffer);
        try {
          frames = this.decoder.push(new Uint8Array(chunk));
        } catch (e) {
          this.drop(e instanceof Error ? e.message : "bad data", 1003);
          return;
        }
      }
      // A message without a whole frame costs one too.
      if (!this.spend(Math.max(1, frames.length))) return this.drop("too many messages");
      this.checkBadFrames();
      for (const f of frames) {
        const copy: Frame = { id: f.id, body: f.body.slice() };
        void this.enqueue(`frame ${copy.id}`, () => this.handle(copy, onFrame));
      }
    });
    this.ws.on("pong", () => {
      this.missedPings = 0;
    });
    this.ws.on("close", (code, reason) => {
      this.closed = true;
      void this.enqueue("close", () => onClose(code, reason.toString()));
    });
    this.ws.on("error", () => {});
  }

  private spend(count: number): boolean {
    const now = performance.now();
    const { frameRate } = this.limits;
    this.tokens = Math.min(frameRate * BURST_SECONDS, this.tokens + ((now - this.filledAt) / 1000) * frameRate) - count;
    this.filledAt = now;
    return this.tokens >= 0;
  }

  private async handle(f: Frame, onFrame: (f: Frame) => Promise<void> | void): Promise<void> {
    if (this.dropped) return;
    try {
      await onFrame(f);
    } catch (e) {
      if (!isMalformed(e)) throw e;
      // The first one is logged in full, in case the fault is ours after all.
      if (++this.malformed === 1) console.error(`[conn ${this.id}] malformed frame ${f.id}:`, e);
      this.checkBadFrames();
    }
  }

  private checkBadFrames(): void {
    const bad = this.malformed + this.decoder.checksumErrors;
    if (bad >= this.limits.maxBadFrames) this.drop(`${bad} bad frames`);
  }

  /** Called at a steady pace; a peer that is gone gets no close handshake, it would not answer. */
  heartbeat(): void {
    if (this.missedPings++ < MAX_MISSED_PINGS) return this.ws.ping();
    console.warn(`[conn ${this.id}] ${this.remote} ${this.path} dropped: no answer`);
    this.ws.terminate();
  }

  /** Closes on a client that breaks the limits: nothing more of it is handled, but its character is saved as on any close. */
  private drop(reason: string, code = 1008): void {
    if (this.dropped) return;
    this.dropped = true;
    console.warn(`[conn ${this.id}] ${this.remote} ${this.path} dropped: ${reason}`);
    this.close(code, reason);
  }

  /** Runs after every frame already received; failures are logged, never thrown. */
  enqueue(what: string, fn: () => Promise<void> | void): Promise<void> {
    return (this.chain = this.chain.then(fn).catch((e: unknown) => {
      console.error(`[conn ${this.id}] ${what}:`, e);
    }));
  }

  idle(): Promise<void> {
    return this.chain;
  }

  send(f: Frame): void {
    if (!this.isOpen) return;
    this.outbox.push(encodeFrame(f.id, f.body));
    if (!this.flushing) {
      this.flushing = true;
      setImmediate(() => this.flush());
    }
  }

  sendAll(frames: Iterable<Frame>): void {
    for (const f of frames) this.send(f);
  }

  flush(): void {
    this.flushing = false;
    if (!this.outbox.length || !this.isOpen) return;
    if (this.ws.bufferedAmount > MAX_BUFFERED) {
      this.close(4429, "too much traffic");
      return;
    }
    this.ws.send(Buffer.concat(this.outbox));
    this.outbox = [];
  }

  close(code = 1000, reason = "closed"): void {
    if (this.closed) return;
    this.flush();
    this.closed = true;
    this.ws.close(code, reason);
  }
}
