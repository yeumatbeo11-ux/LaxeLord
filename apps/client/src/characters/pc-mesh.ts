import { BufferAttribute, BufferGeometry, Color, Matrix4, Mesh, SkinnedMesh, Vector3, type AnimationClip, type Material } from "three";
import { GLTFLoader, type GLTF } from "three/examples/jsm/loaders/GLTFLoader.js";
import type { Picture } from "../assets/textures.js";
import { atlasUv } from "./pc-atlas.js";
import type { Rig } from "./pc-rig.js";

const WAITS = [400, 1600];

export function pcFetcher(base: string, fetchFn: typeof fetch): (file: string) => Promise<ArrayBuffer> {
  return async (file) => {
    for (let attempt = 0; ; attempt++) {
      let final = false;
      try {
        const response = await fetchFn(base + file);
        if (response.ok && !response.headers.get("content-type")?.includes("text/html")) return await response.arrayBuffer();
        final = response.status < 500;
        throw Error(`${file}: HTTP ${response.status}`);
      } catch (error) {
        const wait = WAITS[attempt];
        if (final || wait === undefined) throw error;
        await new Promise((resolve) => setTimeout(resolve, wait));
      }
    }
  };
}

let loader: Promise<GLTFLoader> | undefined;

export async function parseGlb(bytes: ArrayBuffer): Promise<GLTF> {
  return (await (loader ??= import("three/examples/jsm/libs/meshopt_decoder.module.js").then(async ({ MeshoptDecoder }) => {
    await MeshoptDecoder.ready;
    return new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  }))).parseAsync(bytes, "");
}

export const decodeBitmap = async (bytes: ArrayBuffer): Promise<Picture> => {
  const image = await createImageBitmap(new Blob([bytes], { type: "image/webp" }));
  return { image, width: image.width, height: image.height, close: () => image.close() };
};

export function clipsByName(gltf: GLTF): Map<string, AnimationClip> {
  return new Map(gltf.animations.map((clip) => [clip.name, clip]));
}

export interface PartPiece {
  eye: boolean;
  positions: Float32Array;
  normals: Float32Array;
  uvs: Float32Array;
  joints: Uint8Array | null;
  weights: Float32Array | null;
  index: Uint32Array;
}

export interface Part {
  pieces: PartPiece[];
  tint: number;
}

export function readPart(gltf: GLTF, rig: Rig): Part {
  const pieces: PartPiece[] = [];
  const point = new Vector3();
  const toRig = new Matrix4();
  const color = new Color();
  let tint = 1;
  gltf.scene.updateMatrixWorld(true);
  gltf.scene.traverse((object) => {
    if (!(object instanceof Mesh)) return;
    const geometry = object.geometry as BufferGeometry;
    const position = geometry.getAttribute("position");
    const normal = geometry.getAttribute("normal");
    const uv = geometry.getAttribute("uv");
    const count = position.count;
    let joints: Uint8Array | null = null;
    let weights: Float32Array | null = null;
    if (object instanceof SkinnedMesh) {
      const numbers = object.skeleton.bones.map((bone) => rig.number(bone.name));
      toRig.copy(rig.rest(numbers[0]!)).multiply(object.skeleton.boneInverses[0]!);
      const skinIndex = geometry.getAttribute("skinIndex");
      const skinWeight = geometry.getAttribute("skinWeight");
      joints = new Uint8Array(count * 4);
      weights = new Float32Array(count * 4);
      for (let i = 0; i < count; i++) {
        for (let k = 0; k < 4; k++) {
          joints[4 * i + k] = numbers[skinIndex.getComponent(i, k)]!;
          weights[4 * i + k] = skinWeight.getComponent(i, k);
        }
      }
    } else toRig.copy(object.matrixWorld);
    const positions = new Float32Array(count * 3);
    const normals = new Float32Array(count * 3);
    const uvs = new Float32Array(count * 2);
    for (let i = 0; i < count; i++) {
      point.fromBufferAttribute(position, i).applyMatrix4(toRig).toArray(positions, 3 * i);
      point.fromBufferAttribute(normal, i).transformDirection(toRig).toArray(normals, 3 * i);
      uvs[2 * i] = uv.getX(i);
      uvs[2 * i + 1] = uv.getY(i);
    }
    const material = object.material as Material & { color?: Color };
    if (material.color && material.color.r < 1) tint = color.copy(material.color).r;
    pieces.push({
      eye: (material.userData as { slot?: string }).slot === "eye",
      positions,
      normals,
      uvs,
      joints,
      weights,
      index: Uint32Array.from(geometry.index!.array as ArrayLike<number>),
    });
    geometry.dispose();
    material.dispose();
  });
  return { pieces, tint };
}

export interface MergeInput {
  tile: string;
  pieces: PartPiece[];
  bone: number;
  turned: boolean;
  eyeTurned: boolean;
}

export function mergeParts(parts: MergeInput[]): BufferGeometry {
  let total = 0;
  for (const part of parts) for (const piece of part.pieces) total += piece.index.length;
  const positions = new Float32Array(total * 3);
  const normals = new Int8Array(total * 3);
  const uvs = new Uint16Array(total * 2);
  const joints = new Uint8Array(total * 4);
  const weights = new Uint8Array(total * 4);
  const index = new Uint32Array(total);
  let vertices = 0;
  let indices = 0;
  const uv = [0, 0];
  const cell = (a: number, b: number, c: number) => Math.floor((Math.min(a, b, c) + Math.max(a, b, c)) / 2);
  for (const part of parts) {
    for (const piece of part.pieces) {
      const seen = new Map<number, number>();
      const tile = piece.eye ? "eye" : part.tile;
      const turned = piece.eye ? part.eyeTurned : part.turned;
      for (let t = 0; t < piece.index.length; t += 3) {
        const a = piece.index[t]!;
        const b = piece.index[t + 1]!;
        const c = piece.index[t + 2]!;
        const cu = cell(piece.uvs[2 * a]!, piece.uvs[2 * b]!, piece.uvs[2 * c]!);
        const cv = cell(piece.uvs[2 * a + 1]!, piece.uvs[2 * b + 1]!, piece.uvs[2 * c + 1]!);
        for (const v of [a, b, c]) {
          const key = (v * 64 + cu + 32) * 64 + cv + 32;
          let out = seen.get(key);
          if (out === undefined) {
            out = vertices++;
            seen.set(key, out);
            for (let k = 0; k < 3; k++) {
              positions[3 * out + k] = piece.positions[3 * v + k]!;
              normals[3 * out + k] = Math.round(piece.normals[3 * v + k]! * 127);
            }
            atlasUv(tile, turned, piece.uvs[2 * v]! - cu, piece.uvs[2 * v + 1]! - cv, uv);
            uvs[2 * out] = Math.round(uv[0]! * 65535);
            uvs[2 * out + 1] = Math.round(uv[1]! * 65535);
            if (piece.joints && piece.weights) {
              let left = 255;
              let heaviest = 0;
              for (let k = 0; k < 4; k++) {
                const weight = Math.round(piece.weights[4 * v + k]! * 255);
                joints[4 * out + k] = piece.joints[4 * v + k]!;
                weights[4 * out + k] = weight;
                left -= weight;
                if (weight > weights[4 * out + heaviest]!) heaviest = k;
              }
              weights[4 * out + heaviest] = weights[4 * out + heaviest]! + left;
            } else {
              joints[4 * out] = part.bone;
              weights[4 * out] = 255;
            }
          }
          index[indices++] = out;
        }
      }
    }
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new BufferAttribute(positions.slice(0, 3 * vertices), 3));
  geometry.setAttribute("normal", new BufferAttribute(normals.slice(0, 3 * vertices), 3, true));
  geometry.setAttribute("uv", new BufferAttribute(uvs.slice(0, 2 * vertices), 2, true));
  geometry.setAttribute("skinIndex", new BufferAttribute(joints.slice(0, 4 * vertices), 4));
  geometry.setAttribute("skinWeight", new BufferAttribute(weights.slice(0, 4 * vertices), 4, true));
  geometry.setIndex(new BufferAttribute(vertices < 65536 ? new Uint16Array(index) : index, 1));
  return geometry;
}

export function geometryBytes(geometry: BufferGeometry): number {
  let total = (geometry.index?.array as ArrayBufferView | undefined)?.byteLength ?? 0;
  for (const attribute of Object.values(geometry.attributes)) total += (attribute.array as ArrayBufferView).byteLength;
  return total;
}
