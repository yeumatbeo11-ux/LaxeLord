import { Group, Quaternion, Vector3, type Object3D } from "three";
import type { AssetStore } from "../assets/asset-store.js";
import { seam } from "../assets/materials.js";
import { MOUNTS } from "../data/mounts.js";
import { Decals } from "../engine/render/decals.js";
import { wrapAngle } from "../game/coords.js";
import { AnimalFigure, approach } from "./animal-figure.js";
import { wildMount } from "./tack.js";

const LOAD_WITHIN = 900;
const DROP_BEYOND = 1100;
const LOOK_WITHIN = 225;
const LOOK_MOST = 0.75;
const LOOK_TAU = 0.35;
const FADE_SECONDS = 0.5;
const SHADOW_ALPHA = 0.62 * 0.72;
const UP = new Vector3(0, 1, 0);

type ServerPoint = { x: number; y: number; z: number };

export interface YoungWorld {
  heading(facing: number): number;
  add(object: Object3D): void;
  remove(object: Object3D): void;
  groundHeight(x: number, y: number): number;
  toScene(point: ServerPoint, out: Vector3): Vector3;
  onFrame(run: (dt: number) => void): () => void;
}

function lookToward(dx: number, dy: number, facing: number): number {
  if (Math.hypot(dx, dy) > LOOK_WITHIN) return 0;
  const angle = wrapAngle(Math.atan2(dy, dx) - facing);
  return Math.abs(angle) > 2.2 ? 0 : Math.min(LOOK_MOST, Math.max(-0.75, angle));
}

export function standYoung(
  world: YoungWorld,
  { assets, still }: { assets: AssetStore; still: () => boolean },
  spot: { mount: number; x: number; y: number; facing: number },
  person: () => { x: number; y: number } | null,
  hidden: () => boolean,
): () => void {
  const mount = MOUNTS.get(spot.mount);
  const at: ServerPoint = { x: spot.x, y: spot.y, z: 0 };
  const scenePoint = new Vector3();
  const turn = new Quaternion().setFromAxisAngle(UP, world.heading(spot.facing));
  if (!mount) return () => {};
  let figure: AnimalFigure | null = null;
  let holder: Group | null = null;
  let decals: Decals | null = null;
  let loading = false;
  let gone = false;
  let yaw = 0;
  const unload = () => {
    figure?.dispose();
    if (holder) world.remove(holder);
    if (decals) {
      world.remove(decals.mesh);
      decals.mesh.geometry.dispose();
      decals.mesh.material.dispose();
    }
    figure = holder = decals = null;
  };
  const load = () => {
    loading = true;
    assets
      .actor({ kind: "monster", modelId: mount.model })
      .then((asset) => {
        if (gone) asset.release();
        else {
          world.add((holder = new Group()));
          figure = new AnimalFigure(wildMount(mount), asset, holder);
          figure.shown = 0;
        }
      })
      .then(
        () => {
          loading = false;
        },
        (error) => console.warn("no young animal", error),
      );
  };
  const place = () => {
    const ground = world.groundHeight(at.x, at.y);
    if (!figure || !holder || (decals && ground === at.z)) return;
    at.z = ground;
    figure.stand(holder, world.toScene(at, scenePoint), turn);
    if (seam()) return;
    if (!decals) world.add((decals = new Decals()).mesh);
    decals.begin();
    for (const blot of mount.blots) {
      decals.shadow(at.x + Math.cos(spot.facing) * blot * 25, at.y + Math.sin(spot.facing) * blot * 25, ground, mount.blot * 25, SHADOW_ALPHA, (x, y) => world.groundHeight(x, y));
    }
    decals.end();
  };
  const stop = world.onFrame((dt) => {
    const near = person();
    const distance = near ? Math.hypot(near.x - at.x, near.y - at.y) : Infinity;
    if (!figure) {
      if (distance < LOAD_WITHIN && !loading) load();
      return;
    }
    if (distance > DROP_BEYOND) {
      unload();
      return;
    }
    place();
    const hide = hidden();
    figure.shown = hide ? 0 : figure.shown + dt / FADE_SECONDS;
    if (decals) decals.mesh.visible = !hide;
    if (!hide) {
      figure.go("idle", 0, dt);
      yaw = still() ? 0 : approach(yaw, lookToward(near!.x - at.x, near!.y - at.y, spot.facing), dt, LOOK_TAU);
      if (yaw) figure.look(yaw);
    }
  });
  return () => {
    gone = true;
    stop();
    unload();
  };
}
