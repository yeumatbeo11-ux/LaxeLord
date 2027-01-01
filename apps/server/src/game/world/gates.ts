export interface Gate {
  map: number;
  to: number;
  at: [number, number, number];
  turn: number;
  front: number;
  way?: string;
}

export interface Shift {
  turn: number;
  x: number;
  y: number;
}

export const GATES: Gate[] = [
  { map: 40006, to: 40002, at: [311.076, 7.634, -58.324], turn: 0, front: -1 },
  { map: 40006, to: 40003, at: [497.532, 7.634, -309.567], turn: 1, front: -1 },
  { map: 40002, to: 40006, at: [548.076, 26.84, -923.324], turn: 0, front: 1 },
  { map: 40003, to: 40006, at: [583.433, 32.52, -40.532], turn: 2, front: 1 },
  { map: 40003, to: 40012, at: [912, 17.84, -322.5], turn: 0, front: -1, way: "bay" },
  { map: 40012, to: 40003, at: [267, 28, -701.5], turn: 0, front: 1, way: "bay" },
];

const UNIT = 25;

/** Where the gate stands, in world units; `at` is the model's place in cells, its z pointing the other way. */
export const gatePlace = (g: Gate): { x: number; y: number } => ({ x: g.at[0] * UNIT, y: -g.at[2] * UNIT });

export const gateBetween = (from: number, to: number): Gate | undefined =>
  GATES.find((g) => g.map === from && g.to === to);

/** The crypt's map: only the crypt domain lets people in, each party into its own copy. */
export const NOT_OPEN = new Set([40004]);

/** The gate of core.json or map-additions.json that is walked into here, in cells. Those of GATES are crossed instead, without loading. */
export const stepGate = <G extends { rect: number[]; toMap: number }>(gates: G[], from: number, x: number, y: number): G | undefined =>
  gates.find(({ rect: [x0, y0, x1, y1], toMap }) => {
    const [tx, ty] = [Math.floor(x), Math.floor(y)];
    return tx >= x0! && tx <= x1! && ty >= y0! && ty <= y1! && !NOT_OPEN.has(toMap) && !gateBetween(from, toMap);
  });

const otherSide = (g: Gate): Gate | undefined => GATES.find((o) => o.map === g.to && o.to === g.map && o.way === g.way);

const quarter = (turn: number): number => ((turn % 4) + 4) % 4;

function rotate(x: number, y: number, turn: number): [number, number] {
  switch (quarter(turn)) {
    case 0:
      return [x, y];
    case 1:
      return [-y, x];
    case 2:
      return [-x, -y];
    default:
      return [y, -x];
  }
}

export function gateShift(g: Gate): Shift | undefined {
  const other = otherSide(g);
  if (!other) return undefined;
  const turn = quarter(other.turn - g.turn);
  const [x, y] = rotate(g.at[0], -g.at[2], turn);
  return { turn, x: Math.round(other.at[0] - x) * UNIT, y: Math.round(-other.at[2] - y) * UNIT };
}

export function applyShift(s: Shift, x: number, y: number): { x: number; y: number } {
  const [rx, ry] = rotate(x, y, s.turn);
  return { x: rx + s.x, y: ry + s.y };
}
