import type { Camera, Object3D, Vector3 } from 'three';
import type { Sound } from '../audio/sound.js';

export type Quality = 'phone' | 'tablet' | 'desktop';
export type AnchorPoint = 'hand' | 'head' | 'feet' | 'center';

export interface FxView {
  right: Float32Array;
  up: Float32Array;
  back: Float32Array;
  pos: Float32Array;
}

export interface FxScene {
  quality: Quality;
  camera: Camera;
  add(object: Object3D): void;
  remove(object: Object3D): void;
  entityBone(id: number, name: string): Object3D | null | undefined;
  entityPoint(id: number, point: AnchorPoint, out: Vector3): boolean;
  flash?: ((id: number, amount: number) => void) | undefined;
  [key: string]: unknown;
}

export interface FxEntity {
  id: number;
  kind: 'player' | 'monster' | 'npc' | string;
  templateId: number;
  form?: number | undefined;
  sex?: number | undefined;
  isSelf?: boolean | undefined;
  dead: boolean;
  facing: number;
  anim: string;
  animSeq: number;
  animStartMs: number;
  animRate?: number | undefined;
  animMute?: boolean | undefined;
  x: number;
  y: number;
  [key: string]: unknown;
}

export interface FxWorld {
  timeMs: number;
  entity(id: number): FxEntity | undefined;
  entities(): Iterable<FxEntity>;
  [key: string]: unknown;
}

export type FxSound = Sound;

export type FxEvent =
  | { t: 'damage'; casterId: number; targetId: number; kind: string; [key: string]: unknown }
  | {
      t: 'effect';
      op: 'added' | 'removed' | 'cleared' | string;
      id: number;
      effect: { id: number; remainingMs: number | null };
    }
  | { t: 'despawn'; id: number }
  | { t: 'levelUp' }
  | { t: 'itemUsed'; id: number }
  | { t: 'othersLevelUp'; id: number }
  | { t: 'selfRevived' }
  | { t: 'mapChange'; mapId: number };

export interface FxInfo {
  effects: number;
  particles: number;
  vertices: number;
  drawCalls: number;
}
