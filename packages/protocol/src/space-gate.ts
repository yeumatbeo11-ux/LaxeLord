import type { Frame } from "./framing.js";
import { SPACE_GATE } from "./ids.js";
import type { Reader } from "./reader.js";
import { Writer } from "./writer.js";

const PAYLOAD = 16;

/** Places are in cells, angles in degrees. */
export interface SpaceGate {
  map: number;
  name: string;
  warning?: string;
  at: [number, number];
  radius: number;
  turn: number;
  arrive: [number, number];
  face: number;
  price: number;
  minLevel: number;
}

export interface GateQuest {
  id: number;
  level: number;
  title: string;
  goal: string;
  start: number;
  end: number;
  exp: number;
  money: number;
  after?: number;
  do: "kill" | "collect" | "findGates";
  count: number;
  need: [number, number][];
  offer: string;
  progress: string;
  complete: string;
}

export interface GatesState {
  gates: SpaceGate[];
  found: number[];
  free?: [number, number][];
  open?: [number, number][];
  unlocked?: boolean;
  castMs?: number;
  range?: number;
  quests?: GateQuest[];
}

export type GateNews =
  | ({ t: "state" } & GatesState)
  | { t: "found"; map: number }
  | { t: "cast"; who: number; map: number; ms: number }
  | { t: "stop"; who: number; why: string }
  | { t: "leave"; who: number; x: number; y: number }
  | { t: "arrive"; who: number; face: number }
  | { t: "refused"; why: string };

export function encodeGateNews(news: GateNews): Frame {
  const json = new TextEncoder().encode(JSON.stringify(news));
  return { id: SPACE_GATE, body: new Writer(PAYLOAD + json.length).header(0).bytes(PAYLOAD, json).body };
}

export function decodeGateNews({ id, body }: Frame): GateNews | null {
  if (id !== SPACE_GATE || body.byteLength <= PAYLOAD - 4) return null;
  try {
    return JSON.parse(new TextDecoder().decode(body.subarray(PAYLOAD - 4))) as GateNews;
  } catch {
    return null;
  }
}

/** Asks for the way to that map; 0 calls off the journey that has begun. */
export const encodeGateTravel = (to: number): Frame => ({ id: SPACE_GATE, body: new Writer(20).u32(4, 20).u32(PAYLOAD, to).body });

export const decodeGateTravel = (r: Reader): number => r.u32(PAYLOAD);

const hasPair = (pairs: [number, number][] | undefined, a: number, b: number): boolean =>
  pairs?.some(([x, y]) => (x === a && y === b) || (x === b && y === a)) === true;

export const isFreeWay = (s: GatesState, a: number, b: number): boolean => hasPair(s.free, a, b);

/** Open to everyone who has the gold, whatever the level. */
export const isOpenWay = (s: GatesState, a: number, b: number): boolean => hasPair(s.open, a, b);
