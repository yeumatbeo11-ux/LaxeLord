import type { WebSocket } from "ws";
import { FrameDecoder, encodeFrame, type Frame } from "@laxelore/protocol/framing.js";

export type Path = "/login" | "/game";

const MAX_BUFFERED = 1 << 20;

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

  constructor(ws: WebSocket, path: Path, remote: string) {
    this.ws = ws;
    this.path = path;
    this.remote = remote;
  }

  get isOpen(): boolean {
    return !this.closed && this.ws.readyState === this.ws.OPEN;
  }

  listen(onFrame: (f: Frame) => Promise<void> | void, onClose: (code: number, reason: string) => void): void {
    this.ws.on("message", (data, isBinary) => {
      if (!isBinary) return;
      const chunk = Array.isArray(data) ? Buffer.concat(data) : Buffer.from(data as ArrayBuffer);
      let frames: Frame[];
      try {
        frames = this.decoder.push(new Uint8Array(chunk));
      } catch (e) {
        this.close(1003, e instanceof Error ? e.message : "bad data");
        return;
      }
      for (const f of frames) {
        const copy: Frame = { id: f.id, body: f.body.slice() };
        void this.enqueue(`frame ${copy.id}`, () => onFrame(copy));
      }
    });
    this.ws.on("close", (code, reason) => {
      this.closed = true;
      void this.enqueue("close", () => onClose(code, reason.toString()));
    });
    this.ws.on("error", () => {});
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
