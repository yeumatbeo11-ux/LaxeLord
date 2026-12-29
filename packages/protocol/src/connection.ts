import { EventEmitter, ConnectionError, describeClose, type Closed } from "./errors.js";
import { FrameDecoder, encodeFrame, type Frame } from "./framing.js";
import { Reader } from "./reader.js";
import { TextCodec } from "./text-codec.js";
import { ServerMessage, ClientMessage } from "./ids.js";

const MAX_BUFFERED = 262_144;

export interface ConnectionOptions {
  url: string;
  createWebSocket?: (url: string) => WebSocket;
  pingIntervalMs?: number;
  encoding?: string;
  timeoutMs?: number;
}

interface PendingPing {
  at: number;
  done: (ms: number) => void;
}

type Settle = (err: ConnectionError) => void;

export abstract class Connection extends EventEmitter {
  protected readonly options: ConnectionOptions;
  readonly encoding: TextCodec;
  protected readonly handlers = new Map<number, (r: Reader) => void>();
  protected readonly timeoutMs: number;
  private readonly decoder = new FrameDecoder();
  private readonly waiting = new Set<Settle>();
  private readonly pings: PendingPing[] = [];
  private socket: WebSocket | undefined;
  private pingTimer: ReturnType<typeof setInterval> | undefined;
  private closedState: Closed | undefined;
  private closing = false;

  constructor(options: ConnectionOptions) {
    super();
    this.options = options;
    this.encoding = new TextCodec(options.encoding);
    this.timeoutMs = options.timeoutMs ?? 10_000;
    this.handlers.set(ServerMessage.Ping, () => {
      const p = this.pings.shift();
      if (!p) return;
      const ms = performance.now() - p.at;
      p.done(ms);
      this.fire("ping", { ms });
    });
  }

  protected abstract pingBody(): Uint8Array;

  get isOpen(): boolean {
    return this.socket?.readyState === 1 && !this.closing;
  }

  get closed(): Closed | undefined {
    return this.closedState;
  }

  open(): Promise<void> {
    if (this.socket) {
      return Promise.reject(new ConnectionError("a session connects only once; make a new one"));
    }
    const { url, createWebSocket, pingIntervalMs = 30_000 } = this.options;
    const ws = createWebSocket ? createWebSocket(url) : new WebSocket(url);
    this.socket = ws;
    ws.binaryType = "arraybuffer";
    ws.onmessage = (e) => this.receive(new Uint8Array(e.data as ArrayBuffer));
    ws.onclose = (e) => this.ended(e.code, e.reason);
    ws.onerror = () => {};
    if (pingIntervalMs > 0) {
      this.pingTimer = setInterval(() => void this.ping().catch(() => {}), pingIntervalMs);
    }
    return this.wait<void>((resolve) => {
      for (const id of [ServerMessage.KeyNotice, ServerMessage.KeyNoticeGame]) {
        this.handlers.set(id, () => resolve(undefined));
      }
    });
  }

  send(id: number, body?: Uint8Array): void {
    if (!this.isOpen || !this.socket) return;
    if (this.socket.bufferedAmount > MAX_BUFFERED) this.close("connection stalled");
    else this.socket.send(encodeFrame(id, body));
  }

  ping(): Promise<number> {
    return this.ask<number>((resolve) => {
      this.pings.push({ at: performance.now(), done: resolve });
      this.send(ClientMessage.Ping, this.pingBody());
    });
  }

  close(reason = "closed"): void {
    if (this.closedState || this.closing) return;
    this.closing = true;
    if (this.socket) this.socket.close(1000, reason);
    else this.ended(1000, reason);
  }

  protected next<T>(event: string, filter?: (v: T) => boolean, timeout?: number): Promise<T> {
    return this.wait<T>(
      (resolve) =>
        this.on(event, ((v: T) => {
          if (!filter || filter(v)) resolve(v);
        }) as (data: never) => void),
      `no "${event}"`,
      timeout,
    );
  }

  protected ask<T>(producer: (resolve: (v: T) => void) => void | (() => void)): Promise<T> {
    return this.isOpen
      ? this.wait<T>(producer)
      : Promise.reject(new ConnectionError("not connected"));
  }

  protected wait<T>(
    producer: (resolve: (v: T) => void) => void | (() => void),
    timeoutMsg = "no answer",
    timeout: number = this.timeoutMs,
  ): Promise<T> {
    if (this.closedState) {
      return Promise.reject(new ConnectionError(`connection closed: ${describeClose(this.closedState)}`));
    }
    return new Promise<T>((resolve, reject) => {
      let cleanup: void | (() => void);
      const settle = (): void => {
        clearTimeout(timer);
        this.waiting.delete(fail);
        if (cleanup) cleanup();
      };
      const fail: Settle = (err) => {
        settle();
        reject(err);
      };
      const timer = setTimeout(
        () => fail(new ConnectionError(`${timeoutMsg} from the server within ${timeout} ms`)),
        timeout,
      );
      this.waiting.add(fail);
      cleanup = producer((v) => {
        settle();
        resolve(v);
      });
    });
  }

  protected fire(event: string, data?: unknown): void {
    this.emit(event, data);
  }

  private receive(bytes: Uint8Array): void {
    let frames: Frame[];
    try {
      frames = this.decoder.push(bytes);
    } catch (e) {
      this.close(e instanceof Error ? e.message : "bad data");
      return;
    }
    for (const frame of frames) {
      this.fire("message", frame);
      const handler = this.handlers.get(frame.id);
      if (!handler) this.fire("unhandled", frame);
      else {
        try {
          handler(new Reader(frame, this.encoding));
        } catch (error) {
          this.fire("malformed", { frame, error });
        }
      }
    }
  }

  private ended(code: number, reason: string): void {
    if (this.closedState) return;
    this.closedState = { code, reason, byUs: this.closing };
    clearInterval(this.pingTimer);
    this.fire("close", this.closedState);
    const err = new ConnectionError(`connection closed: ${describeClose(this.closedState)}`);
    for (const w of [...this.waiting]) w(err);
  }
}
