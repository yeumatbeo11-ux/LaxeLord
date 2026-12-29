import {
  BufferGeometry,
  Camera,
  Color,
  DepthTexture,
  DoubleSide,
  Float32BufferAttribute,
  LinearFilter,
  LinearMipmapLinearFilter,
  Mesh,
  MeshBasicMaterial,
  NearestFilter,
  NoBlending,
  NormalBlending,
  Scene,
  ShaderMaterial,
  SkinnedMesh,
  Sphere,
  UnsignedIntType,
  Vector2,
  Vector4,
  WebGLRenderTarget,
  type BatchedMesh,
  type IUniform,
  type InstancedMesh,
  type Material,
  type Object3D,
  type PerspectiveCamera,
  type Texture,
  type WebGLRenderer,
} from "three";
import type { Quality } from "../asset-store.js";
import { addMesh, emptyRect, padRect } from "./bounds.js";

export type OutlineSource = Object3D | { mesh: InstancedMesh | BatchedMesh; instance: number };

export interface OutlineJob {
  source: OutlineSource;
  color: [number, number, number];
  width: number;
  chosen: boolean;
  alpha: number;
}

export interface OutlineView {
  width: number;
  height: number;
  ratio: number;
  line: number;
}

const PAD = 1;
const GAP = 1.5;
const RING = 1.2;

const isInstance = (source: OutlineSource): source is { mesh: InstancedMesh | BatchedMesh; instance: number } => "instance" in source;

const QUAD_VERTEX = `
uniform vec4 rect; uniform vec2 size; varying vec2 vAt;
void main() { vAt = position.xy * size; gl_Position = vec4(mix(rect.xy, rect.zw, position.xy), 0.0, 1.0); }`;

const QUAD_FRAGMENT = `
uniform sampler2D mask; uniform highp sampler2D depths; uniform vec2 texel, size, range; uniform vec3 color; uniform vec4 bands; uniform float opacity, scale, coarse;
varying vec2 vAt;
const vec2 DIRS[8] = vec2[8](vec2(1., 0.), vec2(.92388, .38268), vec2(.70711, .70711), vec2(.38268, .92388), vec2(0., 1.), vec2(-.38268, .92388), vec2(-.70711, .70711), vec2(-.92388, .38268));
vec2 place(vec2 p) { return clamp(p, vec2(.5), size - .5) * texel; }
float near(vec2 p) { return textureLod(mask, place(p), coarse).a; }
void main() {
  if (textureLod(mask, place(vAt), 0.).a > .5) discard;
  float far = bands.w * scale, h = far * .6;
  // Most of the rectangle is far from the figure: five looks at a small copy tell.
  if (near(vAt) + near(vAt + vec2(h, h)) + near(vAt + vec2(-h, h)) + near(vAt + vec2(h, -h)) + near(vAt - vec2(h, h)) <= 0.) discard;
  float best = 1e3, z = 1.;
  for (float r = 1.; r < far + 1.; r += 1.) {
    for (int i = 0; i < 16; i++) {
      vec2 at = place(vAt + (i < 8 ? DIRS[i] : -DIRS[i - 8]) * r);
      float a = textureLod(mask, at, 0.).a;
      if (a > .02) { best = min(best, r + .5 - a); z = min(z, textureLod(depths, at, 0.).r); }
    }
    if (best < r) break;
  }
  if (z >= 1.) discard;
  float d = best / scale, soft = .5 / scale;                          // CSS pixels from the figure
  float light = 1. - smoothstep(bands.x - soft, bands.x + soft, d);
  if (bands.z > 0.) light = max(light, smoothstep(bands.y - soft, bands.y + soft, d) * (1. - smoothstep(bands.z - soft, bands.z + soft, d)));
  float a = max(light, (1. - smoothstep(bands.w - soft * 2., bands.w, d)) * .55);
  if (a * opacity < .01) discard;
  gl_FragColor = vec4(color * (light / max(a, .001)), a * opacity);
  float eye = range.x * range.y / (range.y - z * (range.y - range.x)); // distance to the figure's own edge
  eye = max(range.x * 1.01, eye - ${(0.4).toFixed(1)});
  gl_FragDepth = range.y * (eye - range.x) / (eye * (range.y - range.x));
}`;

interface QuadUniforms {
  [name: string]: IUniform;
  mask: IUniform<Texture>;
  depths: IUniform<DepthTexture>;
  texel: IUniform<Vector2>;
  size: IUniform<Vector2>;
  range: IUniform<Vector2>;
  rect: IUniform<Vector4>;
  color: IUniform<Color>;
  bands: IUniform<Vector4>;
  opacity: IUniform<number>;
  scale: IUniform<number>;
  coarse: IUniform<number>;
}

class OutlinePart {
  most: number;
  quad: Mesh<BufferGeometry, ShaderMaterial & { uniforms: QuadUniforms }>;
  target: WebGLRenderTarget;
  scene = new Scene();

  constructor(most: number, corners: BufferGeometry) {
    this.most = most;
    const depth = new DepthTexture(most, most, UnsignedIntType);
    depth.minFilter = depth.magFilter = NearestFilter;
    this.target = new WebGLRenderTarget(most, most, { depthTexture: depth, magFilter: LinearFilter, minFilter: LinearMipmapLinearFilter, generateMipmaps: true });
    this.target.scissorTest = true;
    this.scene.matrixWorldAutoUpdate = false;
    this.quad = new Mesh(
      corners,
      new ShaderMaterial({
        vertexShader: QUAD_VERTEX,
        fragmentShader: QUAD_FRAGMENT,
        transparent: true,
        depthWrite: false,
        toneMapped: false,
        fog: false,
        side: DoubleSide,
        forceSinglePass: true,
        uniforms: {
          mask: { value: this.target.texture },
          depths: { value: depth },
          texel: { value: new Vector2(1 / most, 1 / most) },
          size: { value: new Vector2() },
          range: { value: new Vector2() },
          rect: { value: new Vector4() },
          color: { value: new Color() },
          bands: { value: new Vector4() },
          opacity: { value: 1 },
          scale: { value: 1 },
          coarse: { value: 2 },
        },
      }) as ShaderMaterial & { uniforms: QuadUniforms },
    );
    this.quad.name = "outline";
    this.quad.frustumCulled = this.quad.visible = false;
    this.quad.renderOrder = 6;
  }

  draw(gl: WebGLRenderer, eye: Camera, camera: PerspectiveCamera, job: OutlineJob, meshes: Mesh[], view: OutlineView): boolean {
    const width = job.width * view.line;
    const gap = GAP * view.line;
    const ring = job.chosen ? width + gap + RING * view.line : 0;
    const reach = Math.max(width, ring) + PAD * view.line;
    const rect = emptyRect();
    for (const mesh of meshes) addMesh(rect, mesh, camera);
    const cut = padRect(rect, (2 * (reach + 2)) / view.width, (2 * (reach + 2)) / view.height);
    if (!cut) return false;
    const pixelsX = view.width * view.ratio;
    const pixelsY = view.height * view.ratio;
    const snap = (round: (x: number) => number, at: number, pixels: number) => (round(((at + 1) / 2) * pixels) / pixels) * 2 - 1;
    const left = snap(Math.floor, cut.x0, pixelsX);
    const right = snap(Math.ceil, cut.x1, pixelsX);
    const bottom = snap(Math.floor, cut.y0, pixelsY);
    const top = snap(Math.ceil, cut.y1, pixelsY);
    const spanX = ((right - left) / 2) * pixelsX;
    const spanY = ((top - bottom) / 2) * pixelsY;
    const shrink = Math.min(1, this.most / Math.max(spanX, spanY));
    const w = Math.max(1, Math.round(spanX * shrink));
    const h = Math.max(1, Math.round(spanY * shrink));
    const zoomX = 2 / (right - left);
    const zoomY = 2 / (top - bottom);
    eye.projectionMatrix
      .set(zoomX, 0, 0, -((right + left) / 2) * zoomX, 0, zoomY, 0, -((top + bottom) / 2) * zoomY, 0, 0, 1, 0, 0, 0, 0, 1)
      .multiply(camera.projectionMatrix);
    this.scene.children = meshes;
    this.target.viewport.set(0, 0, w, h);
    this.target.scissor.set(0, 0, w, h);
    gl.setRenderTarget(this.target);
    gl.render(this.scene, eye);
    this.scene.children = [];
    const uniforms = this.quad.material.uniforms;
    const scale = view.ratio * shrink;
    uniforms.size.value.set(w, h);
    uniforms.range.value.set(camera.near, camera.far);
    uniforms.rect.value.set(left, bottom, right, top);
    uniforms.color.value.setRGB(...job.color);
    uniforms.bands.value.set(width, width + gap, ring, reach);
    uniforms.opacity.value = job.alpha;
    uniforms.scale.value = scale;
    uniforms.coarse.value = Math.ceil(Math.log2(Math.max(1, reach * scale)));
    return true;
  }

  dispose(): void {
    this.target.depthTexture?.dispose();
    this.target.dispose();
    this.quad.material.dispose();
  }
}

type SilhouetteSource = Material & { map?: Texture | null };

export class Outlines {
  edges: Mesh[];
  parts: OutlinePart[];
  corners = new BufferGeometry();
  eye = new Camera();
  stand = new WeakMap<Mesh, Mesh>();
  things = new Map<InstancedMesh | BatchedMesh, Mesh>();
  materials = new Map<string, MeshBasicMaterial>();
  clear = new Color();

  constructor(quality: Quality) {
    this.corners.setAttribute("position", new Float32BufferAttribute([0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0], 3));
    this.corners.setIndex([0, 1, 2, 0, 2, 3]);
    const most = { phone: 512, tablet: 768, desktop: 1024 }[quality];
    this.parts = [new OutlinePart(most, this.corners), new OutlinePart(most, this.corners)];
    this.edges = this.parts.map((part) => part.quad);
    this.eye.matrixWorldAutoUpdate = false;
  }

  render(gl: WebGLRenderer, camera: PerspectiveCamera, jobs: OutlineJob[], view: OutlineView): { calls: number; triangles: number } {
    const drawn = { calls: 0, triangles: 0 };
    for (const part of this.parts) part.quad.visible = false;
    if (!jobs.length) return drawn;
    this.eye.matrixWorld.copy(camera.matrixWorld);
    this.eye.matrixWorldInverse.copy(camera.matrixWorldInverse);
    const target = gl.getRenderTarget();
    const alpha = gl.getClearAlpha();
    gl.getClearColor(this.clear);
    gl.setClearColor(0, 0);
    jobs.slice(0, this.parts.length).forEach((job, i) => {
      const part = this.parts[i]!;
      const meshes = job.alpha > 0.02 ? this.meshesOf(job.source) : [];
      if (meshes.length && part.draw(gl, this.eye, camera, job, meshes, view)) {
        part.quad.visible = true;
        drawn.calls += gl.info.render.calls;
        drawn.triangles += gl.info.render.triangles;
      }
    });
    gl.setRenderTarget(target);
    gl.setClearColor(this.clear, alpha);
    return drawn;
  }

  dispose(): void {
    for (const part of this.parts) {
      part.quad.removeFromParent();
      part.dispose();
    }
    for (const material of this.materials.values()) material.dispose();
    this.materials.clear();
    this.corners.dispose();
  }

  meshesOf(source: OutlineSource): Mesh[] {
    if (isInstance(source)) return [this.thing(source)];
    const meshes: Mesh[] = [];
    source.updateWorldMatrix(true, true);
    source.traverseVisible((child) => {
      if (!(child instanceof Mesh) || Array.isArray(child.material)) return;
      const material = this.silhouette(child.material as SilhouetteSource);
      if (!material) return;
      let stand = this.stand.get(child);
      if (!(stand && stand.geometry === child.geometry)) this.stand.set(child, (stand = standIn(child)));
      stand.material = material;
      meshes.push(stand);
    });
    return meshes;
  }

  thing({ mesh, instance }: { mesh: InstancedMesh | BatchedMesh; instance: number }): Mesh {
    const batch = mesh as BatchedMesh;
    let stand = this.things.get(mesh);
    if (!stand) {
      stand = new Mesh(new BufferGeometry());
      stand.matrixAutoUpdate = stand.matrixWorldAutoUpdate = stand.frustumCulled = false;
      this.things.set(mesh, stand);
    }
    const { geometry } = stand;
    const id = batch.getGeometryIdAt(instance);
    const range = batch.getGeometryRangeAt(id)!;
    for (const name of ["position", "uv"]) {
      if (geometry.getAttribute(name) !== batch.geometry.getAttribute(name)) geometry.setAttribute(name, batch.geometry.getAttribute(name));
    }
    if (geometry.index !== batch.geometry.index) geometry.setIndex(batch.geometry.index);
    geometry.setDrawRange(range.indexStart, range.indexCount);
    geometry.boundingSphere = batch.getBoundingSphereAt(id, geometry.boundingSphere ?? new Sphere());
    batch.getMatrixAt(instance, stand.matrixWorld);
    stand.matrixWorld.premultiply(batch.matrixWorld);
    stand.material = this.silhouette(batch.material as SilhouetteSource)!;
    return stand;
  }

  silhouette(material: SilhouetteSource): MeshBasicMaterial | null {
    if (!material.visible || material.opacity < 0.2 || (material.transparent && material.blending !== NormalBlending)) return null;
    const map = material.map ?? null;
    const alphaTest = map ? material.alphaTest || (material.transparent ? 0.4 : 0) : 0;
    const key = alphaTest ? `${map!.uuid} ${alphaTest}` : "";
    let made = this.materials.get(key);
    if (!made) {
      if (this.materials.size > 200) {
        for (const each of this.materials.values()) each.dispose();
        this.materials.clear();
      }
      this.materials.set(key, (made = new MeshBasicMaterial({ map: alphaTest ? map : null, alphaTest, side: DoubleSide, fog: false, toneMapped: false, blending: NoBlending })));
      made.forceSinglePass = true;
    }
    return made;
  }
}

function standIn(mesh: Mesh): Mesh {
  let stand: Mesh;
  if (mesh instanceof SkinnedMesh) {
    const skinned = new SkinnedMesh(mesh.geometry);
    Object.assign(skinned, { bindMode: mesh.bindMode, bindMatrix: mesh.bindMatrix, bindMatrixInverse: mesh.bindMatrixInverse, skeleton: mesh.skeleton });
    stand = skinned;
  } else stand = new Mesh(mesh.geometry);
  stand.matrixAutoUpdate = stand.matrixWorldAutoUpdate = stand.frustumCulled = false;
  stand.matrixWorld = mesh.matrixWorld;
  return stand;
}
