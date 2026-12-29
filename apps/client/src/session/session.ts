import { LoginConnection } from "@laxelore/protocol/login-connection.js";
import { GameConnection } from "@laxelore/protocol/game-connection.js";
import { ServerError } from "@laxelore/protocol/errors.js";
import { defaultCodec } from "@laxelore/protocol/text-codec.js";
import { ClientMessage, ServerMessage } from "@laxelore/protocol/ids.js";
import { encodeProcessRequest, ProcessRequest } from "@laxelore/protocol/wire.js";
import { decodeMessage, encodeMessage, type ClientMsg, type ServerMsg } from "@laxelore/protocol/messages.js";
import type { Endpoints } from "../config.js";
import type { Character } from "@laxelore/protocol/wire.js";
import type { Frame } from "@laxelore/protocol/framing.js";

const ENTER_GAP_MS = 3000;
const MAX_CREDENTIAL = 15;
const ID_BYTES = 4;
const NOTICE = 48110;

export type Slot = Omit<Character, "equipment"> & { equip: number[] };
export type LoginError = "badCredentials" | "blocked" | "tooMany" | "serverError" | "timeout" | "network";
export type LoginResult = { ok: true; chars: Slot[] } | { ok: false; error: LoginError };
export type ClosedReason = "logout" | "network" | "kicked";
export type SessionPhase = "idle" | "loggingIn" | "charSelect" | "entering" | "inWorld" | "closed";

export interface SessionOptions {
  urls: Endpoints;
  createWebSocket?: (url: string) => WebSocket;
  timeoutMs?: number;
  startEquip?: (classId: number) => number[] | undefined;
}

export interface CreateRequest {
  name: string;
  classId: number;
  gender: number;
  face: number;
  hairStyle: number;
  hairColor: number;
  eye: number;
  bodySize: number;
  stats: number[];
}

export interface EnterResult {
  mapId: number;
  x: number;
  y: number;
}

const toSlot = ({ equipment, ...rest }: Character): Slot => ({ ...rest, equip: equipment });

function errorCode(e: unknown): number {
  if (e instanceof ServerError) return e.code;
  throw e;
}

const LOGIN_ERRORS: Record<number, LoginError> = { 1: "badCredentials", 2: "badCredentials", 4: "blocked", 5: "tooMany" };
const loginError = (e: unknown, stillOpen: boolean): LoginError =>
  e instanceof ServerError ? (LOGIN_ERRORS[e.code] ?? "serverError") : stillOpen ? "timeout" : "network";

export const createSession = (options: SessionOptions): Session => new Session(options);

export class Session {
  private readonly options: SessionOptions;
  phase: SessionPhase = "idle";
  private game: GameConnection | undefined;
  private quitting: GameConnection | undefined;
  private credentials: [string, string] = ["", ""];
  private lastEnter = -Infinity;
  private readonly messageListeners = new Set<(msg: ServerMsg) => void>();
  private readonly rawListeners = new Set<(bytes: Uint8Array) => void>();
  private readonly noticeListeners = new Set<(body: Uint8Array) => void>();
  private readonly closedListeners = new Set<(reason: ClosedReason, code?: number) => void>();

  constructor(options: SessionOptions) {
    this.options = options;
  }

  get openText(): boolean {
    return this.game?.openText === true;
  }
  get chatChars(): number {
    return this.game?.chatChars ?? 63;
  }
  get playersFight(): boolean {
    return this.game?.playersFight === true;
  }

  async login(account: string, password: string): Promise<LoginResult> {
    if (this.phase !== "idle" && this.phase !== "closed") throw Error(`login() in phase ${this.phase}`);
    if (!this.fits(account, MAX_CREDENTIAL) || !this.fits(password, MAX_CREDENTIAL)) {
      return { ok: false, error: "badCredentials" };
    }
    this.phase = "loggingIn";
    const { urls, createWebSocket, timeoutMs } = this.options;
    const common = { ...(createWebSocket && { createWebSocket }), ...(timeoutMs !== undefined && { timeoutMs }) };
    const login = new LoginConnection({ ...common, url: urls.login });
    let game: GameConnection | undefined;
    login.on("message", ((f: Frame) => this.notice(f)) as (d: never) => void);
    try {
      await login.connect();
      const token = await login.logIn(account, password);
      await login.worldList();
      game = new GameConnection({ ...common, url: urls.game, account, token });
      this.listen(game);
      const chars = await game.connect();
      this.game = game;
      this.credentials = [account, password];
      this.phase = "charSelect";
      return { ok: true, chars: chars.map(toSlot) };
    } catch (e) {
      const result: LoginResult = { ok: false, error: loginError(e, (game ?? login).isOpen) };
      game?.close();
      this.phase = "idle";
      return result;
    } finally {
      login.close();
    }
  }

  async createCharacter(c: CreateRequest): Promise<{ result: number; slot?: Slot }> {
    const [strength = 0, condition = 0, agility = 0, intelligence = 0, wisdom = 0] = c.stats;
    try {
      const made = await this.inCharSelect().createCharacter({
        ...c,
        tribe: c.classId <= 4 ? 1 : 2,
        stats: { strength, condition, agility, intelligence, wisdom },
      });
      return { result: 0, slot: { ...toSlot(made), equip: this.options.startEquip?.(c.classId) ?? made.equipment } };
    } catch (e) {
      return { result: errorCode(e) };
    }
  }

  async deleteCharacter(charId: number, password: string): Promise<number> {
    try {
      await this.inCharSelect().deleteCharacter(charId, password);
      return 0;
    } catch (e) {
      return errorCode(e);
    }
  }

  async enterWorld(slot: { charId: number }): Promise<EnterResult> {
    const game = this.inCharSelect();
    this.phase = "entering";
    try {
      const wait = this.lastEnter + ENTER_GAP_MS - Date.now();
      if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
      this.lastEnter = Date.now();
      const { mapId, x, y } = await game.enterWorld(slot.charId);
      return { mapId, x, y };
    } catch (e) {
      if (this.game === game) this.phase = "charSelect";
      throw e;
    }
  }

  async mapLoaded(): Promise<void> {
    if (!this.game) throw Error("mapLoaded() without a connection");
    await this.game.mapLoaded();
  }

  send(msg: ClientMsg): void {
    if (!this.game) return;
    const { id, body } = encodeMessage(msg, this.game.me?.name ?? "", this.openText, this.chatChars)!;
    this.game.send(id, body);
  }

  onMessage(listener: (msg: ServerMsg) => void): () => void {
    this.messageListeners.add(listener);
    return () => void this.messageListeners.delete(listener);
  }

  onRaw(listener: (bytes: Uint8Array) => void): () => void {
    this.rawListeners.add(listener);
    return () => void this.rawListeners.delete(listener);
  }

  sendRaw(bytes: Uint8Array): void {
    if (bytes.length < ID_BYTES) throw Error("a payload begins with its message id");
    this.game?.send(new DataView(bytes.buffer, bytes.byteOffset).getUint32(0, true), bytes.subarray(ID_BYTES));
  }

  tellRaw(bytes: Uint8Array): void {
    for (const l of [...this.rawListeners]) l(bytes);
  }

  onNotice(listener: (body: Uint8Array) => void): () => void {
    this.noticeListeners.add(listener);
    return () => void this.noticeListeners.delete(listener);
  }

  onClosed(listener: (reason: ClosedReason, code?: number) => void): () => void {
    this.closedListeners.add(listener);
    return () => void this.closedListeners.delete(listener);
  }

  toCharSelect(): Promise<LoginResult> {
    const game = this.game;
    this.game = undefined;
    game?.send(ClientMessage.ProcessRequest, encodeProcessRequest(0, ProcessRequest.returnToCharacterSelect));
    game?.close();
    this.phase = "idle";
    return this.login(...this.credentials);
  }

  quit(): void {
    this.quitting = this.game;
    this.game?.quit();
  }

  fits(text: string, max: number): boolean {
    const bytes = defaultCodec.encode(text);
    return bytes.length <= max && defaultCodec.decode(bytes) === text;
  }

  private inCharSelect(): GameConnection {
    if (!this.game || this.phase !== "charSelect") throw Error(`not at the character list (phase ${this.phase})`);
    return this.game;
  }

  private notice(frame: Frame): boolean {
    if (frame.id !== NOTICE) return false;
    for (const l of [...this.noticeListeners]) l(frame.body);
    return true;
  }

  private listen(game: GameConnection): void {
    let entered = false;
    let reason: number | undefined;
    game.on("logout", (({ reason: code }: { reason: number }) => {
      reason = code;
    }) as (d: never) => void);
    game.on("message", ((f: Frame) => {
      if (this.notice(f)) return;
      if (f.id === ServerMessage.UserLoginPos) entered = true;
      else if (entered && f.id !== ServerMessage.Ping && f.id !== ServerMessage.Logout) {
        queueMicrotask(() => {
          if (this.game === game) this.deliver(f);
        });
      }
    }) as (d: never) => void);
    game.on("close", () => {
      if (this.game !== game) return;
      this.game = undefined;
      this.phase = "closed";
      const args: [ClosedReason, number?] =
        this.quitting === game ? ["logout"] : reason === undefined ? ["network"] : ["kicked", reason];
      this.quitting = undefined;
      for (const l of [...this.closedListeners]) l(...args);
    });
  }

  private deliver(frame: Frame): void {
    if (this.rawListeners.size > 0) {
      const bytes = new Uint8Array(ID_BYTES + frame.body.length);
      new DataView(bytes.buffer).setUint32(0, frame.id, true);
      bytes.set(frame.body, ID_BYTES);
      for (const l of [...this.rawListeners]) l(bytes);
    }
    let msg: ServerMsg;
    try {
      msg = decodeMessage(frame);
    } catch (e) {
      console.warn(`message ${frame.id} (${frame.body.length + 4} bytes) is not readable`, e);
      return;
    }
    if (msg.t === "initMChar") this.phase = "inWorld";
    if (msg.t === "warp") this.phase = msg.type === 2 ? "inWorld" : "entering";
    for (const l of [...this.messageListeners]) l(msg);
  }
}
