import {
  Matrix4,
  Quaternion,
  SRGBColorSpace,
  MeshLambertMaterial,
  DynamicDrawUsage,
  CylinderGeometry,
  MeshBasicMaterial,
  InstancedMesh,
  BufferGeometry,
  LinearMipmapLinearFilter,
  Texture,
  AnimationMixer,
  Vector3,
  BufferAttribute,
  Mesh,
  AdditiveBlending,
  DoubleSide,
} from "three";
import type { AnimationAction, Camera, Object3D } from "three";
import { el } from "./dom.js";
import { gunzip, readMeshPack } from "../assets/mesh-pack.js";
import { fightAnims } from "../data/combat.js";
import type { Players, PlayerActor } from "../characters/players.js";
import type { PlayerLook } from "../characters/pc-assembly.js";
import type { Quality } from "../assets/asset-store.js";

const STALLS_PER_SHAPE = 160;
const DETAIL: Record<Quality, number> = { phone: 6, tablet: 14, desktop: 30 };
const WHOLE: Record<Quality, number> = { phone: 6, tablet: 20, desktop: 64 };
const STALLS: Record<Quality, number> = { phone: 40, tablet: 80, desktop: STALLS_PER_SHAPE };
const SIGNS: Record<Quality, number> = { phone: 10, tablet: 18, desktop: 30 };
const RANGE: Record<Quality, number> = { phone: 900, tablet: 1300, desktop: 1700 };
const SIGN_RANGE = 900;
const PLACE_EVERY_MS = 400;
const KEEP_BIAS = 0.85;
const GROUND_RADIUS: Record<Quality, number> = { phone: 7, tablet: 8, desktop: 9 };
const TILE_INSET = 0.03;
const GROUND_FADE_S = 0.4;
const GOOD_COLOUR = [0.05, 0.62, 0.08];
const BAD_COLOUR = [0.85, 0.06, 0.02];

export interface MarketShop {
  id: number;
  x: number;
  y: number;
  z?: number;
  name: string;
  facing: number;
  classId: number;
  look: number[];
  equip: number[];
  weaponSet: number;
}

export interface MarketSceneHook {
  quality: Quality;
  camera: Camera;
  unitsPerSceneUnit: number;
  add(object: Object3D): void;
  remove(object: Object3D): void;
  heading(facing: number): number;
  groundHeight(x: number, y: number): number;
  toScene(point: { x: number; y: number; z: number }, out: Vector3): Vector3;
  onFrame(listener: (seconds: number, nowMs: number) => void): () => void;
}

export interface MarketPlacing {
  x: number;
  y: number;
  changes: number;
  good(x: number, y: number): boolean;
}

export interface MarketFigures {
  detail: number;
  signs: HTMLDivElement;
  onTap: (id: number) => void;
  set(shops: MarketShop[], own: number, guided: number): void;
  placing(placing: MarketPlacing | null): void;
  pick(
    ray: { origin: { x: number; y: number; z: number }; dir: { x: number; y: number; z: number } },
    spread: number,
  ): { id: number; distance: number; radius: number } | null;
  isShop(id: number): boolean;
  object(id: number): Object3D | null;
  stats(): { shops: number; detailed: number; ground: number };
  dispose(): void;
}

interface Figure {
  asset: PlayerActor;
  mixer: AnimationMixer;
  playing: AnimationAction | null;
  idle: number;
}

interface Stall {
  shop: MarketShop;
  feet: Vector3;
  z: number;
  sign: HTMLButtonElement;
  near: number;
  whole: boolean;
  figure: Figure | "coming" | "failed" | null;
  turn: number;
}

const lookOf = (shop: MarketShop): PlayerLook => ({
  classId: shop.classId,
  sex: shop.look[0] === 2 ? 2 : 1,
  face: shop.look[1] ?? 1,
  hair: shop.look[2] ?? 1,
  colours: { hair: shop.look[3] ?? 1, eyes: 1 },
  bodySize: 0,
  equip: [...shop.equip],
  weaponSet: +(shop.weaponSet === 1),
});

interface MarketIndex {
  mesh: string;
  sheet: string;
  small: string;
  stalls: string[];
}

async function loadStalls(base: string, small: boolean): Promise<{ shapes: (BufferGeometry | undefined)[]; sheet: Texture }> {
  const get = async (file: string): Promise<Response> => {
    const response = await fetch(`${base}market/${file}`);
    if (!response.ok) throw Error(`${file}: ${response.status}`);
    return response;
  };
  const index = (await (await get("index.json")).json()) as MarketIndex;
  const [meshes, bitmap] = await Promise.all([
    get(index.mesh)
      .then((r) => r.arrayBuffer())
      .then(gunzip)
      .then(readMeshPack),
    get(small ? index.small : index.sheet)
      .then((r) => r.blob())
      .then((b) => createImageBitmap(b, { premultiplyAlpha: "none", colorSpaceConversion: "none" })),
  ]);
  const sheet = new Texture(bitmap);
  Object.assign(sheet, {
    flipY: false,
    colorSpace: SRGBColorSpace,
    minFilter: LinearMipmapLinearFilter,
    anisotropy: small ? 1 : 4,
    needsUpdate: true,
  });
  return { shapes: [...index.stalls, ...index.stalls.map((s) => `${s}-far`)].map((s) => meshes.get(s)), sheet };
}

export function createMarketFigures({
  hook,
  players,
  base = "/assets/",
}: {
  hook: MarketSceneHook;
  players: Players;
  base?: string;
}): MarketFigures {
  const { quality } = hook;
  const stalls = new Map<number, Stall>();
  const signs = el("div", "mk-signs");
  const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)");
  const UP = new Vector3(0, 1, 0);
  let meshes: InstancedMesh[] = [];
  let retryAt = -Infinity;

  function loadMeshes(now: number): void {
    if (now < retryAt) return;
    retryAt = Infinity;
    loadStalls(base, quality === "phone").then(
      ({ shapes, sheet }) => {
        const material = new MeshLambertMaterial({ map: sheet, alphaTest: 0.5, side: DoubleSide });
        material.onBeforeCompile = (shader) => {
          shader.vertexShader = shader.vertexShader.replace(
            "#include <project_vertex>",
            `#include <project_vertex>
          vec4 nearer = projectionMatrix * (mvPosition + vec4(0.0, 0.0, 0.25, 0.0));
          if (nearer.w > 0.0) gl_Position.z = nearer.z / nearer.w * gl_Position.w;`,
          );
        };
        meshes = shapes.map((shape) => {
          const mesh = new InstancedMesh(shape, material, STALLS_PER_SHAPE);
          mesh.name = "market stalls";
          mesh.instanceMatrix.setUsage(DynamicDrawUsage);
          mesh.frustumCulled = mesh.visible = false;
          return mesh;
        });
        if (disposed) dropMeshes();
        else for (const mesh of meshes) hook.add(mesh);
        placedAt = -Infinity;
      },
      (error: unknown) => {
        retryAt = performance.now() + 2e4;
        if (!disposed) console.warn("market: no stalls", error);
      },
    );
  }

  function dropMeshes(): void {
    for (const mesh of meshes) {
      hook.remove(mesh);
      mesh.geometry.dispose();
      mesh.dispose();
    }
    const material = meshes[0]?.material as MeshLambertMaterial | undefined;
    (material?.map?.image as ImageBitmap | undefined)?.close?.();
    material?.map?.dispose();
    material?.dispose();
    meshes = [];
  }

  const way = new Mesh(
    new CylinderGeometry(0.5, 0.7, 14, 12, 1, true).translate(0, 7, 0),
    new MeshBasicMaterial({
      color: "#ffd060",
      transparent: true,
      opacity: 0.35,
      blending: AdditiveBlending,
      depthWrite: false,
      side: DoubleSide,
      fog: false,
    }),
  );
  way.name = "market way";
  way.visible = false;
  hook.add(way);

  let ground: Mesh<BufferGeometry, MeshBasicMaterial> | null = null;
  let placing: MarketPlacing | null = null;
  let groundKey = "";
  let guided = 0;
  let own = 0;
  let placedAt = -Infinity;
  let disposed = false;

  const figures: MarketFigures = {
    detail: DETAIL[quality],
    signs,
    onTap: () => undefined,
    set(shops, ownId, guidedId) {
      [own, guided] = [ownId, guidedId];
      const seen = new Set<number>();
      for (const shop of shops) {
        seen.add(shop.id);
        const stall = stalls.get(shop.id);
        if (stall && stall.shop.x === shop.x && stall.shop.y === shop.y && stall.shop.equip === shop.equip) stall.shop = shop;
        else {
          if (stall) removeStall(stall);
          const sign = el("button", "mk-sign", { type: "button", hidden: true, onclick: () => figures.onTap(shop.id) });
          signs.append(sign);
          stalls.set(shop.id, { shop, feet: new Vector3(), z: NaN, sign, near: Infinity, whole: false, figure: null, turn: 0 });
        }
      }
      for (const [id, stall] of stalls) {
        if (!seen.has(id)) {
          removeStall(stall);
          stalls.delete(id);
        }
      }
      for (const { shop, sign } of stalls.values()) {
        if (sign.textContent !== shop.name) sign.textContent = shop.name;
        sign.classList.toggle("is-own", shop.id === own);
        sign.classList.toggle("is-guided", shop.id === guided);
      }
      placedAt = -Infinity;
    },
    placing(next) {
      placing = next;
    },
    pick(ray, spread) {
      let best: { id: number; distance: number; radius: number } | null = null;
      for (const { shop, z } of stalls.values()) {
        const dx = shop.x - ray.origin.x;
        const dy = shop.y - ray.origin.y;
        const dz = z + 22 - ray.origin.z;
        const along = dx * ray.dir.x + dy * ray.dir.y + dz * ray.dir.z;
        if (!(along > 0)) continue;
        const radius = Math.max(16, spread * along);
        if (Math.hypot(dx - ray.dir.x * along, dy - ray.dir.y * along, dz - ray.dir.z * along) <= radius && (!best || along < best.distance)) {
          best = { id: -shop.id, distance: along, radius };
        }
      }
      return best;
    },
    isShop: (id) => stalls.has(-id),
    object: (id) => {
      const figure = stalls.get(-id)?.figure;
      return figure && typeof figure == "object" ? figure.asset.scene : null;
    },
    stats: () => ({
      shops: stalls.size,
      detailed: [...stalls.values()].filter((s) => s.figure && typeof s.figure == "object").length,
      ground: ground ? ground.material.opacity : 0,
    }),
    dispose() {
      disposed = true;
      offFrame();
      for (const stall of stalls.values()) removeStall(stall);
      stalls.clear();
      dropGround();
      dropMeshes();
      hook.remove(way);
      way.geometry.dispose();
      way.material.dispose();
      signs.remove();
    },
  };

  function dropFigure(stall: Stall): void {
    stall.turn++;
    if (stall.figure && typeof stall.figure == "object") {
      stall.figure.mixer.stopAllAction();
      stall.figure.mixer.uncacheRoot(stall.figure.asset.scene);
      hook.remove(stall.figure.asset.scene);
      stall.figure.asset.release();
    }
    stall.figure = null;
  }

  function removeStall(stall: Stall): void {
    dropFigure(stall);
    stall.sign.remove();
  }

  function loadFigure(stall: Stall): void {
    const turn = ++stall.turn;
    stall.figure = "coming";
    players.actor(lookOf(stall.shop)).then(
      (actor) => {
        if (disposed || turn !== stall.turn) actor.release();
        else {
          actor.scene.rotation.y = hook.heading(stall.shop.facing);
          actor.scene.position.copy(stall.feet);
          hook.add(actor.scene);
          stall.figure = {
            asset: actor,
            mixer: new AnimationMixer(actor.scene),
            playing: null,
            idle: fightAnims(stall.shop.equip, +(stall.shop.weaponSet === 1)).idle,
          };
        }
      },
      (error: unknown) => {
        if (turn === stall.turn) stall.figure = "failed";
        console.warn("market: no figure", error);
      },
    );
  }

  const matrix = new Matrix4();
  const turnQ = new Quaternion();
  const tilt = new Quaternion();
  const ONE = new Vector3(1, 1, 1);
  const v1 = new Vector3();
  const v2 = new Vector3();
  const v3 = new Vector3();

  function slope(x: number, y: number): Quaternion {
    const span = (dx: number, dy: number, out: Vector3): Vector3 =>
      hook
        .toScene({ x: x + dx, y: y + dy, z: hook.groundHeight(x + dx, y + dy) }, out)
        .sub(hook.toScene({ x: x - dx, y: y - dy, z: hook.groundHeight(x - dx, y - dy) }, v1));
    span(20, 0, v2);
    span(0, 20, v3);
    v2.cross(v3).normalize();
    if (v2.y < 0) v2.negate();
    return v2.y > 0.8 ? tilt.setFromUnitVectors(UP, v2) : tilt.identity();
  }

  function lift({ shop, z, feet }: Stall, rotation: Quaternion): Vector3 {
    const unit = hook.unitsPerSceneUnit;
    let rise = 0;
    hook.toScene({ x: shop.x + unit, y: shop.y + unit, z }, v3).sub(feet);
    const [sx, sz] = [Math.sign(v3.x) || 1, Math.sign(v3.z) || 1];
    for (const across of [-0.98, -0.5, 0, 0.5, 0.98]) {
      for (const deep of [0.3, 0.7, 1.1, 1.5]) {
        v2.set(across, 0, deep).applyQuaternion(rotation);
        rise = Math.max(rise, (hook.groundHeight(shop.x + v2.x * unit * sx, shop.y + v2.z * unit * sz) - z) / unit - v2.y);
      }
    }
    return v1.copy(feet).setY(feet.y + Math.min(rise, 0.3) + 0.045);
  }

  function place(): void {
    const unit = hook.unitsPerSceneUnit;
    const eye = hook.camera.position;
    if (stalls.size > 0) loadMeshes(performance.now());
    for (const stall of stalls.values()) {
      const z = hook.groundHeight(stall.shop.x, stall.shop.y);
      if (z !== stall.z) {
        stall.z = z;
        hook.toScene({ x: stall.shop.x, y: stall.shop.y, z }, stall.feet);
        if (stall.figure && typeof stall.figure == "object") stall.figure.asset.scene.position.copy(stall.feet);
      }
      stall.near = stall.feet.distanceTo(eye) * unit;
    }
    const counts = meshes.map(() => 0);
    const shapes = meshes.length / 2;
    const stallRank = (s: Stall): number => s.near * (s.whole ? KEEP_BIAS : 1);
    if (shapes > 0) {
      [...stalls.values()]
        .filter((s) => s.near < RANGE[quality] * 1.5)
        .sort((a, b) => stallRank(a) - stallRank(b))
        .slice(0, STALLS[quality])
        .forEach((stall, i) => {
          stall.whole = i < WHOLE[quality];
          const shape = ((Math.imul(stall.shop.id, 0x9e3779b1) >>> 16) % shapes) + (stall.whole ? 0 : shapes);
          const count = counts[shape]!;
          turnQ.setFromAxisAngle(UP, hook.heading(stall.shop.facing)).premultiply(slope(stall.shop.x, stall.shop.y));
          meshes[shape]!.setMatrixAt(count, matrix.compose(lift(stall, turnQ), turnQ, ONE));
          counts[shape] = count + 1;
        });
    }
    meshes.forEach((mesh, i) => {
      mesh.count = counts[i]!;
      mesh.visible = mesh.count > 0;
      mesh.instanceMatrix.needsUpdate = true;
    });
    const figureRank = (s: Stall): number => s.near * (s.figure ? KEEP_BIAS : 1);
    const detailed = new Set(
      [...stalls.values()]
        .filter((s) => s.near < RANGE[quality])
        .sort((a, b) => figureRank(a) - figureRank(b))
        .slice(0, Math.max(0, figures.detail)),
    );
    for (const stall of stalls.values()) {
      if (detailed.has(stall)) {
        if (!stall.figure) loadFigure(stall);
      } else if (stall.figure) dropFigure(stall);
    }
    const target = stalls.get(guided);
    way.visible = !!target;
    if (target) way.position.copy(target.feet);
  }

  function dropGround(): void {
    if (!ground) return;
    hook.remove(ground);
    ground.geometry.dispose();
    ground.material.dispose();
    ground = null;
    groundKey = "";
  }

  function drawGround(seconds: number): void {
    if (placing) {
      const { good } = placing;
      const radius = GROUND_RADIUS[quality];
      const cx = Math.floor(placing.x);
      const cy = Math.floor(placing.y);
      const key = `${cx},${cy},${placing.changes},${hook.groundHeight(placing.x * 25, placing.y * 25)}`;
      if (key !== groundKey) {
        const positions: number[] = [];
        const colours: number[] = [];
        const index: number[] = [];
        for (let dy = -radius; dy <= radius; dy++) {
          for (let dx = -radius; dx <= radius; dx++) {
            const d = Math.hypot(dx, dy) / (radius + 0.5);
            if (d > 1) continue;
            const tx = cx + dx;
            const ty = cy + dy;
            const centre = dx === 0 && dy === 0;
            const colour = good(tx + 0.5, ty + 0.5) ? GOOD_COLOUR : BAD_COLOUR;
            const alpha = centre ? 0.85 : 0.5 * (1 - d * d * 0.7);
            const first = positions.length / 3;
            for (const [u, w] of [
              [TILE_INSET, TILE_INSET],
              [0.97, TILE_INSET],
              [0.97, 0.97],
              [TILE_INSET, 0.97],
            ] as const) {
              const x = (tx + u) * 25;
              const y = (ty + w) * 25;
              hook.toScene({ x, y, z: hook.groundHeight(x, y) + 2 }, v1).toArray(positions, positions.length);
              colours.push(...colour, alpha);
            }
            index.push(first, first + 1, first + 2, first, first + 2, first + 3);
          }
        }
        const geometry = new BufferGeometry();
        geometry.setAttribute("position", new BufferAttribute(new Float32Array(positions), 3));
        geometry.setAttribute("color", new BufferAttribute(new Float32Array(colours), 4));
        geometry.setIndex(index);
        if (ground) {
          ground.geometry.dispose();
          ground.geometry = geometry;
        } else {
          ground = new Mesh(
            geometry,
            new MeshBasicMaterial({
              vertexColors: true,
              transparent: true,
              opacity: 0,
              depthWrite: false,
              side: DoubleSide,
              polygonOffset: true,
              polygonOffsetFactor: -3,
              polygonOffsetUnits: -4,
              fog: false,
            }),
          );
          ground.name = "market ground";
          ground.frustumCulled = false;
          hook.add(ground);
        }
        groundKey = key;
      }
    }
    if (!ground) return;
    const material = ground.material;
    const step = reduceMotion.matches ? 1 : seconds / GROUND_FADE_S;
    material.opacity = placing ? Math.min(1, material.opacity + step) : material.opacity - step;
    if (!placing && material.opacity <= 0) dropGround();
  }

  function drawSigns(): void {
    const { camera } = hook;
    const width = signs.clientWidth;
    const height = signs.clientHeight;
    const taken: { x: number; y: number; w: number }[] = [];
    const order = [...stalls.values()].sort(
      (a, b) => +(b.shop.id === guided) - +(a.shop.id === guided) || a.near - b.near,
    );
    for (const stall of order) {
      let shown = width > 0 && taken.length < SIGNS[quality] && (stall.near < SIGN_RANGE || stall.shop.id === guided);
      if (shown) {
        v1.copy(stall.feet);
        v1.y += 2.25;
        v1.project(camera);
        const x = ((v1.x + 1) / 2) * width;
        const y = ((1 - v1.y) / 2) * height;
        const w = Math.min(210, stall.shop.name.length * 8 + 22);
        shown =
          v1.z < 1 &&
          Math.abs(v1.x) < 1.05 &&
          Math.abs(v1.y) < 1.05 &&
          !taken.some((t) => Math.abs(t.x - x) < (t.w + w) / 2 && Math.abs(t.y - y) < 26);
        if (shown) {
          taken.push({ x, y, w });
          stall.sign.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) translate(-50%, -100%)`;
        }
      }
      if (stall.sign.hidden === shown) stall.sign.hidden = !shown;
    }
  }

  const offFrame = hook.onFrame((seconds, now) => {
    drawGround(seconds);
    if (stalls.size === 0) return;
    if (now - placedAt >= PLACE_EVERY_MS) {
      placedAt = now;
      place();
    }
    if (way.visible) way.material.opacity = 0.3 + 0.12 * Math.sin(now / 300);
    for (const { figure } of stalls.values()) {
      if (!figure || typeof figure != "object") continue;
      const clip = figure.asset.clips.get(figure.idle);
      if (clip && figure.playing?.getClip() !== clip) {
        figure.mixer.stopAllAction();
        figure.playing = figure.mixer.clipAction(clip).play();
        figure.playing.time = Math.random() * clip.duration;
      }
      figure.mixer.update(seconds);
    }
    drawSigns();
  });

  return figures;
}
