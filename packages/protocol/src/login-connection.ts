import { Connection, type ConnectionOptions } from "./connection.js";
import { ServerError, LOGIN_ERRORS } from "./errors.js";
import { ServerMessage, ClientMessage } from "./ids.js";
import {
  decodeLogin,
  decodeWorldList,
  decodeGameServer,
  encodeLogin,
  encodeSelectWorld,
  encodePing,
  type WorldListResult,
} from "./wire.js";

const MAX_CREDENTIAL = 16;

export class LoginConnection extends Connection {
  constructor(options: ConnectionOptions) {
    super(options);
    this.handlers.set(ServerMessage.LogIn, (r) => this.emit("logIn", decodeLogin(r)));
    for (const id of [ServerMessage.WorldList, ServerMessage.WorldListGame]) {
      this.handlers.set(id, (r) => this.emit("worldList", decodeWorldList(r)));
    }
    for (const id of [ServerMessage.GameServerConnect, ServerMessage.GameServerConnectGame]) {
      this.handlers.set(id, (r) => this.emit("gameServer", decodeGameServer(r)));
    }
  }

  connect(): Promise<void> {
    return this.open();
  }

  async logIn(account: string, password: string): Promise<number> {
    for (const s of [account, password]) {
      if (this.encoding.encode(s).length >= MAX_CREDENTIAL) {
        throw new RangeError("account and password have at most 15 characters");
      }
    }
    const result = this.next<{ result: number; token: number }>("logIn");
    this.send(ClientMessage.LogIn, encodeLogin(account, password, this.encoding));
    const { result: code, token } = await result;
    if (code !== 0) throw new ServerError(code, LOGIN_ERRORS[code]);
    return token;
  }

  async worldList(): Promise<WorldListResult> {
    const result = this.next<WorldListResult>("worldList");
    this.send(ClientMessage.WorldList);
    const list = await result;
    if (list.result !== 0) {
      throw new ServerError(list.result, list.result === 1 ? "not logged in" : "the server list failed");
    }
    return list;
  }

  async selectChannel(channel = 0): Promise<void> {
    const got = this.next("gameServer");
    this.send(ClientMessage.SelectWorld, encodeSelectWorld(0, channel));
    await got;
  }

  protected override pingBody(): Uint8Array {
    return encodePing(0);
  }
}
