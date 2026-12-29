export const MAPFX_FLAGS = {
  unlit: 1 << 19,
  laid: 1 << 20,
  near: 1 << 21,
  add: 1,
  whole: 2,
  wrapU: 4,
  wrapV: 8,
  particle: 16,
  face: 32,
  upright: 64,
  night: 128,
  day: 256,
  wrapU2: 512,
  wrapV2: 1024,
};

const ARRAY_TYPES = {
  f2: Uint16Array,
  f4: Float32Array,
  u1: Uint8Array,
  i1: Int8Array,
  u2: Uint16Array,
  i2: Int16Array,
  u4: Uint32Array,
};
type ArrayKind = keyof typeof ARRAY_TYPES;
export type MapFxArray = InstanceType<(typeof ARRAY_TYPES)[ArrayKind]>;

interface MapFxHeader {
  format: number;
  texels: number;
  columns: number;
  map: unknown;
  rows: number;
  arrays: Record<string, [offset: number, length: number, kind: ArrayKind]>;
  layers: Record<string, Record<string, unknown>>;
}

export type MapFxLayer = Record<string, unknown> & {
  inst: MapFxArray;
  pos: MapFxArray;
  uv: MapFxArray;
  col: MapFxArray;
  of: MapFxArray;
  index: MapFxArray;
  group: MapFxArray;
  nrm: MapFxArray | undefined;
  morph: MapFxArray | undefined;
};

export interface MapFx {
  map: unknown;
  rows: MapFxArray;
  rowCount: number;
  glow: MapFxLayer | undefined;
  solid: MapFxLayer | undefined;
  light: MapFxLayer | undefined;
}

export async function gunzipIfNeeded(buffer: ArrayBuffer): Promise<ArrayBuffer> {
  const head = new Uint8Array(buffer, 0, Math.min(2, buffer.byteLength));
  if (head[0] !== 31 || head[1] !== 139) return buffer;
  return new Response(new Blob([buffer]).stream().pipeThrough(new DecompressionStream("gzip"))).arrayBuffer();
}

export function parseMapFx(buffer: ArrayBuffer): MapFx {
  const size = new DataView(buffer).getUint32(0, true);
  const header = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, 4, size))) as MapFxHeader;
  if (header.format !== 1 || header.texels !== 10 || header.columns !== 64) {
    throw Error(`mapfx: format ${header.format}/${header.texels}/${header.columns} is not known`);
  }
  const optional = (name: string): MapFxArray | undefined => {
    const entry = header.arrays[name];
    return entry && new ARRAY_TYPES[entry[2]](buffer, 4 + size + entry[0], entry[1]);
  };
  const required = (name: string): MapFxArray => {
    const array = optional(name);
    if (!array) throw Error(`mapfx: ${name} is missing`);
    return array;
  };
  const layer = (name: string): MapFxLayer | undefined => {
    const info = header.layers[name];
    return (
      info && {
        ...info,
        inst: required(`${name}.inst`),
        pos: required(`${name}.pos`),
        uv: required(`${name}.uv`),
        col: required(`${name}.col`),
        of: required(`${name}.of`),
        index: required(`${name}.index`),
        group: required(`${name}.group`),
        nrm: optional(`${name}.nrm`),
        morph: optional(`${name}.morph`),
      }
    );
  };
  return {
    map: header.map,
    rows: required("rows"),
    rowCount: header.rows,
    glow: layer("glow"),
    solid: layer("solid"),
    light: layer("light"),
  };
}
