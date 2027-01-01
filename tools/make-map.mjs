// Makes the gamedata files of the maps in custom-maps.json that have no donor, from the heights below. Usage: docs/NEW-MAP.md
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import sharp from "sharp";

const clamp = (v, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, v));
const smooth = (from, to, v) => {
  const t = clamp((v - from) / (to - from));
  return t * t * (3 - 2 * t);
};
const mix = (a, b, t) => a + (b - a) * t;
const blend = (a, b, t) => a.map((v, i) => mix(v, b[i], t));
const hash = (i, j) => {
  let h = Math.imul(i, 374761393) + Math.imul(j, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 2 ** 32;
};
/** Smooth random hills, 0 to 1, the same on every run; with `wrap` they repeat after that many steps. */
const noise = (x, y, wrap = 0) => {
  const [i, j] = [Math.floor(x), Math.floor(y)];
  const [u, v] = [smooth(0, 1, x - i), smooth(0, 1, y - j)];
  const at = (a, b) => (wrap ? hash(a % wrap, b % wrap) : hash(a, b));
  return mix(mix(at(i, j), at(i + 1, j), u), mix(at(i, j + 1), at(i + 1, j + 1), u), v);
};

/** 1 on the line through the points, 0 from `width` cells away. */
const onTrail = (points, width, x, y) => {
  let nearest = Infinity;
  for (let i = 1; i < points.length; i++) {
    const [[ax, ay], [bx, by]] = [points[i - 1], points[i]];
    const t = clamp(((x - ax) * (bx - ax) + (y - ay) * (by - ay)) / ((bx - ax) ** 2 + (by - ay) ** 2));
    nearest = Math.min(nearest, Math.hypot(x - mix(ax, bx, t), y - mix(ay, by, t)));
  }
  return 1 - smooth(width * 0.4, width, nearest);
};

/**
 * By map id. Lengths and heights in cells; x goes east and y north. Name, size and what stands there are in custom-maps.json.
 * height: of the ground, never below 0. water: its level. steep: the slope from which one cannot walk.
 * trail: 0 to 1, where the ground is bare. sky: the original map whose sky it has.
 */
const MAPS = {
  // Sunmere Valley: a meadow with a pond, hills all around, and a hollow in the south with the way out.
  60002: {
    water: 8,
    steep: 0.55,
    sky: 40006,
    fog: { Noon: [0.62, 0.77, 0.93], Dusk: [0.57, 0.33, 0.24], Night: [0.02, 0.04, 0.1] },
    colours: { grass: [[86, 122, 46], [128, 150, 62], [62, 98, 44]], soil: [150, 122, 82], sand: [184, 166, 118], rock: [118, 110, 98], bed: [44, 92, 104] },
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
};

const CHUNK = 32;
const UNITS = 25; // world units per cell
const STEP = 0.25; // of the heights in terrain.bin, in world units
const MAX_STEP = 4; // cells; the client's LEVEL_MAX
const SUN = [-0.45, 0.78, 0.43];
const PIXELS = { sd: 8, hd: 16 }; // per cell, of the ground picture

const root = fileURLToPath(new URL("..", import.meta.url));
const world = join(root, "apps", "server", "src", "game", "world", "data");
const gamedata = process.argv[2] ?? join(root, "gamedata");
const readJson = (file) => JSON.parse(readFileSync(file, "utf8"));
const maps2 = join(gamedata, "assets", "maps2");
const manifest = readJson(join(maps2, "manifest.merged.json"));
const gates = readJson(join(world, "space-gates.json")).gates;

/** One mesh as a binary glTF. `attributes` are [floats, how many per vertex]. */
function glb({ node, material, pictures, repeat, attributes, index }) {
  const parts = [[new Uint32Array(index), "SCALAR", 5125, 34963], ...Object.values(attributes).map(([data, n]) => [new Float32Array(data), `VEC${n}`, 5126, 34962])];
  const bufferViews = [];
  const accessors = [];
  let byteOffset = 0;
  for (const [data, type, componentType, target] of parts) {
    const count = type === "SCALAR" ? data.length : data.length / Number(type[3]);
    bufferViews.push({ buffer: 0, byteOffset, byteLength: data.byteLength, target });
    accessors.push({ bufferView: accessors.length, componentType, count, type });
    byteOffset += data.byteLength;
  }
  const points = attributes.POSITION[0];
  const axis = (pick) => [0, 1, 2].map((k) => points.reduce((best, v, i) => (i % 3 === k ? pick(best, v) : best), pick === Math.min ? Infinity : -Infinity));
  Object.assign(accessors[1], { min: axis(Math.min), max: axis(Math.max) });
  const wrap = repeat ? 10497 : 33071;
  const json = {
    asset: { version: "2.0", generator: "make-map" },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ name: node, mesh: 0 }],
    meshes: [{ primitives: [{ attributes: Object.fromEntries(Object.keys(attributes).map((name, i) => [name, i + 1])), indices: 0, material: 0 }] }],
    materials: [{ ...material, pbrMetallicRoughness: { metallicFactor: 0, baseColorTexture: { index: 0 } } }],
    textures: pictures.map((_, source) => ({ source, sampler: 0 })),
    images: pictures.map((uri) => ({ uri, mimeType: "image/webp" })),
    samplers: [{ magFilter: 9729, minFilter: 9987, wrapS: wrap, wrapT: wrap }],
    accessors,
    bufferViews,
    buffers: [{ byteLength: byteOffset }],
  };
  const text = Buffer.from(JSON.stringify(json));
  const head = Buffer.concat([text, Buffer.alloc(-text.length & 3, " ")]);
  const block = (data, kind) => {
    const start = Buffer.alloc(8);
    start.writeUInt32LE(data.length, 0);
    start.write(kind, 4, "latin1");
    return Buffer.concat([start, data]);
  };
  const body = Buffer.concat([block(head, "JSON"), block(Buffer.concat(parts.map(([data]) => Buffer.from(data.buffer))), "BIN\0")]);
  const start = Buffer.alloc(12);
  start.write("glTF", 0, "latin1");
  start.writeUInt32LE(2, 4);
  start.writeUInt32LE(body.length + 12, 8);
  return Buffer.concat([start, body]);
}

/** The reverse of parseTerrain in apps/client/src/data/terrain.ts, without fine patches. */
function terrainFile(cellsX, cellsY, heights, walk) {
  const count = cellsX * cellsY;
  const bits = Math.ceil(count / 8);
  const out = Buffer.alloc(20 + 2 * count + 2 * bits);
  [2, cellsX, cellsY].forEach((v, i) => out.writeUInt16LE(v, i * 2));
  out.writeFloatLE(0, 8);
  out.writeFloatLE(STEP, 12);
  const level = (x, y) => (x < 0 || y < 0 ? 0 : Math.round((heights[y * cellsX + x] * UNITS) / STEP));
  for (let i = 0; i < count; i++) {
    const [x, y] = [i % cellsX, Math.floor(i / cellsX)];
    const change = level(x, y) - level(x, y - 1) - (x ? level(x - 1, y) - level(x - 1, y - 1) : 0);
    out[20 + i] = change & 255;
    out[20 + count + i] = (change >> 8) & 255;
    if (walk[i]) out[20 + 2 * count + (i >> 3)] |= 1 << (i & 7);
  }
  return gzipSync(out);
}

async function makeMap(id, { name, size: [cellsX, cellsY], rect }) {
  const map = MAPS[id];
  if (manifest.maps[id]) throw new Error(`${id} is a map of the original game, choose another id for ${name}`);
  if (!map) throw new Error(`${name} (${id}) has neither a donor in custom-maps.json nor heights in tools/make-map.mjs`);
  if ([cellsX, cellsY].some((n) => n % CHUNK)) throw new Error(`${name} (${id}): its size must be a multiple of ${CHUNK}`);
  if (String(rect) !== String([0, 0, cellsX, cellsY])) throw new Error(`${name} (${id}): its rect must be ${[0, 0, cellsX, cellsY]}`);
  const [startX, startY] = gates.find((g) => g.map === Number(id)).arrive.map(Math.floor);
  const dir = join(maps2, id);
  for (const d of ["terrain", "tex/sd", "tex/hd"]) mkdirSync(join(dir, d), { recursive: true });
  const { height, water, colours } = map;

  // At the corners of the cells: what the meshes stand on. Between them the pictures take the average.
  const wide = cellsX + 1;
  const grid = (f) => Float32Array.from({ length: wide * (cellsY + 1) }, (_, i) => f(i % wide, Math.floor(i / wide)));
  const sample = (values, x, y) => {
    const [i, j] = [Math.min(Math.floor(x), cellsX - 1), Math.min(Math.floor(y), cellsY - 1)];
    const at = j * wide + i;
    return mix(mix(values[at], values[at + 1], x - i), mix(values[at + wide], values[at + wide + 1], x - i), y - j);
  };
  const corner = grid(height);
  if (corner.some((h) => !(h >= 0 && h * UNITS < 65535 * STEP))) throw new Error(`${name} (${id}): a height is below 0 or too high`);
  const slopeX = grid((x, y) => (height(x + 0.5, y) - height(x - 0.5, y)));
  const slopeY = grid((x, y) => (height(x, y + 0.5) - height(x, y - 0.5)));
  const normal = (x, y) => {
    const [a, b] = [-sample(slopeX, x, y), sample(slopeY, x, y)];
    const length = Math.hypot(a, 1, b);
    return [a / length, 1 / length, b / length];
  };

  // Where one can walk: dry and not steep, and only what can be reached from the gate.
  const count = cellsX * cellsY;
  const heights = Float32Array.from({ length: count }, (_, i) => height((i % cellsX) + 0.5, Math.floor(i / cellsX) + 0.5));
  const free = (x, y) =>
    x > 0 && y > 0 && x < cellsX - 1 && y < cellsY - 1 && heights[y * cellsX + x] > water + 0.1 && Math.hypot(sample(slopeX, x + 0.5, y + 0.5), sample(slopeY, x + 0.5, y + 0.5)) < map.steep;
  if (!free(startX, startY)) throw new Error(`${name} (${id}): its gate lets people out at ${startX},${startY}, where one cannot walk`);
  const walk = new Uint8Array(count);
  const next = [[startX, startY]];
  walk[startY * cellsX + startX] = 1;
  for (let p = next.pop(); p; p = next.pop()) {
    const [x, y] = p;
    for (const [nx, ny] of [[x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]]) {
      const at = ny * cellsX + nx;
      if (walk[at] || !free(nx, ny) || Math.abs(heights[at] - heights[y * cellsX + x]) > MAX_STEP) continue;
      walk[at] = 1;
      next.push([nx, ny]);
    }
  }
  writeFileSync(join(dir, "terrain.bin"), terrainFile(cellsX, cellsY, heights, walk));

  // The ground picture, over the whole map; its first row is the south.
  const [w, h] = [cellsX * PIXELS.hd, cellsY * PIXELS.hd];
  const ground = Buffer.alloc(w * h * 3);
  for (let j = 0, o = 0; j < h; j++) {
    for (let i = 0; i < w; i++) {
      const [x, y] = [(i + 0.5) / PIXELS.hd, (j + 0.5) / PIXELS.hd];
      const level = sample(corner, x, y) - water;
      const slope = Math.hypot(sample(slopeX, x, y), sample(slopeY, x, y));
      const rough = noise(x * 1.7, y * 1.7) - 0.5;
      const fine = noise(x * 5, y * 5) * 0.6 + hash(i, j) * 0.4;
      let c = blend(colours.grass[0], colours.grass[1], smooth(0.35, 0.75, noise(x / 13, y / 13) + rough * 0.35));
      c = blend(c, colours.grass[2], smooth(0.5, 0.8, noise(50 + x / 9, y / 9) + rough * 0.3));
      c = blend(c, colours.soil, 0.9 * smooth(0.35, 0.65, map.trail(x, y) + rough * 0.5));
      c = blend(c, colours.soil, 0.7 * smooth(0.72, 0.85, noise(x / 6, 90 + y / 6) + rough * 0.3));
      c = blend(c, colours.sand, 1 - smooth(0.35, 0.9, level + rough * 0.6));
      c = blend(c, colours.rock, smooth(0.6, 1, slope + rough * 0.5));
      c = blend(c, colours.bed, smooth(0, -1.2, level));
      for (const v of c) ground[o++] = clamp(v * (0.8 + 0.4 * fine), 0, 255);
    }
  }
  const picture = () => sharp(ground, { raw: { width: w, height: h, channels: 3 }, limitInputPixels: false });
  await picture().webp({ quality: 82 }).toFile(join(dir, "tex/hd/ground.webp"));
  await picture().resize(cellsX * PIXELS.sd).webp({ quality: 82 }).toFile(join(dir, "tex/sd/ground.webp"));

  // The sun on the hills, one pixel per cell: 128 leaves the ground as it is.
  const shine = Buffer.alloc(count * 3);
  for (let i = 0; i < count; i++) {
    const n = normal((i % cellsX) + 0.5, Math.floor(i / cellsX) + 0.5);
    shine.fill(Math.round(70 + 95 * clamp(n[0] * SUN[0] + n[1] * SUN[1] + n[2] * SUN[2])), i * 3, i * 3 + 3);
  }
  const light = () => sharp(shine, { raw: { width: cellsX, height: cellsY, channels: 3 } });
  await light().webp({ quality: 90 }).toFile(join(dir, "light.webp"));

  const side = Math.max(512, cellsX * 4);
  const shade = await light().resize(side, Math.round((side * cellsY) / cellsX), { fit: "fill" }).png().toBuffer();
  const top = await picture().resize(side).composite([{ input: shade, blend: "hard-light" }]).png().toBuffer();
  const pictures = join(gamedata, "data", "world", "maps");
  mkdirSync(pictures, { recursive: true });
  await sharp(top).flip().webp({ quality: 82 }).toFile(join(pictures, `${id}.webp`));

  const chunks = {};
  for (let cy = 0; cy < cellsY / CHUNK; cy++) {
    for (let cx = 0; cx < cellsX / CHUNK; cx++) {
      const [POSITION, NORMAL, TEXCOORD_0, index] = [[], [], [], []];
      let [low, high] = [Infinity, -Infinity];
      for (let j = 0; j <= CHUNK; j++) {
        for (let i = 0; i <= CHUNK; i++) {
          const [x, y] = [cx * CHUNK + i, cy * CHUNK + j];
          const z = corner[y * wide + x];
          [low, high] = [Math.min(low, z), Math.max(high, z)];
          POSITION.push(x, z, -y);
          NORMAL.push(...normal(x, y));
          TEXCOORD_0.push(x / cellsX, y / cellsY);
          const a = j * (CHUNK + 1) + i;
          if (i < CHUNK && j < CHUNK) index.push(a, a + 1, a + CHUNK + 2, a, a + CHUNK + 2, a + CHUNK + 1);
        }
      }
      const key = `${cx}_${cy}`;
      const file = `terrain/${key}.glb`;
      writeFileSync(
        join(dir, file),
        glb({
          node: `t_${key}`,
          material: { name: `map_${id}_ground`, extras: { layer: 0, lightMapTexture: 1 } },
          pictures: ["../tex/sd/ground.webp", "../light.webp"],
          attributes: { POSITION: [POSITION, 3], NORMAL: [NORMAL, 3], TEXCOORD_0: [TEXCOORD_0, 2], TEXCOORD_1: [TEXCOORD_0, 2] },
          index,
        }),
      );
      chunks[key] = { file: `maps2/${id}/${file}`, min: [cx * CHUNK, low, -(cy + 1) * CHUNK], max: [(cx + 1) * CHUNK, high, -cy * CHUNK] };
    }
  }

  // Water over every cell that reaches below its level, clearer where it is shallow.
  const [POSITION, NORMAL, COLOR_0, TEXCOORD_0, index] = [[], [], [], [], []];
  for (let i = 0; i < count; i++) {
    const [x, y] = [i % cellsX, Math.floor(i / cellsX)];
    const corners = [[x, y], [x + 1, y], [x + 1, y + 1], [x, y + 1]];
    if (corners.every(([a, b]) => corner[b * wide + a] >= water)) continue;
    const first = POSITION.length / 3;
    for (const [a, b] of corners) {
      POSITION.push(a, water, -b);
      NORMAL.push(0, 1, 0);
      COLOR_0.push(1, 1, 1, 0.9 * smooth(-0.1, 1.3, water - corner[b * wide + a]));
      TEXCOORD_0.push(a / 8, b / 8);
    }
    index.push(first, first + 1, first + 2, first, first + 2, first + 3);
  }
  const ripples = Buffer.alloc(128 * 128 * 3);
  for (let i = 0; i < 128 * 128; i++) {
    const [x, y] = [(i % 128) / 16, Math.floor(i / 128) / 16];
    const v = noise(x, y, 8) * 0.6 + noise(x * 2, y * 2, 16) * 0.4;
    ripples.set([46 + 30 * v, 112 + 36 * v, 128 + 36 * v].map(Math.round), i * 3);
  }
  await sharp(ripples, { raw: { width: 128, height: 128, channels: 3 } }).webp({ quality: 90 }).toFile(join(dir, "water.webp"));
  if (index.length) {
    writeFileSync(
      join(dir, "water.glb"),
      glb({
        node: "water_0",
        // Of the original ponds' kind (WaterLayers in apps/client/src/assets/manifest.ts): a base below 100 is a pond.
        material: {
          name: `map_${id}_water`,
          alphaMode: "BLEND",
          doubleSided: true,
          extras: { unlit: true, water: { base: [10, 10], detail: [2, 8, 8, 0, 0.18, 0], glow: [8, 8, 0, 1], bump: [8, 8, 0, 1], mirror: true } },
        },
        pictures: ["water.webp"],
        repeat: true,
        attributes: { POSITION: [POSITION, 3], NORMAL: [NORMAL, 3], COLOR_0: [COLOR_0, 4], TEXCOORD_0: [TEXCOORD_0, 2] },
        index,
      }),
    );
  }

  writeFileSync(join(dir, "instances.bin"), "");
  const sky = readJson(join(gamedata, "assets", manifest.maps[map.sky])).sky;
  const fog = Object.entries(map.fog).flatMap(([time, rgb]) => rgb.map((v, i) => [`${time}Color${"RGB"[i]}`, v]));
  const walkable = walk.reduce((sum, v) => sum + v, 0);
  // Last: the server takes this file as the sign that the map is complete.
  writeFileSync(
    join(dir, "map.json"),
    JSON.stringify({
      id: Number(id),
      chunkSize: CHUNK,
      terrain: { chunks },
      objects: { models: {}, instances: `maps2/${id}/instances.bin`, runs: [] },
      ...(index.length && { water: { file: `maps2/${id}/water.glb`, levels: [water] } }),
      sky,
      start: { pos: [startX + 0.5, heights[startY * cellsX + startX], -(startY + 0.5)] },
      fog: { Enable: "true", ...Object.fromEntries(fog) },
      fov: { Angle: 45, Far: 3500 },
    }),
  );
  console.log(`${id} ${name}: made, ${cellsX}x${cellsY} cells, ${walkable} to walk on`);
}

for (const [id, map] of Object.entries(readJson(join(world, "custom-maps.json")))) if (!map.donor) await makeMap(id, map);
