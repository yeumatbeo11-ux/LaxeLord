const MODELS: Record<string, [file: string, radius: number]> = {
  fence: ["maps2/50001/obj/32000702.glb", 2.02],
  rope: ["maps2/40006/obj/32350409.glb", 1.09],
  pots: ["maps2/40006/obj/32350512.glb", 1.27],
  sacks: ["maps2/40006/obj/32350528.glb", 0.69],
  rope2: ["maps2/50001/obj/32000775.glb", 1.11],
  pots2: ["maps2/50001/obj/32000783.glb", 1.27],
};
const FENCE_HALF = 1.88;

export type PenProp = [model: string, x: number, y: number, z: number, turn: number, scale: number];

const PENS: Record<number, PenProp[]> = {
  40006: [
    ["fence", 322, 4.63, 105.5, 0, 0.8],
    ["fence", 322, 4.63, 111.5, 0, 0.8],
    ["fence", 326.5, 4.63, 107, 90, 0.8],
    ["fence", 325, 4.63, 105.5, 0, 0.8],
    ["fence", 325, 4.63, 111.5, 0, 0.8],
    ["fence", 326.5, 4.63, 110, 90, 0.8],
    ["fence", 320.5, 4.63, 107, 90, 0.8],
    ["rope", 319.4, 4.18, 105.9, 20, 0.6],
    ["pots", 325.2, 4.3, 110.2, 200, 0.6],
    ["sacks", 319.6, 4.33, 104.6, 70, 0.85],
  ],
  50001: [
    ["fence", 219, 91.25, 542.3, 0, 0.8],
    ["fence", 219, 91.19, 548.3, 0, 0.8],
    ["fence", 223.5, 91.26, 543.8, 90, 0.8],
    ["fence", 222, 91.3, 542.3, 0, 0.8],
    ["fence", 222, 91.19, 548.3, 0, 0.8],
    ["fence", 223.5, 91.21, 546.8, 90, 0.8],
    ["fence", 217.5, 91.21, 543.8, 90, 0.8],
    ["rope2", 216.3, 90.76, 543, 20, 0.6],
    ["pots2", 222.2, 90.88, 547.2, 200, 0.6],
  ],
};

export interface PenPropEntry {
  file: string;
  node: string;
  center: [number, number, number];
  radius: number;
  turning: boolean;
  runs: unknown[];
}

export function penProps(
  mapId: number,
  list: PenProp[] | undefined = PENS[mapId],
): { entry: PenPropEntry; places: { count: number; spheres: Float32Array; matrices: Float32Array } }[] {
  return Object.keys(MODELS).flatMap((model) => {
    const props = list?.filter((p) => p[0] === model) ?? [];
    const [file, radius] = MODELS[model]!;
    const count = props.length;
    if (!count) return [];
    const spheres = new Float32Array(count * 4);
    const matrices = new Float32Array(count * 16);
    props.forEach(([, x, y, z, turn, scale], i) => {
      const c = Math.cos((turn * Math.PI) / 180) * scale;
      const s = Math.sin((turn * Math.PI) / 180) * scale;
      matrices.set([c, 0, -s, 0, 0, scale, 0, 0, s, 0, c, 0, x, y, -z, 1], i * 16);
      spheres.set([x, y, -z, radius * scale], i * 4);
    });
    return [
      {
        entry: { file, node: `o${file.match(/(\d+)\.glb$/)![1]}`, center: [0, 0, 0], radius, turning: false, runs: [] },
        places: { count, spheres, matrices },
      },
    ];
  });
}

function fenceTiles(list: PenProp[]): [number, number][] {
  const tiles = new Map<string, [number, number]>();
  for (const [model, x, , z, turn, scale] of list) {
    if (model !== "fence") continue;
    const c = Math.cos((turn * Math.PI) / 180);
    const s = Math.sin((turn * Math.PI) / 180);
    const half = FENCE_HALF * scale - 0.05;
    for (let d = -half; d <= half; d += 0.1) {
      const tile: [number, number] = [Math.floor(x + c * d), Math.floor(z + s * d)];
      tiles.set(tile.join(), tile);
    }
  }
  return [...tiles.values()];
}

export function closePens<T extends { close?(tiles: [number, number][]): void }>(mapId: number, terrain: T): T {
  if (PENS[mapId]) terrain.close?.(fenceTiles(PENS[mapId]));
  return terrain;
}
