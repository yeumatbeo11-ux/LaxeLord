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
  z: number;
}

export interface MapPoint {
  map: number;
  x: number;
  y: number;
}

export interface GateShape {
  doors: boolean;
  half: number;
  floor: number;
  side: number;
  outside: number;
  above: number;
  window: { at: number; wide: number; low: number; high: number };
}

export const otherSide = (gate: Gate): Gate | undefined =>
  GATES.find((g) => g.map === gate.to && g.to === gate.map && g.way === gate.way);

export const GATES: Gate[] = [
  { map: 40006, to: 40002, at: [311.076, 7.634, -58.324], turn: 0, front: -1 },
  { map: 40006, to: 40003, at: [497.532, 7.634, -309.567], turn: 1, front: -1 },
  { map: 40002, to: 40006, at: [548.076, 26.84, -923.324], turn: 0, front: 1 },
  { map: 40003, to: 40006, at: [583.433, 32.52, -40.532], turn: 2, front: 1 },
];

const HALF = 6.16;
export const GATE_A = 1.1;
export const GATE_B = 0.2;
const REACH_BASE = 10;
const REACH_MIN = 12;
const REACH_MOUNTED = 2;

export const gateReach = (moveSpeed: number, mounted = false): number =>
  Math.max(REACH_MIN, REACH_BASE + (moveSpeed / 10) * 1.3) + (mounted ? REACH_MOUNTED : 0);

export function gateFront({ at, turn, front }: Gate, extra = 0): { x: number; y: number } {
  const angle = (turn * Math.PI) / 2;
  const d = front * (HALF + extra);
  return { x: at[0] + Math.sin(angle) * d, y: -(at[2] + Math.cos(angle) * d) };
}

const gateDistance = ({ x, y }: { x: number; y: number }, gate: Gate): number => {
  const f = gateFront(gate);
  return Math.hypot(x / 25 - f.x, y / 25 - f.y);
};

const CROSS_RANGE = 25;

export function crossGate(
  from: MapPoint,
  to: MapPoint,
): { turn: number; facing: number; on: { x: number; y: number } } | null {
  const out = GATES.find((g) => g.map === from.map && g.to === to.map);
  const back = GATES.find((g) => g.map === to.map && g.to === from.map);
  if (!out || !back || gateDistance(from, out) > CROSS_RANGE || gateDistance(to, back) > CROSS_RANGE) return null;
  const turn = ((back.turn - out.turn) * Math.PI) / 2;
  const angle = (back.turn * Math.PI) / 2;
  const dir = { x: Math.sin(angle) * back.front, y: -Math.cos(angle) * back.front };
  return { turn, facing: Math.atan2(dir.y, dir.x), on: { x: to.x + dir.x * 5 * 25, y: to.y + dir.y * 5 * 25 } };
}

const BAY_GATES: Gate[] = [
  { map: 40003, to: 40012, at: [912, 17.84, -322.5], turn: 0, front: -1, way: "bay" },
  { map: 40012, to: 40003, at: [267, 28, -701.5], turn: 0, front: 1, way: "bay" },
];

export const ALL_GATES: Gate[] = [...GATES, ...BAY_GATES];

export const otherSideAny = (gate: Gate): Gate | undefined =>
  ALL_GATES.find((g) => g.map === gate.to && g.to === gate.map && g.way === gate.way);

const DOOR_SHAPE: GateShape = {
  doors: true,
  half: HALF,
  floor: 7,
  side: 6,
  outside: 8.5,
  above: 0.6,
  window: { at: 6.5, wide: 9.2, low: -1.5, high: 10.5 },
};
const BAY_SHAPE: GateShape = {
  doors: false,
  half: 6,
  floor: 2,
  side: 3.5,
  outside: 2.4,
  above: 0,
  window: { at: 0.4, wide: 5.9, low: -1.5, high: 9 },
};

export const gateShape = (gate: Gate): GateShape => (BAY_GATES.includes(gate) ? BAY_SHAPE : DOOR_SHAPE);

const UNIT = 25;

export const NO_SHIFT: Shift = { turn: 0, x: 0, y: 0, z: 0 };

const quarter = (turn: number): number => ((turn % 4) + 4) % 4;

const rotate = (x: number, y: number, turn: number): [number, number] => {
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
};

export function applyShift<P extends { x: number; y: number; z?: number }>(s: Shift, p: P): P {
  const [x, y] = rotate(p.x, p.y, s.turn);
  p.x = x + s.x;
  p.y = y + s.y;
  if ("z" in p) (p as { z: number }).z += s.z;
  return p;
}

export function turnByShift<P extends { x: number; y: number }>(s: Shift, p: P): P {
  const [x, y] = rotate(p.x, p.y, s.turn);
  p.x = x;
  p.y = y;
  return p;
}

export const shiftYaw = (s: Shift): number => {
  const q = quarter(s.turn);
  return ((q === 3 ? -1 : q) * Math.PI) / 2;
};

export function invertShift(s: Shift): Shift {
  const [x, y] = rotate(-s.x, -s.y, -s.turn);
  return { turn: quarter(-s.turn), x: x + 0, y: y + 0, z: -s.z };
}

export function composeShift(a: Shift, b: Shift): Shift {
  const [x, y] = rotate(a.x, a.y, b.turn);
  return { turn: quarter(a.turn + b.turn), x: x + b.x + 0, y: y + b.y + 0, z: a.z + b.z };
}

export function gateShift(gate: Gate): Shift {
  const other = otherSideAny(gate)!;
  const turn = quarter(other.turn - gate.turn);
  const [x, y] = rotate(gate.at[0], -gate.at[2], turn);
  return {
    turn,
    x: Math.round(other.at[0] - x) * UNIT,
    y: Math.round(-other.at[2] - y) * UNIT,
    z: (other.at[1] - gate.at[1]) * UNIT,
  };
}

export function gateLocal(gate: Gate, x: number, y: number): { along: number; beside: number } {
  const angle = (gate.turn * Math.PI) / 2;
  const ax = -gate.front * Math.sin(angle);
  const ay = gate.front * Math.cos(angle);
  const lx = x / UNIT - gate.at[0];
  const ly = y / UNIT + gate.at[2];
  return { along: lx * ax + ly * ay, beside: lx * -ay + ly * ax };
}
