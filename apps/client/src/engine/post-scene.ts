import { Box3, Group } from "three";
import type { Object3D } from "three";
import { isModelPath } from "@laxelore/protocol/json-codec.js";
import type { SceneHook } from "./types.js";

const TILE = 25;

export interface PostPlace {
  model: string;
  at: [number, number];
  turn: number;
  size: number;
  sink?: number;
}

export interface AssetHandle<T> {
  value: Promise<T>;
  release(): void;
}

interface Placed {
  group: Group;
  handle: AssetHandle<{ scene: Object3D }>;
  place: PostPlace;
}

export function createPostScene({
  hook,
  model,
}: {
  hook: SceneHook;
  model: (name: string) => AssetHandle<{ scene: Object3D }>;
}): { show(places: PostPlace[]): void; objectAt(x: number, y: number): Group | null } {
  const placed = new Map<string, Placed>();
  const drop = (key: string): void => {
    const was = placed.get(key);
    if (was) {
      hook.remove(was.group);
      was.handle.release();
      placed.delete(key);
    }
  };
  return {
    show(places) {
      const wanted = new Map(places.filter((p) => isModelPath(p.model)).map((p) => [JSON.stringify(p), p] as const));
      for (const key of [...placed.keys()]) if (!wanted.has(key)) drop(key);
      for (const [key, place] of wanted) {
        if (placed.has(key)) continue;
        const group = new Group();
        const handle = model(place.model);
        const x = place.at[0] * TILE;
        const y = place.at[1] * TILE;
        group.name = `post-place`;
        hook.toScene({ x, y, z: hook.groundHeight(x, y) }, group.position);
        group.rotation.y = (place.turn * Math.PI) / 180;
        group.scale.setScalar(place.size);
        placed.set(key, { group, handle, place });
        handle.value
          .then(({ scene }) => {
            if (placed.get(key)?.group !== group) return;
            const copy = scene.clone(true);
            const far: Object3D[] = [];
            copy.traverse((child) => {
              if (child.name.endsWith(`~far`)) far.push(child);
            });
            for (const child of far) child.removeFromParent();
            copy.position.y -= new Box3().setFromObject(copy).min.y + (place.sink ?? 0);
            group.add(copy);
            hook.add(group);
          })
          .catch((error) => {
            console.warn(`post: no ${place.model}`, error);
            if (placed.get(key)?.group === group) drop(key);
          });
      }
    },
    objectAt(x, y) {
      for (const { group, place } of placed.values()) if (Math.hypot(place.at[0] * TILE - x, place.at[1] * TILE - y) < 1) return group;
      return null;
    },
  };
}
