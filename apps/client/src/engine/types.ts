export interface Vec2 {
  x: number;
  y: number;
}

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export interface Rgb {
  r: number;
  g: number;
  b: number;
}

export type HeightFn = (x: number, y: number) => number;

export interface Ground extends HeightFn {
  walkable?: (x: number, y: number) => boolean;
}

export interface Terrain {
  heightAt(x: number, y: number): number;
  evenAt?(x: number, y: number): number;
}

export interface MapScene {
  root: import("three").Object3D;
  fovDeg?: number;
  far?: number;
  behind?: number;
  fog?: { color: number; near: number; far: number } | null;
  update(at: Vec3, ground?: Ground, from?: Vec3): void;
  [key: string]: unknown;
}

export interface RenderTier {
  far: number;
  [key: string]: unknown;
}

export interface SceneHook {
  scene: import("three").Scene;
  camera: import("three").PerspectiveCamera;
  add(object: import("three").Object3D): void;
  remove(object: import("three").Object3D): void;
  toScene<T extends import("three").Vector3>(p: { x: number; y: number; z: number }, out: T): T;
  heading(facing: number): number;
  groundHeight(x: number, y: number): number;
  [key: string]: unknown;
}

export interface Solids {
  clear(from: Vec3, to: Vec3): number;
}
