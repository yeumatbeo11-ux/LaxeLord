import type { TameCourse } from "./sim.js";

export const TAME_JSON_OFFSET = 12;

export interface TameBeginMsg {
  t: "begin";
  who: number;
  attempt: number;
  mount: number;
  object?: number;
  x: number;
  y: number;
  at: number;
  lead: number;
  room: number;
  topple: number;
  hold: number;
  full: number;
  grip: number;
  moves: [number, number, number, number, number, number][];
}

export type TameResult = "tamed" | "thrown" | "gone" | "lost" | "stopped";

export interface TameEndMsg {
  t: "end";
  who: number;
  attempt: number;
  result: TameResult;
  side: number;
}

export type TameMsg = TameBeginMsg | TameEndMsg;

export function parseTameFrame(body: Uint8Array): TameMsg | null {
  if (body.byteLength <= TAME_JSON_OFFSET) return null;
  try {
    return JSON.parse(new TextDecoder().decode(body.subarray(TAME_JSON_OFFSET))) as TameMsg;
  } catch {
    return null;
  }
}

export const toCourse = (msg: TameBeginMsg): TameCourse => ({
  topple: msg.topple,
  hold: msg.hold,
  full: msg.full,
  grip: msg.grip,
  moves: msg.moves.map(([kind, side, at, warn, length, force]) => ({ kind, side, at, warn, length, force })),
});

export function encodeTameInput(attempt: number, tick: number, changes: [number, number][]): Uint8Array {
  const bytes = new Uint8Array(24 + 2 * changes.length);
  const view = new DataView(bytes.buffer);
  view.setUint32(0, bytes.byteLength + 4, true);
  view.setUint32(TAME_JSON_OFFSET, 1, true);
  view.setUint32(16, attempt, true);
  view.setUint16(20, tick, true);
  view.setUint16(22, changes.length, true);
  changes.forEach(([at, side], i) => view.setUint16(24 + 2 * i, (at << 2) | (side + 1), true));
  return bytes;
}
