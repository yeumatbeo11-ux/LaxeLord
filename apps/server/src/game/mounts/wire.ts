import type { Frame } from "@laxelore/protocol/framing.js";
import { jsonFrame } from "../../core/wire.js";
import { CAST_MS, MOUNTS } from "./data.js";

export const MountMessage = { ride: 310090, tame: 310095 } as const;
/** Where the client writes its number in 310090 and its operation in 310095. */
export const PAYLOAD = 16;
export const TAME_HELLO = 0;

/** As the client's panels/items/ride/riders.ts reads them; `why` is a key of its fx/ride-texts.ts, or "wish" or "busy" to say nothing. */
export type RideNews =
  | { t: "refused"; why: "inside" | "fight" | "now" | "none" }
  | { t: "cast"; who: number; mount: number; ms: number }
  | { t: "stop"; who: number; why: EndReason }
  | { t: "on"; who: number; mount: number }
  | { t: "off"; who: number; why: EndReason };
export type EndReason = "wish" | "busy" | "moved" | "hit";

export const rideFrame = (news: RideNews): Frame => jsonFrame(MountMessage.ride, 0, news);

/** What makes the client treat the items as mounts. No collar, master or recipe: taming has no server part. */
export const mountsFrame = (): Frame =>
  jsonFrame(MountMessage.tame, 0, {
    t: "world",
    // The client looks animals up by collar too: -1 is no item.
    animals: MOUNTS.map(({ id, item, percent }) => ({ id, item, percent, collar: -1, level: 0, at: [0, 0, 0] })),
    items: MOUNTS.map(({ id, item, name, text }) => ({ id: item, name, text, mount: id, icon: 0, cast: CAST_MS, bound: true })),
    masters: [],
    recipes: [],
  });

export const ownedFrame = (tamed: number[]): Frame => jsonFrame(MountMessage.tame, 0, { t: "mine", tamed, lost: [], patterns: [] });
export const gotFrame = (id: number): Frame => jsonFrame(MountMessage.tame, 0, { t: "got", id });
