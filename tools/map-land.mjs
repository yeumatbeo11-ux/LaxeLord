// The ground of the maps with no donor: heights, colours and where one can walk. For tools/make-map.mjs and tools/make-world.mjs.
import { NEW_MAPS } from "./new-maps.mjs";

export const clamp = (v, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, v));
export const smooth = (from, to, v) => {
  const t = clamp((v - from) / (to - from));
  return t * t * (3 - 2 * t);
};
export const mix = (a, b, t) => a + (b - a) * t;
export const blend = (a, b, t) => a.map((v, i) => mix(v, b[i], t));
export const hash = (i, j) => {
  let h = Math.imul(i, 374761393) + Math.imul(j, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 2 ** 32;
};
/** Smooth random hills, 0 to 1, the same on every run; with `wrap` they repeat after that many steps. */
export const noise = (x, y, wrap = 0) => {
  const [i, j] = [Math.floor(x), Math.floor(y)];
  const [u, v] = [smooth(0, 1, x - i), smooth(0, 1, y - j)];
  const at = (a, b) => (wrap ? hash(a % wrap, b % wrap) : hash(a, b));
  return mix(mix(at(i, j), at(i + 1, j), u), mix(at(i, j + 1), at(i + 1, j + 1), u), v);
};

const toTrail = (points, x, y) => {
  let nearest = Infinity;
  for (let i = 1; i < points.length; i++) {
    const [[ax, ay], [bx, by]] = [points[i - 1], points[i]];
    const t = clamp(((x - ax) * (bx - ax) + (y - ay) * (by - ay)) / ((bx - ax) ** 2 + (by - ay) ** 2));
    nearest = Math.min(nearest, Math.hypot(x - mix(ax, bx, t), y - mix(ay, by, t)));
  }
  return nearest;
};

/** 1 on the line through the points, 0 from `width` cells away. */
const onTrail = (points, width, x, y) => 1 - smooth(width * 0.4, width, toTrail(points, x, y));

export const SIDE = 160;
const MIDDLE = SIDE / 2;
const WATER = 8;

/** Around the middle of the map, by quarter turns to the left. */
export const turned = ([x, y], turns) => (turns ? turned([SIDE - y, x], turns - 1) : [x, y]);

/** Before its turn: the gate in the west, the way out in a hollow in the south, and a trail between them past the middle. */
const GATE = { at: [36.5, 84.5], arrive: [39.5, 84.5] };
const EXIT = { rect: [75, 15, 85, 18] };

/** Where the Space-Time Gate and the way out of a new map are. */
export function doors({ turn }) {
  const [[x0, y0], [x1, y1]] = [turned(EXIT.rect.slice(0, 2), turn), turned(EXIT.rect.slice(2), turn)];
  return {
    at: turned(GATE.at, turn),
    arrive: turned(GATE.arrive, turn).map(Math.floor),
    face: turn * 90,
    exit: [Math.min(x0, x1), Math.min(y0, y1), Math.max(x0, x1), Math.max(y0, y1)],
  };
}

function land(row) {
  const { seed, turn, sky, colours, hills, dunes, river, shore } = row;
  const random = (i) => hash(1000 + seed * 31, i * 7 + seed);
  // Every map takes its own piece of the same endless noise.
  const [ox, oy] = [seed * 137, seed * 59];
  const wave = (x, y, size) => noise(ox + x / size, oy + y / size);
  const bend = [52 + 10 * random(1), 80 + 22 * (random(2) - 0.5), 72 + 30 * (random(3) - 0.5)];
  const trail = [[30, 84.5], [44, 84.5], [bend[0], 82 + 12 * (random(4) - 0.5)], [bend[1], bend[2]], [80, 48], [80, 12]];

  /** Places off the trail and apart from each other, for ponds and crags of those radii. */
  const taken = [];
  const places = (radii, first) =>
    radii.flatMap((radius, n) => {
      for (let i = 0; i < 400; i++) {
        const [angle, far] = [2 * Math.PI * random(first + n * 1000 + i * 2), 50 * Math.sqrt(random(first + n * 1000 + i * 2 + 1))];
        const [x, y] = [MIDDLE + far * Math.cos(angle), MIDDLE + 2 + far * Math.sin(angle)];
        if (toTrail(trail, x, y) < radius + 7 || taken.some(([a, b, r]) => Math.hypot(x - a, y - b) < r + radius + 5)) continue;
        taken.push([x, y, radius]);
        return [[x, y, radius]];
      }
      return [];
    });
  const ponds = places(row.ponds.map((r) => r * 1.3), 10);
  const crags = places(Array.from({ length: row.crags }, (_, i) => 2.5 + 2.5 * random(500 + i)), 20_000);
  const fords = [bend[0] + 4, 112];

  const height = (x0, y0) => {
    const [x, y] = turned([x0, y0], (4 - turn) % 4);
    const rolling = dunes ? 0.5 + 0.5 * Math.sin(x / 7 + y / 15 + 3 * wave(x, y, 30)) : wave(x, y, 21);
    let h = WATER + 1 + hills * rolling + 0.7 * wave(x, y, 8);
    for (const [px, py, r] of ponds) {
      const d = Math.hypot(x - px, y - py) + 3 * wave(x, y, 6) - 1.5;
      if (d < r + 8) h = mix(WATER + 0.9, h, smooth(r, r + 8, d)) - 3.2 * (1 - smooth(r * 0.3, r, d));
    }
    if (river) {
      const d = Math.abs(x - (96 + 9 * Math.sin(y / 17 + seed)));
      const bed = mix(WATER + 0.9, h, smooth(5, 13, d)) - 2.8 * (1 - smooth(2, 5.5, d));
      // The fords are dry, so that one gets to the other side.
      h = mix(bed, Math.min(h, WATER + 1.4), Math.max(...fords.map((at) => 1 - smooth(4, 8, Math.abs(y - at)))) * (1 - smooth(8, 14, d)));
    }
    for (const [px, py, r] of crags) {
      const d = Math.hypot(x - px, y - py) + 1.6 * (wave(x, y, 3) - 0.5);
      if (d < r + 1) h += (4 + r) * (1 - smooth(r * 0.35, r + 0.6, d)) * (0.8 + 0.4 * wave(x, y, 2));
    }
    // Level where the sign of the gate lies on the ground.
    h = mix(WATER + 1.4 + hills / 2, h, smooth(7, 14, Math.hypot(x - GATE.at[0], y - GATE.at[1])));
    const [dx, dy] = [x - MIDDLE, y - MIDDLE - 2];
    const around = Math.hypot(dx, dy) || 1;
    const edge = 52 + 9 * noise(ox + 20 + (2.5 * dx) / around, oy + 20 + (2.5 * dy) / around);
    const hollow = Math.exp(-(((x - MIDDLE) / 7) ** 2)) * smooth(60, 40, y) * smooth(4, 14, y);
    const rim = smooth(0, 15, around - edge) * (12 + 5 * wave(x, y, 9)) * (1 - hollow);
    // The sea takes the place of the hills in the east; one cannot walk in water either.
    const sea = shore ? smooth(118, 132, x + 6 * wave(x, y, 14)) * smooth(14, 40, y) * smooth(150, 124, y) : 0;
    return mix(h + rim, WATER - 3 + 1.2 * wave(x, y, 9), sea);
  };
  const { noon } = colours;
  return {
    water: WATER,
    steep: 0.55,
    sky,
    fog: { Noon: noon, Dusk: [0.57, 0.33, 0.24].map((v, i) => mix(v, noon[i] * 0.6, 0.4)), Night: noon.map((v) => v * 0.1) },
    colours,
    waves: colours.waves,
    height,
    trail: (x0, y0) => {
      const [x, y] = turned([x0, y0], (4 - turn) % 4);
      return onTrail(trail, 3.2, x + 2 * wave(x, y, 7) - 1, y);
    },
  };
}

/**
 * By map id. Lengths and heights in cells; x goes east and y north. Name, size and what stands there are in custom-maps.json.
 * height: of the ground, never below 0. water: its level. steep: the slope from which one cannot walk.
 * trail: 0 to 1, where the ground is bare. sky: the original map whose sky it has. waves: the colour of the water.
 */
export const LANDS = {
  // Sunmere Valley: a meadow with a pond, hills all around, and a hollow in the south with the way out.
  60002: {
    water: 8,
    steep: 0.55,
    sky: 40006,
    fog: { Noon: [0.62, 0.77, 0.93], Dusk: [0.57, 0.33, 0.24], Night: [0.02, 0.04, 0.1] },
    colours: { grass: [[86, 122, 46], [128, 150, 62], [62, 98, 44]], soil: [150, 122, 82], sand: [184, 166, 118], rock: [118, 110, 98], bed: [44, 92, 104] },
    waves: [46, 112, 128],
    height(x, y) {
      const [dx, dy] = [x - 80, y - 82];
      const meadow = 9 + 2.2 * noise(x / 21, y / 21) + 0.7 * noise(x / 8, y / 8);
      const pond = Math.hypot((x - 100) / 1.15, y - 94) + 3 * noise(x / 6, y / 6);
      const shore = mix(8.9, meadow, smooth(13, 30, pond)) - 3.2 * (1 - smooth(4, 16, pond));
      // Sampled on a circle, so that the edge closes where it began.
      const around = Math.hypot(dx, dy) || 1;
      const edge = 52 + 9 * noise(20 + (2.5 * dx) / around, 20 + (2.5 * dy) / around);
      const hollow = Math.exp(-(((x - 80) / 7) ** 2)) * smooth(60, 40, y) * smooth(4, 14, y);
      const rim = smooth(0, 15, around - edge) * (12 + 5 * noise(x / 9, y / 9)) * (1 - hollow);
      return shore + rim;
    },
    trail: (x, y) => onTrail([[35, 84], [52, 80], [70, 70], [79, 50], [80, 12]], 3.2, x + 2 * noise(x / 7, y / 7) - 1, y),
  },
  ...Object.fromEntries(NEW_MAPS.map((row) => [row.id, land(row)])),
};

const MAX_STEP = 4; // cells; the client's LEVEL_MAX

/** Where one can walk: dry and not steep, and only what can be reached from the gate. */
export function groundOf({ height, water, steep }, [cellsX, cellsY], [startX, startY]) {
  // At the corners of the cells: what the meshes stand on. Between them the pictures take the average.
  const wide = cellsX + 1;
  const grid = (f) => Float32Array.from({ length: wide * (cellsY + 1) }, (_, i) => f(i % wide, Math.floor(i / wide)));
  const sample = (values, x, y) => {
    const [i, j] = [Math.min(Math.floor(x), cellsX - 1), Math.min(Math.floor(y), cellsY - 1)];
    const at = j * wide + i;
    return mix(mix(values[at], values[at + 1], x - i), mix(values[at + wide], values[at + wide + 1], x - i), y - j);
  };
  const corner = grid(height);
  const slopeX = grid((x, y) => height(x + 0.5, y) - height(x - 0.5, y));
  const slopeY = grid((x, y) => height(x, y + 0.5) - height(x, y - 0.5));

  const count = cellsX * cellsY;
  const heights = Float32Array.from({ length: count }, (_, i) => height((i % cellsX) + 0.5, Math.floor(i / cellsX) + 0.5));
  const free = (x, y) =>
    x > 0 && y > 0 && x < cellsX - 1 && y < cellsY - 1 && heights[y * cellsX + x] > water + 0.1 && Math.hypot(sample(slopeX, x + 0.5, y + 0.5), sample(slopeY, x + 0.5, y + 0.5)) < steep;
  const walk = new Uint8Array(count);
  const next = free(startX, startY) ? [[startX, startY]] : [];
  if (next.length) walk[startY * cellsX + startX] = 1;
  for (let p = next.pop(); p; p = next.pop()) {
    const [x, y] = p;
    for (const [nx, ny] of [[x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]]) {
      const at = ny * cellsX + nx;
      if (walk[at] || !free(nx, ny) || Math.abs(heights[at] - heights[y * cellsX + x]) > MAX_STEP) continue;
      walk[at] = 1;
      next.push([nx, ny]);
    }
  }
  return { corner, slopeX, slopeY, sample, heights, walk };
}
