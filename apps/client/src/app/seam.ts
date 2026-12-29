import type { Color, Material, Object3D, ShaderMaterial } from "three";

export const seaSeam: { value: number } = { value: 1 };

export type SeamLitKind = "ground" | "prop" | "actor" | "cloth";

export interface SeamSky {
  mul: { value: Color };
  show: { value: number };
}

export interface SeamPatch {
  lit<M extends Material>(material: M, kind: SeamLitKind, baked?: boolean): M;
  water<M extends Material>(material: M): M;
  sky<M extends Material>(material: M, tint: SeamSky, hills?: boolean): M;
  glow(material: ShaderMaterial): void;
  dress(object: Object3D): void;
  player(shader: unknown): void;
}

export const dressSeam: { patch: SeamPatch | null } = { patch: null };
