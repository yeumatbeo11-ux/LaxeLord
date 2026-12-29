export interface InviteMark {
  step: number;
  title: number;
  glow: boolean;
}

const NO_MARK: InviteMark = { step: 0, title: 0, glow: false };
let marks = new Map<string, InviteMark>();
let version = 0;
const listeners = new Set<() => void>();

export const markOf = (name: string): InviteMark =>
  marks.size > 0 ? (marks.get(name) ?? marks.get(name.toLowerCase()) ?? NO_MARK) : NO_MARK;

export const marksVersion = (): number => version;

export function setMarks(list: [name: string, step: number, title: number, glow: number][], all: boolean): void {
  if (all && marks.size === 0 && list.length === 0) return;
  if (all) marks = new Map();
  for (const [name, step, title, glow] of list) {
    const mark = { step, title, glow: glow > 0 };
    for (const key of new Set([name, name.toLowerCase()])) {
      if (step || title || glow) marks.set(key, mark);
      else marks.delete(key);
    }
  }
  version++;
  for (const listener of [...listeners]) listener();
}

export function onMarks(listener: () => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

const star = (points: number, outer: number, inner: number, cy: number): string =>
  "M" +
  Array.from({ length: 2 * points }, (_, i) => {
    const angle = (i / points) * Math.PI - Math.PI / 2;
    const r = i % 2 ? inner : outer;
    return `${(16 + r * Math.cos(angle)).toFixed(2)} ${(cy + r * Math.sin(angle)).toFixed(2)}`;
  }).join("L") +
  "Z";

const circle = (r: number): string => `M${16 - r} 13a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0Z`;

const MEDAL_COLOURS = [
  ["#f4b98a", "#c4743a", "#5a2a0d", "#3a6ea8"],
  ["#ffffff", "#b4c2d4", "#48566b", "#3a6ea8"],
  ["#fff3b0", "#f0ae2c", "#7a4a05", "#b3262e"],
] as const;

export const MEDAL_EDGE = "#0a1222";

export function medalParts(step: number): { path: string; fill: string; edge: boolean }[] {
  const level = Math.min(3, Math.max(1, Math.round(step)));
  const [shine, body, centre, ribbon] = MEDAL_COLOURS[level - 1]!;
  return [
    { path: "M8 17v14l4.5-3.5L16 31l3.5-3.5L24 31V17z", fill: ribbon, edge: true },
    { path: level === 1 ? circle(11) : star(level === 2 ? 8 : 12, 12.6, level === 2 ? 10.2 : 10.4, 13), fill: body, edge: true },
    { path: circle(7.6), fill: centre, edge: false },
    { path: star(5, 6.6, 2.8, 13.4), fill: shine, edge: false },
  ];
}

export function drawMedal(ctx: CanvasRenderingContext2D, step: number, x: number, y: number, size: number): void {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(size / 32, size / 32);
  ctx.lineWidth = 1.8;
  ctx.strokeStyle = MEDAL_EDGE;
  for (const { path, fill, edge } of medalParts(step)) {
    const shape = new Path2D(path);
    ctx.fillStyle = fill;
    ctx.fill(shape);
    if (edge) ctx.stroke(shape);
  }
  ctx.restore();
}
