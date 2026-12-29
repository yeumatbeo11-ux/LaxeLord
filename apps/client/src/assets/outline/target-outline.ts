import { Matrix4, Vector3, type Mesh, type PerspectiveCamera, type WebGLRenderer } from "three";
import { isPkTarget } from "../../game/pk.js";
import type { Quality } from "../asset-store.js";
import type { CursorKind } from "./cursors.js";
import { Outlines, type OutlineJob, type OutlineSource } from "./edges.js";
import { Hover, type OutlinePick } from "./hover.js";

export type OutlineMode = "off" | "target" | "all";

type Light = "npc" | "enemy" | "player" | "thing" | "foreign";

export interface OutlineWorld {
  entity(id: number): { isSelf?: boolean; kind: string; dead?: boolean } | null | undefined;
  isShop(id: number): boolean;
  isWay?(id: number): boolean;
  thing(id: number): { kind: string; mine?: boolean } | null | undefined;
  duelOpponent: number | null | undefined;
}

export interface OutlineOptions {
  mode: OutlineMode;
  quality: Quality;
  canvas: HTMLCanvasElement;
  pick(x: number, y: number): OutlinePick;
  source(id: number): OutlineSource | null;
}

export interface OutlineFrame {
  gl: WebGLRenderer;
  camera: PerspectiveCamera;
  fog: { near: number; far: number } | null;
  view: { width: number; height: number; ratio: number };
  world: OutlineWorld;
  targetId: number | null;
  nowMs: number;
}

const COLORS: Record<Light, [number, number, number]> = {
  npc: [1, 1, 1],
  enemy: [1, 0.2, 0.12],
  player: [0.42, 0.76, 1],
  thing: [1, 0.8, 0.36],
  foreign: [0.72, 0.72, 0.72],
};
const WIDTHS = { hover: 1.8, chosen: 3 };

function lightOf(id: number, world: OutlineWorld): Light | null {
  const entity = world.entity(id);
  if (entity) {
    return entity.isSelf
      ? null
      : world.isShop(id) || entity.kind === "npc"
        ? "npc"
        : entity.kind === "monster"
          ? entity.dead
            ? null
            : "enemy"
          : (id === world.duelOpponent || isPkTarget(id)) && !entity.dead
            ? "enemy"
            : "player";
  }
  if (world.isShop(id) || world.isWay?.(id)) return "npc";
  const thing = world.thing(id);
  return thing?.kind === "post" || thing?.kind === "board" ? "npc" : thing ? (thing.mine ? "thing" : "foreign") : null;
}

function lit(mode: OutlineMode, targetId: number | null, hoverId: number | null, world: OutlineWorld): { id: number; light: Light; chosen: boolean }[] {
  const list: { id: number; light: Light; chosen: boolean }[] = [];
  if (mode === "off") return list;
  const add = (id: number | null, chosen: boolean) => {
    const light = id === null || list.some((each) => each.id === id) ? null : lightOf(id, world);
    if (light) list.push({ id: id!, light, chosen });
  };
  add(targetId, true);
  if (mode === "all") add(hoverId, false);
  return list;
}

function cursorOf(id: number | null, world: OutlineWorld): CursorKind | null {
  if (id !== null && world.isWay?.(id)) return "take";
  const light = id === null ? null : lightOf(id, world);
  return light === "enemy"
    ? "attack"
    : light === "npc"
      ? "talk"
      : light === "thing"
        ? world.thing(id!)?.kind === "node"
          ? "gather"
          : "take"
        : light === "foreign"
          ? "foreign"
          : null;
}

export const defaultMode = (all: boolean): OutlineMode => (all ? "all" : "target");

const LINE: Record<Quality, number> = { phone: 0.65, tablet: 0.85, desktop: 1 };
const NOTHING = { calls: 0, triangles: 0 };
const matrix = new Matrix4();

export class TargetOutline {
  options: OutlineOptions;
  mode: OutlineMode;
  edges: Mesh[];
  outlines: Outlines;
  hover: Hover;
  at = new Vector3();

  constructor(options: OutlineOptions) {
    this.options = options;
    this.mode = options.mode;
    this.outlines = new Outlines(options.quality);
    this.edges = this.outlines.edges;
    this.hover = new Hover(options.canvas);
  }

  render({ gl, camera, fog, view, world, targetId, nowMs }: OutlineFrame): { calls: number; triangles: number } {
    const hoverId = this.hover.update(nowMs, (x, y) => this.options.pick(x, y));
    this.hover.picture(cursorOf(hoverId, world), nowMs);
    const jobs: OutlineJob[] = [];
    for (const { id, light, chosen } of lit(this.mode, targetId, hoverId, world)) {
      const source = this.options.source(id);
      if (source) jobs.push({ source, color: COLORS[light], width: chosen ? WIDTHS.chosen : WIDTHS.hover, chosen, alpha: this.clear(source, camera, fog) });
    }
    return !jobs.length && !this.edges.some((edge) => edge.visible) ? NOTHING : this.outlines.render(gl, camera, jobs, { ...view, line: LINE[this.options.quality] });
  }

  clearHover(): void {
    this.hover.clear();
  }

  dispose(): void {
    this.hover.dispose();
    this.outlines.dispose();
  }

  clear(source: OutlineSource, camera: PerspectiveCamera, fog: { near: number; far: number } | null): number {
    if (!fog) return 1;
    if ("instance" in source) source.mesh.getMatrixAt(source.instance, matrix);
    else matrix.copy(source.matrixWorld);
    const t = Math.min(1, Math.max(0, (this.at.setFromMatrixPosition(matrix).distanceTo(camera.position) - fog.near) / Math.max(0.01, fog.far - fog.near)));
    return 1 - t * t;
  }
}
