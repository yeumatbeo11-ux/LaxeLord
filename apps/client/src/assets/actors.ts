import { CapsuleGeometry, Group, Matrix4, Mesh, MeshLambertMaterial, SkinnedMesh, Sphere, Vector3, type AnimationClip, type Object3D } from "three";
import { clone as cloneSkinned } from "three/examples/jsm/utils/SkeletonUtils.js";
import { AssetManifest, type ActorEntry, type ActorKey } from "./manifest.js";
import type { LoadedModel } from "./model-sources.js";
import type { Shared } from "./shared-cache.js";

export interface ActorAsset {
  scene: Group;
  clips: Map<number, AnimationClip>;
  heightUnits: number;
  hitTimeMs: Map<number, number>;
  release(): void;
}

export interface ActorSources {
  acquire(file: string): Shared<LoadedModel>;
  warn(what: string, error: unknown): void;
}

class Placeholder {
  shared: { geometry: CapsuleGeometry; material: MeshLambertMaterial; users: number } | null = null;

  acquire(): { object: Mesh; release(): void } {
    const height = 1.8;
    const radius = height / 5;
    this.shared ??= {
      geometry: new CapsuleGeometry(radius, height - 2 * radius, 4, 12).translate(0, height / 2, 0),
      material: new MeshLambertMaterial({ color: 9080728 }),
      users: 0,
    };
    const shared = this.shared;
    const mesh = new Mesh(shared.geometry, shared.material);
    shared.users++;
    mesh.name = "placeholder";
    return {
      object: mesh,
      release: () => {
        if (--shared.users > 0) return;
        shared.geometry.dispose();
        shared.material.dispose();
        this.shared = null;
      },
    };
  }
}

export class ActorLibrary {
  manifest: AssetManifest;
  sources: ActorSources;
  placeholder = new Placeholder();
  clips = new WeakMap<LoadedModel, Map<number, AnimationClip>>();
  users = new Map<string, number>();

  constructor(manifest: AssetManifest, sources: ActorSources) {
    this.manifest = manifest;
    this.sources = sources;
  }

  get loaded(): number {
    return this.users.size;
  }

  async get(key: ActorKey): Promise<ActorAsset> {
    const id = AssetManifest.id(key);
    const entry = this.manifest.actor(key);
    if (!entry) {
      this.sources.warn(`actor ${id}`, Error("not in the manifest"));
      return this.standIn();
    }
    const handle = this.sources.acquire(entry.file);
    try {
      const model = await handle.value;
      return this.instance(id, entry, model, handle);
    } catch (error) {
      handle.release();
      this.sources.warn(`actor ${id}`, error);
      return this.standIn();
    }
  }

  instance(id: string, entry: ActorEntry, model: LoadedModel, handle: Shared<LoadedModel>): ActorAsset {
    const scene = new Group();
    const copy = cloneSkinned(model.scene);
    scene.name = id;
    scene.add(copy);
    fitBounds(scene, entry.heightCells);
    this.users.set(id, (this.users.get(id) ?? 0) + 1);
    let held = true;
    return {
      scene,
      clips: this.clipsOf(entry, model),
      heightUnits: entry.heightCells * 25,
      hitTimeMs: new Map(entry.clips.flatMap((clip): [number, number][] => (clip.hitTimeMs === undefined ? [] : [[clip.sequence, clip.hitTimeMs]]))),
      release: () => {
        if (!held) return;
        held = false;
        scene.removeFromParent();
        freeSkeletons(scene);
        const left = this.users.get(id)! - 1;
        if (left > 0) this.users.set(id, left);
        else this.users.delete(id);
        handle.release();
      },
    };
  }

  standIn(): ActorAsset {
    const scene = new Group();
    const { object, release } = this.placeholder.acquire();
    scene.name = "placeholder";
    scene.add(object);
    let held = true;
    return {
      scene,
      clips: new Map(),
      hitTimeMs: new Map(),
      heightUnits: 45,
      release: () => {
        if (held) {
          held = false;
          scene.removeFromParent();
          release();
        }
      },
    };
  }

  clipsOf(entry: ActorEntry, model: LoadedModel): Map<number, AnimationClip> {
    let clips = this.clips.get(model);
    if (!clips) {
      const byName = new Map(model.animations.map((clip) => [clip.name, clip]));
      clips = new Map();
      for (const clip of entry.clips) {
        const found = byName.get(String(clip.sequence));
        if (found) {
          found.userData = { name: clip.name, loop: clip.loop };
          clips.set(clip.sequence, found);
        } else this.sources.warn(`actor ${AssetManifest.id(entry.key)}`, Error(`${entry.file} has no clip ${clip.sequence}`));
      }
      this.clips.set(model, clips);
    }
    return clips;
  }
}

function fitBounds(scene: Object3D, heightCells: number): void {
  scene.updateMatrixWorld(true);
  const inverse = new Matrix4();
  scene.traverse((child) => {
    if (child instanceof SkinnedMesh) {
      child.boundingSphere = new Sphere(new Vector3(0, heightCells / 2, 0), heightCells * 1.5).applyMatrix4(inverse.copy(child.matrixWorld).invert());
    } else if (child instanceof Mesh) child.frustumCulled = false;
  });
}

function freeSkeletons(scene: Object3D): void {
  scene.traverse((child) => {
    if (child instanceof SkinnedMesh) child.skeleton.dispose();
  });
}
