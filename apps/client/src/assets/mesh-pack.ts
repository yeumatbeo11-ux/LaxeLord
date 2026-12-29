import { BufferAttribute, BufferGeometry } from "three";

export async function gunzip(bytes: BlobPart): Promise<ArrayBuffer> {
  return new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"))).arrayBuffer();
}

interface PackHeader {
  scale: number;
  arrays: { pos: [number, number]; nrm: [number, number]; uv: [number, number]; index: [number, number] };
  models: Record<string, [number, number, number, number]>;
}

type ArrayKind<T> = new (buffer: ArrayBuffer, byteOffset: number, length: number) => T;

export function readMeshPack(buffer: ArrayBuffer): Map<string, BufferGeometry> {
  const body = 4 + new DataView(buffer).getUint32(0, true);
  const { scale, arrays, models } = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, 4, body - 4))) as PackHeader;
  const view = <T>(Kind: ArrayKind<T>, size: number, [offset, length]: [number, number]): T => new Kind(buffer, body + offset, length / size);
  const positions = view(Int16Array, 2, arrays.pos);
  const normals = view(Int8Array, 1, arrays.nrm);
  const uvs = view(Uint16Array, 2, arrays.uv);
  const indices = view(Uint16Array, 2, arrays.index);
  return new Map(
    Object.entries(models).map(([name, [first, count, indexFirst, indexCount]]) => {
      const geometry = new BufferGeometry();
      geometry.setAttribute("position", new BufferAttribute(Float32Array.from(positions.subarray(first * 3, (first + count) * 3), (v) => v * scale), 3));
      geometry.setAttribute("normal", new BufferAttribute(normals.slice(first * 3, (first + count) * 3), 3, true));
      geometry.setAttribute("uv", new BufferAttribute(uvs.slice(first * 2, (first + count) * 2), 2, true));
      geometry.setIndex(new BufferAttribute(indices.slice(indexFirst, indexFirst + indexCount), 1));
      geometry.computeBoundingBox();
      return [name, geometry] as const;
    }),
  );
}
