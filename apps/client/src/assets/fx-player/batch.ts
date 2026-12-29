import {
  AddEquation,
  BufferGeometry,
  CustomBlending,
  DoubleSide,
  DynamicDrawUsage,
  GLSL3,
  InterleavedBuffer,
  InterleavedBufferAttribute,
  LinearFilter,
  Mesh,
  OneFactor,
  OneMinusSrcAlphaFactor,
  ShaderMaterial,
  Uint16BufferAttribute,
  Vector4,
  type BufferAttribute,
  type Texture,
} from "three";

const STRIDE = 14;
const MORE_STRIDE = 6;

const vertexShader = (rects: number) => `
uniform vec4 rects[${rects}];
in vec4 uvs; in vec4 tint; in vec3 meta; in vec4 moreUvs; in vec2 more;
out vec4 vUv; out vec4 vMore; out vec4 vTint; flat out vec4 vA; flat out vec4 vB; flat out vec4 vC; flat out vec4 vD; flat out float vFlags;
void main() {
  vUv = uvs; vMore = moreUvs; vTint = tint; vFlags = meta.z;
  vA = rects[int(meta.x + .5)]; vB = rects[int(meta.y + .5)]; vC = rects[int(more.x + .5)]; vD = rects[int(more.y + .5)];
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
}`;

const fragmentShader = `
precision highp float;
uniform sampler2D sheet;
in vec4 vUv; in vec4 vMore; in vec4 vTint; flat in vec4 vA; flat in vec4 vB; flat in vec4 vC; flat in vec4 vD; flat in float vFlags;
out vec4 color;
vec2 wrap(vec2 uv, int bits) { return vec2((bits & 1) != 0 ? fract(uv.x) : clamp(uv.x, 0., 1.), (bits & 2) != 0 ? fract(uv.y) : clamp(uv.y, 0., 1.)); }
void main() {
  int f = int(vFlags + .5);
  vec4 a = textureLod(sheet, vA.xy + wrap(vUv.xy, f >> 3) * vA.zw, 0.);
  vec3 b = textureLod(sheet, vB.xy + wrap(vUv.zw, f >> 5) * vB.zw, 0.).rgb;
  float alpha = ((f & 2) != 0 ? 1. : a.a) * vTint.a;       // only of the first picture: the others keep what is there (0x6f1486, 0x6efdf8)
  vec3 rgb = a.rgb * vTint.rgb * b;                       // picture x light x dark, x detail x 2, + glow; each step ends at white (exe 0x6f0f90)
  if ((f & 128) != 0) rgb *= textureLod(sheet, vC.xy + wrap(vMore.xy, f >> 9) * vC.zw, 0.).rgb;
  rgb = min(rgb * ((f & 4) != 0 ? 2. : 1.), 1.);
  if ((f & 256) != 0) rgb = min(rgb + textureLod(sheet, vD.xy + wrap(vMore.zw, f >> 11) * vD.zw, 0.).rgb, 1.);
  color = vec4(rgb * alpha, (f & 1) != 0 ? 0. : alpha);   // premultiplied: adding and mixing in one draw call
}`;

export class FxBatch {
  maxVertices: number;
  mesh: Mesh<BufferGeometry, ShaderMaterial>;
  data: Float32Array;
  index: Uint16Array;
  more: Float32Array;
  vertices = 0;
  indices = 0;
  buffer: InterleavedBuffer;
  moreBuffer: InterleavedBuffer;
  moreRange = { start: 0, count: 0 };
  indexAttribute: Uint16BufferAttribute;

  constructor(sheet: Texture, rects: number[][], maxVertices: number) {
    this.maxVertices = maxVertices;
    this.data = new Float32Array(maxVertices * STRIDE);
    this.buffer = new InterleavedBuffer(this.data, STRIDE).setUsage(DynamicDrawUsage);
    this.more = new Float32Array(maxVertices * MORE_STRIDE);
    this.moreBuffer = new InterleavedBuffer(this.more, MORE_STRIDE).setUsage(DynamicDrawUsage);
    this.moreBuffer.updateRanges = [this.moreRange];
    this.moreBuffer.clearUpdateRanges = () => undefined;
    this.indexAttribute = new Uint16BufferAttribute(new Uint16Array(maxVertices * 3), 1);
    this.indexAttribute.setUsage(DynamicDrawUsage);
    this.index = this.indexAttribute.array as Uint16Array;
    const geometry = new BufferGeometry();
    geometry.setAttribute("position", new InterleavedBufferAttribute(this.buffer, 3, 0));
    geometry.setAttribute("uvs", new InterleavedBufferAttribute(this.buffer, 4, 3));
    geometry.setAttribute("tint", new InterleavedBufferAttribute(this.buffer, 4, 7));
    geometry.setAttribute("meta", new InterleavedBufferAttribute(this.buffer, 3, 11));
    geometry.setAttribute("moreUvs", new InterleavedBufferAttribute(this.moreBuffer, 4, 0));
    geometry.setAttribute("more", new InterleavedBufferAttribute(this.moreBuffer, 2, 4));
    geometry.setIndex(this.indexAttribute);
    geometry.setDrawRange(0, 0);
    sheet.generateMipmaps = false;
    sheet.minFilter = sheet.magFilter = LinearFilter;
    sheet.flipY = false;
    const material = new ShaderMaterial({
      glslVersion: GLSL3,
      vertexShader: vertexShader(rects.length),
      fragmentShader,
      side: DoubleSide,
      transparent: true,
      depthWrite: false,
      blending: CustomBlending,
      blendEquation: AddEquation,
      blendSrc: OneFactor,
      blendDst: OneMinusSrcAlphaFactor,
      toneMapped: false,
      uniforms: { sheet: { value: sheet }, rects: { value: rects.map((rect) => new Vector4(rect[0], rect[1], rect[2], rect[3])) } },
    });
    this.mesh = new Mesh(geometry, material);
    this.mesh.name = "fx";
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 800;
    this.mesh.rotation.x = -Math.PI / 2;
    this.mesh.scale.setScalar(0.04);
  }

  begin(): void {
    this.vertices = this.indices = 0;
    this.moreRange.start = this.moreRange.count = 0;
  }

  room(vertices: number, indices: number): boolean {
    return this.vertices + vertices <= this.maxVertices && this.indices + indices <= this.index.length;
  }

  vertex(
    x: number, y: number, z: number,
    u0: number, v0: number, u1: number, v1: number,
    r: number, g: number, b: number, a: number,
    texA: number, texB: number, flags: number,
  ): void {
    const data = this.data;
    let o = this.vertices++ * STRIDE;
    data[o++] = x;
    data[o++] = y;
    data[o++] = z;
    data[o++] = u0;
    data[o++] = v0;
    data[o++] = u1;
    data[o++] = v1;
    data[o++] = r;
    data[o++] = g;
    data[o++] = b;
    data[o++] = a;
    data[o++] = texA;
    data[o++] = texB;
    data[o] = flags;
  }

  layers(u2: number, v2: number, u3: number, v3: number, texC: number, texD: number): void {
    const last = this.vertices - 1;
    const more = this.more;
    let o = last * MORE_STRIDE;
    more[o++] = u2;
    more[o++] = v2;
    more[o++] = u3;
    more[o++] = v3;
    more[o++] = texC;
    more[o] = texD;
    this.touched(last, last + 1);
  }

  touched(from: number, to: number): void {
    const range = this.moreRange;
    if (!range.count) range.start = from * MORE_STRIDE;
    range.count = to * MORE_STRIDE - range.start;
  }

  end(): void {
    this.mesh.geometry.setDrawRange(0, this.indices);
    this.mesh.visible = this.indices > 0;
    if (this.indices) {
      this.range(this.buffer, this.vertices * STRIDE);
      this.range(this.indexAttribute, this.indices);
      if (this.moreRange.count) this.moreBuffer.needsUpdate = true;
    }
  }

  range(target: InterleavedBuffer | BufferAttribute, count: number): void {
    const ranges = target.updateRanges;
    if (ranges.length) ranges[0]!.count = Math.max(ranges[0]!.count, count);
    else target.addUpdateRange(0, count);
    target.needsUpdate = true;
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
  }
}
