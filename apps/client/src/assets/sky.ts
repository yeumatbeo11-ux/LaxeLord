import { Group, Mesh, type Material, type Object3D } from "three";
import type { FogHours } from "./manifest.js";

export const NIGHT_SKIES: Record<number, string> = {
  40001: "skies/sky/40001.glb",
  40002: "skies/sky/40002.glb",
  40003: "skies/sky/40003.glb",
  40006: "skies/sky/40006.glb",
  50001: "skies/sky/50001.glb",
  50002: "skies/sky/40002.glb",
  60002: "skies/sky/40006.glb",
};

export type SkyName = "day" | "evening" | "night";

const HOURS: [number, SkyName, SkyName][] = [
  [6, "day", "night"],
  [16, "evening", "day"],
  [22, "night", "evening"],
];
const STEPS = 50;

export function skyAt(hour: number): { front: SkyName; alpha: number; behind: SkyName | null } {
  const h = ((hour % 24) + 24) % 24;
  const [start, front, behind] = HOURS.findLast(([from]) => h >= from) ?? HOURS[2]!;
  const alpha = h < start ? 1 : Math.floor(Math.min(1, h - start) * STEPS + 1e-6) / STEPS;
  return alpha < 1 ? { front, alpha, behind } : { front, alpha: 1, behind: null };
}

const AHEAD = 0.3;

interface SkyMesh {
  mesh: Mesh;
  order: number;
  opacity: number;
  cut: number;
}

export class SkyTurn {
  files: Record<SkyName, string>;
  fog: FogHours | undefined;
  root = new Group();
  asked = new Set<SkyName>();
  skies = new Map<SkyName, { object: Object3D; meshes: SkyMesh[] }>();
  shown = "";

  constructor(files: Record<SkyName, string>, fog: FogHours | undefined) {
    this.files = files;
    this.fog = fog;
    this.root.name = "sky";
  }

  static wanted(hour: number): SkyName[] {
    const names = [skyAt(hour), skyAt(hour + AHEAD)].flatMap(({ front, behind }) => (behind ? [front, behind] : [front]));
    return [...new Set(names)];
  }

  add(name: SkyName, object: Object3D): void {
    const sky = { object, meshes: [] as SkyMesh[] };
    object.traverse((child) => {
      if ((child.name &&= `${name} ${child.name}`), child instanceof Mesh) {
        const { opacity, alphaTest } = child.material as Material;
        sky.meshes.push({ mesh: child, order: child.renderOrder, opacity, cut: alphaTest });
      }
    });
    object.visible = false;
    this.skies.set(name, sky);
    this.root.add(object);
    this.shown = "";
  }

  turn(hour: number): boolean {
    let { front, alpha, behind } = skyAt(hour);
    if (!this.skies.has(front)) [front, alpha, behind] = [behind && this.skies.has(behind) ? behind : ([...this.skies.keys()][0] ?? front), 1, null];
    const key = `${front} ${alpha} ${behind}`;
    if (key === this.shown) return false;
    this.shown = key;
    for (const [name, { object, meshes }] of this.skies) {
      const fade = name === front ? alpha : 1;
      object.visible = (name === front && alpha > 0) || name === behind;
      for (const { mesh, order, opacity, cut } of meshes) {
        const material = mesh.material as Material;
        mesh.renderOrder = name === front ? order : order - 200;
        material.opacity = opacity * fade;
        material.alphaTest = cut * fade;
      }
    }
    return true;
  }

  fogAt(hour: number): number | undefined {
    if (!this.fog) return undefined;
    const { front, alpha, behind } = skyAt(hour);
    const to = this.fog[front];
    const from = this.fog[behind ?? front];
    return [16, 8, 0].reduce((color, shift) => (color << 8) | Math.round(((from >> shift) & 255) * (1 - alpha) + ((to >> shift) & 255) * alpha), 0);
  }
}
