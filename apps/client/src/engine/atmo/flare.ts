import {
  AddEquation,
  BufferGeometry,
  Color,
  CustomBlending,
  Float32BufferAttribute,
  GLSL3,
  Mesh,
  OneFactor,
  RawShaderMaterial,
  Scene,
  TextureLoader,
  Vector3,
  Vector4,
} from "three";
import type { PerspectiveCamera, Texture, WebGLRenderer } from "three";

const GHOSTS: [number, number][] = [
  [0.33, 0.25],
  [0.125, 1],
  [-0.175, 0.5],
  [-0.25, 0.25],
  [-0.5, 0.25],
];
const GHOST_SIZE = 0.2;
const FLARE_STRENGTH = 0.55;
const centred = (x: number, y: number): number => Math.max(0, 0.5 - 2 * (x * x + y * y));

export class Flare {
  scene = new Scene();
  material: RawShaderMaterial;
  v = new Vector3();
  asked = false;

  constructor() {
    const corners = [
      [-1, -1],
      [1, -1],
      [1, 1],
      [-1, 1],
    ] as const;
    const positions: number[] = [];
    const uvs: number[] = [];
    const index: number[] = [];
    GHOSTS.forEach(([along, size], i) => {
      for (const [x, y] of corners) {
        positions.push(along, x * size * GHOST_SIZE, y * size * GHOST_SIZE);
        uvs.push((i + (x + 1) / 2) / GHOSTS.length, (1 - y) / 2);
      }
      index.push(...[0, 1, 2, 0, 2, 3].map((k) => i * 4 + k));
    });
    const geometry = new BufferGeometry();
    geometry.setAttribute(`position`, new Float32BufferAttribute(positions, 3));
    geometry.setAttribute(`uv`, new Float32BufferAttribute(uvs, 2));
    geometry.setIndex(index);
    this.material = new RawShaderMaterial({
      glslVersion: GLSL3,
      transparent: true,
      depthTest: false,
      depthWrite: false,
      blending: CustomBlending,
      blendEquation: AddEquation,
      blendSrc: OneFactor,
      blendDst: OneFactor,
      uniforms: { sun: { value: new Vector4() }, tint: { value: new Color() }, depths: { value: null }, pictures: { value: null } },
      vertexShader: `precision highp float; in vec3 position; in vec2 uv; out vec2 at; out float light; uniform vec4 sun; uniform highp sampler2D depths; // sun: place, strength, width over height
void main() {
  float open = 0.;                                                                   // how much of the disc nothing stands before
  for (int i = 0; i < 9; i++) { vec2 d = vec2(float(i % 3 - 1) / sun.w, float(i / 3 - 1)) * .012; open += step(1., textureLod(depths, sun.xy * .5 + .5 + d, 0.).r) / 9.; }
  at = uv; light = sun.z * open;
  gl_Position = vec4(sun.xy * position.x + vec2(position.y / sun.w, position.z), 0., 1.);
}`,
      fragmentShader: `precision highp float; in vec2 at; in float light; out vec4 color; uniform sampler2D pictures; uniform vec3 tint; void main() { color = vec4(texture(pictures, at).rgb * tint * light, 0.); }`,
    });
    const mesh = new Mesh(geometry, this.material);
    mesh.frustumCulled = false;
    this.scene.add(mesh);
  }

  draw(gl: WebGLRenderer, camera: PerspectiveCamera, sunDir: Vector3, sun: Color, depths: Texture | null, hidden: boolean): number {
    const dir = this.v.copy(sunDir).transformDirection(camera.matrixWorldInverse);
    if (hidden || !depths || dir.z > -0.1) return 0;
    const x = (dir.x / -dir.z) * camera.projectionMatrix.elements[0]!;
    const y = (dir.y / -dir.z) * camera.projectionMatrix.elements[5]!;
    const strength = centred(x, y) * FLARE_STRENGTH * Math.min(1, Math.max(sun.r, sun.g, sun.b));
    const u = this.material.uniforms as {
      sun: { value: Vector4 };
      tint: { value: Color };
      depths: { value: Texture | null };
      pictures: { value: Texture | null };
    };
    if (strength <= 4e-3) return 0;
    if (!this.asked) {
      this.asked = true;
      new TextureLoader().loadAsync(new URL(`/ui/flare.webp`, `` + import.meta.url).href).then(
        (texture) => {
          texture.colorSpace = `` as Texture["colorSpace"];
          texture.flipY = false;
          u.pictures.value = texture;
        },
        (error) => console.warn(`no glare`, error),
      );
    }
    if (!u.pictures.value) return 0;
    u.sun.value.set(x, y, strength, camera.aspect);
    u.depths.value = depths;
    const most = Math.max(sun.r, sun.g, sun.b);
    u.tint.value.copy(sun).multiplyScalar(1 / most);
    const autoClear = gl.autoClear;
    gl.autoClear = false;
    gl.render(this.scene, camera);
    gl.autoClear = autoClear;
    return 1;
  }
}
