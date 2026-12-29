import {
  AddEquation,
  BufferAttribute,
  CustomBlending,
  DynamicDrawUsage,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  Mesh,
  OneFactor,
  OneMinusSrcAlphaFactor,
  ShaderMaterial,
  Vector2,
} from "three";
import { ATLAS_WIDTH, GLYPH_HEIGHT, LabelAtlas, MEDAL_MARK } from "./label-atlas.js";
import type { AtlasArea } from "./label-atlas.js";
import type { Rgb, Vec3 } from "../types.js";

const SPRITE_VERTEX = `
attribute vec4 anchor; attribute vec4 rect; attribute vec4 area; attribute vec4 tint;
uniform vec2 view; varying vec2 vUv; varying vec4 vTint;
void main() {
  vec4 p = modelViewMatrix * vec4(anchor.xyz, 1.0);
  float before = -p.z;
  p.xyz *= max(0.0, 1.0 - 1.2 / max(before, 1.3)); // a little towards the camera, out of the actor's own head
  vec4 c = projectionMatrix * p;
  c.xy += (rect.xy + position.xy * rect.zw) * 2.0 / view * c.w;
  if (anchor.w > 0.5) c.z = -0.999 * c.w;
  gl_Position = before < 0.3 ? vec4(2.0, 2.0, 2.0, 1.0) : c;
  vUv = area.xy + vec2(position.x, 1.0 - position.y) * area.zw;
  vTint = tint;
}`;

const SPRITE_FRAGMENT = `
uniform sampler2D map; varying vec2 vUv; varying vec4 vTint;
void main() { vec4 c = texture2D(map, vUv) * vec4(vTint.rgb, 1.0) * vTint.a; if (c.a < 0.004) discard; gl_FragColor = c; }`;

const WHITE: Rgb = { r: 1, g: 1, b: 1 };

export type LabelPart = [text: string, color: Rgb, there?: number];

export class Sprites {
  capacity: number;
  mesh: Mesh<InstancedBufferGeometry, ShaderMaterial>;
  count = 0;
  atlas: LabelAtlas;
  view = new Vector2(1, 1);
  anchor: InstancedBufferAttribute;
  rect: InstancedBufferAttribute;
  area: InstancedBufferAttribute;
  tint: InstancedBufferAttribute;

  constructor(atlasHeight: number, capacity = 640) {
    this.capacity = capacity;
    this.atlas = new LabelAtlas(atlasHeight);
    const geometry = new InstancedBufferGeometry();
    geometry.setAttribute(`position`, new BufferAttribute(new Float32Array([0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0]), 3));
    geometry.setIndex([0, 1, 2, 0, 2, 3]);
    const attribute = (name: string): InstancedBufferAttribute => {
      const a = new InstancedBufferAttribute(new Float32Array(capacity * 4), 4);
      a.setUsage(DynamicDrawUsage);
      geometry.setAttribute(name, a);
      return a;
    };
    this.anchor = attribute(`anchor`);
    this.rect = attribute(`rect`);
    this.area = attribute(`area`);
    this.tint = attribute(`tint`);
    const material = new ShaderMaterial({
      vertexShader: SPRITE_VERTEX,
      fragmentShader: SPRITE_FRAGMENT,
      uniforms: { map: { value: this.atlas.texture }, view: { value: this.view } },
      transparent: true,
      depthWrite: false,
      blending: CustomBlending,
      blendEquation: AddEquation,
      blendSrc: OneFactor,
      blendDst: OneMinusSrcAlphaFactor,
    });
    this.mesh = new Mesh(geometry, material);
    this.mesh.frustumCulled = false;
    this.mesh.matrixAutoUpdate = false;
    this.mesh.renderOrder = 900;
    this.mesh.name = `labels`;
  }

  resize(width: number, height: number): void {
    this.view.set(width, height);
  }

  get viewSize(): Vector2 {
    return this.view;
  }

  labelWidth(text: string, height: number): number {
    const label = this.atlas.label(text);
    return (label.w * height) / label.h;
  }

  begin(): void {
    this.count = 0;
  }

  end(): void {
    const geometry = this.mesh.geometry;
    geometry.instanceCount = this.count;
    this.mesh.visible = this.count > 0;
    for (const a of [this.anchor, this.rect, this.area, this.tint]) {
      a.clearUpdateRanges();
      a.addUpdateRange(0, this.count * 4);
      a.needsUpdate = true;
    }
  }

  quad(at: Vec3, front: boolean, x: number, y: number, w: number, h: number, area: AtlasArea, color: Rgb, alpha: number): void {
    if (this.count >= this.capacity || alpha <= 0) return;
    const i = this.count++;
    this.anchor.setXYZW(i, at.x, at.y, at.z, +!!front);
    this.rect.setXYZW(i, x, y, w, h);
    this.area.setXYZW(i, area.x / ATLAS_WIDTH, area.y / this.atlas.height, area.w / ATLAS_WIDTH, area.h / this.atlas.height);
    this.tint.setXYZW(i, color.r, color.g, color.b, alpha);
  }

  box(at: Vec3, front: boolean, x: number, y: number, w: number, h: number, color: Rgb, alpha: number): void {
    this.quad(at, front, x, y, w, h, this.atlas.white, color, alpha);
  }

  diamond(at: Vec3, y: number, size: number, color: Rgb, alpha: number): void {
    this.quad(at, false, -size, y - size, size * 2, size * 2, this.atlas.stone, color, alpha);
  }

  label(at: Vec3, front: boolean, text: string, y: number, height: number, color: Rgb, alpha: number, parts: LabelPart[] = []): void {
    if (parts.length === 0) {
      const area = this.atlas.label(text);
      const w = (area.w * height) / area.h;
      this.quad(at, front, -w / 2, y, w, height, area, color, alpha);
      return;
    }
    const pieces = [...parts, [text, color, 1] as LabelPart].map(([t, c, there = 1]) => {
      const area = this.atlas.label(t);
      return { area, w: (area.w * height) / area.h, there, colour: t.startsWith(MEDAL_MARK) ? WHITE : c };
    });
    let x = -pieces.reduce((sum, p) => sum + p.w * p.there, 0) / 2;
    for (const p of pieces) {
      x += p.w * p.there;
      this.quad(at, front, x - p.w, y, p.w, height, p.area, p.colour, alpha * p.there);
    }
  }

  big(at: Vec3, text: string, x: number, y: number, height: number, color: Rgb, alpha: number): void {
    const scale = height / GLYPH_HEIGHT;
    const whole = this.atlas.glyph(text);
    const glyphs = whole ? [whole] : [...text].map((ch) => this.atlas.glyph(ch)).filter((g): g is AtlasArea => g !== undefined);
    const advance = (g: AtlasArea) => (g.w - (whole ? 0 : 9)) * scale;
    let left = x - glyphs.reduce((sum, g) => sum + advance(g), 0) / 2;
    for (const g of glyphs) {
      this.quad(at, true, left, y, g.w * scale, height, g, color, alpha);
      left += advance(g);
    }
  }
}
