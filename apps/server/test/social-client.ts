import type { Frame } from "@laxelore/protocol/framing.js";
import { ClientMessage } from "@laxelore/protocol/ids.js";
import { encodeSelectCharacter } from "@laxelore/protocol/wire.js";
import type { TestServer } from "./helpers.js";
import { ask, create, loaded, select, type Player, type Start } from "./security/player.js";

// Not a literal: its types lead to the browser's, which the server's type check does not have.
const storeFile: string = "../../client/src/panels/social/social-store.js";
const { SocialStore } = await import(storeFile);

interface Listed {
  key: number;
  name: string;
  level: number;
  mapId: number;
  status: string | undefined;
}
interface Offer {
  goods: ({ item: { itemId: number; count: number }; bagSlot: number } | null)[];
  money: number;
  locked: boolean;
  accepted: boolean;
}

/** The part of the client's own SocialStore used by the tests. */
export interface Store {
  friends: Listed[];
  players: Map<number, unknown>;
  blocked: Listed[];
  prompt: { from: string; q?: { bet: number; flags: number } } | null;
  duelSetup: string | null;
  duel: { opponentId: number; name: string } | null;
  trade: { mine: Offer; theirs: Offer; step: string; changedAfterLock: boolean; partnerName: string } | null;
  money: number;
  lines: { text: string }[];
  receive(f: Frame): boolean;
  act(action: "invite" | "trade" | "duel" | "friend" | "block", name: string): boolean;
  challenge(bet: number, flags: number): boolean;
  giveUpDuel(): void;
  submit(raw: string): boolean;
  answer(yes: boolean): void;
  removeFriend(f: Listed): void;
  unblock(f: Listed): void;
  setStatus(status: string): void;
  offerItem(bagSlot: number, count: number, most: number): boolean;
  offerMoney(amount: number): boolean;
  takeBack(slot: number): void;
  lockTrade(locked: boolean): void;
  confirmTrade(): void;
  cancelTrade(): void;
}

export interface Social extends Player {
  name: string;
  store: Store;
}

/** `hear` gets every frame before the store does, for the other parts of the client. */
export async function enterSocial(server: TestServer, name: string, id: number, hear: (f: Frame) => void = () => {}): Promise<Social> {
  const { c, token, accountId } = await select(server, name);
  const store: Store = new SocialStore({ on() {}, send: (f: Frame) => c.send(f.id, f.body) });
  const receive = store.receive.bind(store);
  store.receive = (f) => {
    hear(f);
    return receive(f);
  };
  const enterFrame = { id: ClientMessage.SelectCharacter, body: encodeSelectCharacter(name, token, 1, id, server.app.ctx.enc) };
  for (const f of await ask(c, enterFrame, loaded())) store.receive(f);
  return { c, s: server.app.ctx.online.get(accountId)!, id, name, store };
}

export const joinSocial = async (server: TestServer, name: string, start?: Start): Promise<Social> =>
  enterSocial(server, name, await create(server, name, start));

/** Everything the server sent so far goes through each client, and so do the answers it gives by itself. */
export async function settle(...all: Social[]): Promise<void> {
  for (let i = 0; i < 4; i++) for (const m of all) if (!m.c.closed) for (const f of await ask(m.c)) m.store.receive(f);
}

export const said = (m: Social): string[] => m.store.lines.map((l) => l.text);

/** Cuts the connection and waits until the server has handled all it had received, and saved. */
export async function gone(m: Social): Promise<void> {
  m.c.close();
  while (m.s.phase !== "closed") await new Promise((r) => setTimeout(r, 5));
  await m.s.conn.idle();
}

/** The clients only trade with whom they see, and the world shows them to each other a tick after they came. */
export async function meet(a: Social, b: Social): Promise<void> {
  for (let i = 0; i < 100 && !(a.store.players.has(b.id) && b.store.players.has(a.id)); i++) {
    await new Promise((r) => setTimeout(r, 20));
    await settle(a, b);
  }
}
