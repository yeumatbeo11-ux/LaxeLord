import { rideText, type RideTextKey } from "../../../fx/ride-texts.js";
import { RIDE_MESSAGE, rideState } from "../../../game/rides.js";
import { joinFrame } from "@laxelore/protocol/frames.js";
import type { RideParts } from "./rider.js";
import { parseRideFrame, RIDE_JSON_OFFSET, Riders } from "./riders.js";

const EARLY_MS = 500;

export interface RideGame {
  sim(): { self?: { id: number } | null } | null | undefined;
  session: { sendRaw(bytes: Uint8Array): void };
  ui: { toast(text: string): void };
}

interface RideHooks {
  now: Riders | null;
  parts: RideParts | null;
  mail: { id: number; body: Uint8Array }[];
  receive: ((message: { id: number; body: Uint8Array }) => void) | null;
  toggle: ((mount: number) => void) | null;
  mine: ((mount: number) => void) | null;
  told: ((text: string) => void) | null;
  trip: ((what: string) => void) | null;
}

export function startRiding(game: RideGame): boolean {
  const state = rideState as unknown as RideHooks;
  if (!state.parts || state.now) return false;
  const riders = (state.now = new Riders(state.parts));
  const me = () => game.sim()?.self?.id ?? 0;
  const casting = new Set<number>();
  state.toggle = (mount) =>
    game.session.sendRaw(
      joinFrame({
        id: RIDE_MESSAGE,
        body: (function (value: number) {
          const bytes = new Uint8Array(16);
          const view = new DataView(bytes.buffer);
          view.setUint32(0, bytes.byteLength + 4, true);
          view.setUint32(RIDE_JSON_OFFSET, value, true);
          return bytes;
        })(casting.has(me()) || riders.mountOf(me()) ? 0 : mount),
      }),
    );
  const say = (why: string): void => {
    if (why === "busy" || why === "wish") return;
    const text = rideText(why as RideTextKey);
    game.ui.toast(text);
    state.told?.(text);
  };
  const clock = () => state.parts?.clock?.() ?? performance.now();
  let leftAt = -1 / 0;
  let early = false;
  state.trip = (what) => {
    if (what === "leaves") early ||= clock() - leftAt < EARLY_MS;
    else {
      if (early && what === "arrives") say("left");
      [leftAt, early] = [-1 / 0, false];
    }
  };
  const receive = (state.receive = ({ id, body }) => {
    const msg = id === 310090 ? parseRideFrame(body) : null;
    if (msg)
      switch (msg.t) {
        case "rules":
          break;
        case "refused":
          say(msg.why === "hit" ? "fight" : msg.why);
          break;
        case "cast":
          casting.add(msg.who);
          riders.call(msg.who, msg.mount, msg.ms, msg.left);
          break;
        case "stop":
          casting.delete(msg.who);
          riders.stop(msg.who);
          if (msg.who === me()) say(msg.why);
          break;
        case "on":
          casting.delete(msg.who);
          riders.set(msg.who, msg.mount);
          if (msg.who === me()) state.mine?.(msg.mount);
          break;
        case "off":
          riders.set(msg.who, 0, msg.why);
          if (msg.who === me()) {
            state.mine?.(0);
            if (msg.why === "hit") say("hit");
            if (msg.why === "busy") leftAt = clock();
          }
      }
  });
  for (const message of state.mail.splice(0)) receive(message);
  return true;
}
