import {
  BufferAttribute,
  BufferGeometry,
  LinearFilter,
  LinearMipmapLinearFilter,
  SkinnedMesh,
  SRGBColorSpace,
  Texture,
  type Material,
  type Object3D,
} from "three";
import { SharedCache, type Shared } from "../assets/shared-cache.js";
import { decodePicture } from "../assets/textures.js";
import type { Mount } from "../data/mounts.js";
import { TACK_SHAPES, type TackShape } from "./tack-shapes.js";

export type Tack = Mount["tack"] & { bare?: boolean };

const BARE_DROP = 0.05;

export const wildMount = (mount: Mount): Mount =>
  mount.tack ? ({ ...mount, tack: { ...mount.tack, bare: true }, seat: [mount.seat[0] - BARE_DROP / mount.scale, mount.seat[1]] } as Mount) : mount;

export const SHAPES = TACK_SHAPES;

const PICTURES: Record<string, string> = {
  tack: "/ui/tack.webp",
  wolf: "/ui/wolf.webp",
  hellwolf: "/ui/hellwolf.webp",
};

const pictures = new SharedCache<string, Texture<ImageBitmap>>(
  async (name) => {
    const response = await fetch(PICTURES[name]!);
    if (!response.ok) throw Error(`${name}: ${response.status}`);
    const texture = new Texture((await decodePicture(await response.arrayBuffer())).image);
    Object.assign(texture, { name, flipY: false, colorSpace: SRGBColorSpace, magFilter: LinearFilter, minFilter: LinearMipmapLinearFilter, anisotropy: 4, needsUpdate: true });
    return texture;
  },
  (texture) => {
    texture.dispose();
    texture.image.close();
  },
  6e4,
);

function fromBase64(text: string): ArrayBuffer {
  const binary = atob(text);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes.buffer;
}

const saddles = new Map<string, BufferGeometry>();

function saddleGeometry(mesh: SkinnedMesh, { shape, cloth }: Tack): BufferGeometry | null {
  const data = SHAPES[shape]!;
  const bones = data.bones.map((name) => mesh.skeleton.bones.findIndex((bone) => bone.name === name));
  if (bones.includes(-1)) return null;
  const key = `${shape} ${cloth} ${bones.join(" ")}`;
  const known = saddles.get(key);
  if (known) return known;
  const geometry = new BufferGeometry();
  const positions = Float32Array.from(new Int16Array(fromBase64(data.at)), (v) => (v / 32767) * data.size);
  const uvs = Float32Array.from(new Uint16Array(fromBase64(data.uv)), (v) => v / 65535);
  for (const [first, last, step] of data.own) for (let v = first; v < last; v++) uvs[v * 2 + 1] = uvs[v * 2 + 1]! + cloth * step;
  geometry.setAttribute("position", new BufferAttribute(positions, 3));
  geometry.setAttribute("uv", new BufferAttribute(uvs, 2));
  geometry.setAttribute("skinIndex", new BufferAttribute(new Uint8Array(fromBase64(data.bone)).map((bone) => bones[bone]!), 4));
  geometry.setAttribute("skinWeight", new BufferAttribute(new Uint8Array(fromBase64(data.part)), 4, true));
  geometry.setIndex(new BufferAttribute(new Uint16Array(fromBase64(data.index)), 1));
  geometry.computeVertexNormals();
  saddles.set(key, geometry);
  return geometry;
}

const crested = new WeakMap<BufferGeometry, BufferGeometry>();

function crestGeometry(geometry: BufferGeometry, crest: NonNullable<TackShape["crest"]>): BufferGeometry {
  const position = geometry.getAttribute("position");
  const [check, ...expected] = crest.check;
  if (position.count !== crest.vertices || [position.getX(check), position.getY(check), position.getZ(check)].some((value, i) => Math.abs(value - expected[i]!) > 0.01)) return geometry;
  let copy = crested.get(geometry);
  if (!copy) {
    const positions = new Float32Array(position.count * 3);
    for (let v = 0; v < position.count; v++) {
      positions[v * 3] = position.getX(v);
      positions[v * 3 + 1] = position.getY(v);
      positions[v * 3 + 2] = position.getZ(v);
    }
    for (let i = 0; i < crest.at.length; i += 4) positions.set(crest.at.slice(i + 1, i + 4), crest.at[i]! * 3);
    const made = (copy = new BufferGeometry());
    for (const [name, attribute] of Object.entries(geometry.attributes)) made.setAttribute(name, attribute);
    made.setAttribute("position", new BufferAttribute(positions, 3));
    made.setIndex(geometry.index);
    made.boundingSphere = geometry.boundingSphere?.clone() ?? null;
    made.boundingBox = geometry.boundingBox?.clone() ?? null;
    crested.set(geometry, made);
    const forget = () => {
      geometry.removeEventListener("dispose", forget);
      crested.delete(geometry);
      made.dispose();
    };
    geometry.addEventListener("dispose", forget);
  }
  return copy;
}

export function dressTack(root: Object3D, { tack }: Mount): () => void {
  let biggest: SkinnedMesh | null = null as SkinnedMesh | null;
  root.traverse((child) => {
    if (child instanceof SkinnedMesh && (!biggest || child.geometry.getAttribute("position").count > biggest.geometry.getAttribute("position").count)) biggest = child;
  });
  const body = biggest;
  const look = tack as Tack | undefined;
  if (!look || !body?.parent) return () => {};
  const { geometry } = body;
  const { crest } = SHAPES[look.shape]!;
  const held: Shared<Texture<ImageBitmap>>[] = [];
  let live = true;
  const paint = (name: string, mesh: SkinnedMesh) => {
    const handle = pictures.acquire(name);
    held.push(handle);
    handle.value.then(
      (texture) => {
        if (live) {
          (mesh.material as Material & { map: Texture | null }).map = texture;
          mesh.visible = true;
        }
      },
      (error) => console.warn("no picture", error),
    );
  };
  if (crest) body.geometry = crestGeometry(geometry, crest);
  if (look.skin) paint(look.skin, body);
  const shape = look.bare ? null : saddleGeometry(body, look);
  let saddle: SkinnedMesh | null = null;
  let material: Material | null = null;
  if (shape) {
    material = (body.material as Material).clone();
    saddle = new SkinnedMesh(shape, material);
    saddle.name = "saddle";
    saddle.visible = false;
    saddle.position.copy(body.position);
    saddle.quaternion.copy(body.quaternion);
    saddle.scale.copy(body.scale);
    saddle.bind(body.skeleton, body.bindMatrix);
    body.parent.add(saddle);
    paint("tack", saddle);
  }
  return () => {
    live = false;
    body.geometry = geometry;
    saddle?.removeFromParent();
    material?.dispose();
    for (const handle of held) handle.release();
  };
}
