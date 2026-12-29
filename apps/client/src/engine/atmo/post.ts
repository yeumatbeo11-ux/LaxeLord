import {
  AlwaysDepth,
  BufferGeometry,
  Color,
  DepthTexture,
  Float32BufferAttribute,
  GLSL3,
  HalfFloatType,
  LinearFilter,
  Matrix4,
  Mesh,
  NearestFilter,
  NoBlending,
  OrthographicCamera,
  RawShaderMaterial,
  RedFormat,
  RGBAFormat,
  Scene,
  UnsignedByteType,
  UnsignedIntType,
  Vector2,
  Vector3,
  Vector4,
  WebGLRenderTarget,
} from "three";
import type { IUniform, PerspectiveCamera, Texture, TextureDataType, WebGLRenderer } from "three";
import { SHADOW_GLSL, SHARED_UNIFORMS } from "./patches.js";
import type { Sky } from "./sky-keys.js";

const FULL_VERTEX = `precision highp float; in vec3 position; out vec2 uv; void main() { uv = position.xy * .5 + .5; gl_Position = vec4(position.xy, 0., 1.); }`;

const DEPTH_GLSL = `
uniform highp sampler2D depths; uniform vec2 range; uniform mat4 back; // range: near, far; back: from the picture to the camera's space
float away(float z) { return range.x * range.y / (range.y - z * (range.y - range.x)); }
vec3 place(vec2 uv, float z) { vec4 p = back * vec4(vec3(uv, z) * 2. - 1., 1.); return p.xyz / p.w; }
float noise(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(.06711056, .00583715)))); }`;

const AO_FRAGMENT = `precision highp float; in vec2 uv; out vec4 color; uniform vec2 texel; uniform int taps; uniform float zoom;
${DEPTH_GLSL}
void main() {
  float z = textureLod(depths, uv, 0.).r; if (z >= 1.) { color = vec4(1., 1., 0., 1.); return; }
  vec3 p = place(uv, z);
  vec3 l = place(uv - vec2(texel.x, 0.), textureLod(depths, uv - vec2(texel.x, 0.), 0.).r), r = place(uv + vec2(texel.x, 0.), textureLod(depths, uv + vec2(texel.x, 0.), 0.).r);
  vec3 d = place(uv - vec2(0., texel.y), textureLod(depths, uv - vec2(0., texel.y), 0.).r), u = place(uv + vec2(0., texel.y), textureLod(depths, uv + vec2(0., texel.y), 0.).r);
  vec3 dx = abs(l.z - p.z) < abs(r.z - p.z) ? p - l : r - p, dy = abs(d.z - p.z) < abs(u.z - p.z) ? p - d : u - p;   // the side that is the same surface
  vec3 n = normalize(cross(dx, dy));
  float dist = -p.z, turn = noise(gl_FragCoord.xy) * 6.2831853, sum = 0., wide = min(1.15 * zoom / dist, .16), fine = 0.;
  for (int i = 0; i < 16; i++) {
    if (i >= taps) break;
    float k = (float(i) + .5) / float(taps), a = turn + float(i) * 2.3999632, s = wide * k * k + texel.y * 1.2;
    vec2 q = uv + vec2(cos(a) * texel.x / texel.y, sin(a)) * s;
    vec3 v = place(q, textureLod(depths, q, 0.).r) - p; float len = dot(v, v);
    sum += max(0., dot(v, n) - .012 * dist * .12 - .02) / (len + .06) * smoothstep(3.2, .3, len);
  }
  float ao = max(0., 1. - sum * 1.9 / float(taps));
  color = vec4(mix(ao, 1., smoothstep(55., 95., dist)), 1., dist, 1.);
}`;

const BLUR_FRAGMENT = `precision highp float; in vec2 uv; out vec4 color; uniform sampler2D from; uniform vec2 step_;
void main() {
  vec4 c = textureLod(from, uv, 0.); vec2 sum = c.rg; float w = 1.;
  for (int i = -3; i <= 3; i++) { if (i == 0) continue; vec4 s = textureLod(from, uv + step_ * float(i), 0.); float k = exp(-float(i * i) * .16) * max(0., 1. - abs(s.b - c.b) / (.06 * c.b + .05)); sum += s.rg * k; w += k; }
  color = vec4(sum / w, c.b, 1.);
}`;

const SHAFTS_FRAGMENT = `precision highp float; precision highp sampler2DShadow; in vec2 uv; out vec4 color; uniform mat4 world; uniform vec3 eye; uniform int steps; uniform vec3 sunDir; uniform float seconds;
${DEPTH_GLSL}${SHADOW_GLSL}
void main() {
  float z = textureLod(depths, uv, 0.).r; vec3 p = (world * vec4(place(uv, z), 1.)).xyz, v = p - eye; float len = min(length(v), 75.); v = normalize(v);
  float jump = noise(gl_FragCoord.xy), sum = 0.;
  for (int i = 0; i < 24; i++) {
    if (i >= steps) break;
    float k = (float(i) + jump) / float(steps), t = k * k * len; vec3 q = eye + v * t;                      // closer together near the eye
    vec3 c = (atNearM * vec4(q, 1.)).xyz; float s;
    if (all(lessThan(abs(c - .5), vec3(.48)))) s = texture(atNear, c); else { c = (atFarM * vec4(q, 1.)).xyz; s = atShade.y > .5 && all(lessThan(abs(c - .5), vec3(.48))) ? texture(atFar, c) : 1.; }
    sum += s * smoothstep(8., 40., t) * k * 2. * len / float(steps) * (.75 + .25 * sin(q.x * .35 + seconds * .3) * sin(q.z * .31 - seconds * .22 + q.y * .4));
  }
  float g = dot(v, sunDir), phase = .04 + .96 * pow(max(g * .5 + .5, 0.), 5.);
  color = vec4(.6 * (1. - exp(-sum * .02)), 1., min(length(p - eye), 200.), 1.) * vec4(phase, 1., 1., 1.);
}`;

const BRIGHT_FRAGMENT = `precision highp float; in vec2 uv; out vec4 color; uniform sampler2D from; uniform vec2 texel; uniform float first;
void main() {
  vec3 c = textureLod(from, uv, 0.).rgb * 4.;
  c += textureLod(from, uv + texel * vec2(-1., -1.), 0.).rgb + textureLod(from, uv + texel * vec2(1., -1.), 0.).rgb + textureLod(from, uv + texel * vec2(-1., 1.), 0.).rgb + textureLod(from, uv + texel, 0.).rgb;
  c = min(c / 8., vec3(24.));
  if (first > .5) { float l = max(c.r, max(c.g, c.b)); c *= smoothstep(.95, 2.1, l); }
  color = vec4(c, 1.);
}`;

const SPREAD_FRAGMENT = `precision highp float; in vec2 uv; out vec4 color; uniform sampler2D from; uniform sampler2D own; uniform vec2 texel;
void main() {
  vec3 c = vec3(0.);
  for (int x = -1; x <= 1; x++) for (int y = -1; y <= 1; y++) c += textureLod(from, uv + texel * vec2(x, y), 0.).rgb * (x == 0 ? 2. : 1.) * (y == 0 ? 2. : 1.);
  color = vec4(textureLod(own, uv, 0.).rgb + c / 16. * .85, 1.);
}`;

const LAST_FRAGMENT = `precision highp float; in vec2 uv; out vec4 color;
uniform sampler2D picture; uniform sampler2D shade; uniform sampler2D shaft; uniform sampler2D glow; uniform vec4 on; // corners, edges, shafts, glow
uniform vec2 texel; uniform vec3 sun; uniform vec3 shaftColor; uniform vec2 toSun; uniform float exposure; uniform float saturation; uniform float zoom; uniform float height; uniform vec3 cool;
${DEPTH_GLSL}
vec3 grade(vec3 x) { // the same curve as in render/grade.ts, with a soft shoulder before it for what is brighter than white
  vec3 y = max(x - .72, 0.); x = min(x, .72) + .28 * (1. - exp(-y / .28));
  vec3 c = sqrt(clamp(x, 0., 1.));
  c *= 1. + vec3(.50, .46, .28) * (1. - c);
  c = clamp(mix(vec3(dot(c, vec3(.3, .59, .11))), c, 1.12 * saturation), 0., 1.);
  return c * c;
}
void main() {
  vec4 seen = textureLod(picture, uv, 0.); vec3 c = seen.rgb; float z = textureLod(depths, uv, 0.).r, d = away(z), wet = step(seen.a, .7);   // wet: water, by its mark (./shader.ts)
  if (z < 1.) {
    if (on.x > 0.) {
      vec2 s = textureLod(shade, uv, 0.).rg; float ao = mix(s.r, 1., wet);       // the shade of the bottom does not lie on the water
      c *= mix(vec3(1.), mix(vec3(ao * ao) + cool * (1. - ao) * .25, vec3(ao), ao), on.x);              // shade is a little cool, never grey
    }
    if (on.y > 0. && d < 90.) {
      vec2 px = texel * clamp(.034 * zoom * height / d, 1., 3.5); float near = 1. - smoothstep(35., 90., d);
      float lit = away(textureLod(depths, uv + toSun * px, 0.).r) - d, dark = d - away(textureLod(depths, uv + toSun * px * 1.6, 0.).r);
      float edge = smoothstep(.35 + d * .02, 1.6 + d * .05, lit) * near * (1. - wet);                                      // towards the sun there is nothing behind it: an edge in the light
      float lum = dot(c, vec3(.3, .59, .11));
      c += (c * 1.1 + lum * .15) * sun * edge * on.y * .95;
      float under = smoothstep(.08 + d * .006, .5 + d * .02, dark) * (1. - smoothstep(3., 9., dark)) * near;      // just behind something that stands before it: a thin shade
      if (wet > 0. && under > 0.) under *= step(.7, textureLod(picture, uv + toSun * px * 1.6, 0.).a);        // deep water does not stand before shallow water
      c *= 1. - .34 * under * min(1., on.y * 2.5);
    }
  }
  if (on.z > 0.) c += shaftColor * textureLod(shaft, uv, 0.).r * on.z;
  if (on.w > 0.) c += textureLod(glow, uv, 0.).rgb * on.w * .16;
  c *= exposure;
  c = grade(c);
  vec2 v = uv - .5; c *= 1. - dot(v, v) * .42;
  c = mix(c * 12.92, 1.055 * pow(max(c, vec3(.0031308)), vec3(1. / 2.4)) - .055, step(.0031308, c));
  color = vec4(c + (fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(.06711056, .00583715)))) - .5) / 255., 1.);
  gl_FragDepth = z;                                       // names, rings and outlines are drawn over the finished picture, behind what stands before them
}`;

const BOTH_FRAGMENT = `precision highp float; in vec2 uv; out vec4 color; uniform highp sampler2D beyond; uniform mat4 seenBack; uniform vec4 plane;
${DEPTH_GLSL}
void main() {
  float z = textureLod(depths, uv, 0.).r; vec3 p = place(uv, z);
  if (z < 1. && abs(dot(p, plane.xyz) + plane.w) < .02 + .0006 * -p.z) {
    float b = textureLod(beyond, uv, 0.).r;
    if (b >= 1.) z = 1.;
    else { vec4 q = seenBack * vec4(vec3(uv, b) * 2. - 1., 1.); float d = -q.z / q.w; z = min(.999999, range.y * (d - range.x) / (d * (range.y - range.x))); }
  }
  color = vec4(0.); gl_FragDepth = z;
}`;

export const smallTarget = (type: TextureDataType = HalfFloatType): WebGLRenderTarget =>
  new WebGLRenderTarget(4, 4, { type, format: RGBAFormat, minFilter: LinearFilter, magFilter: LinearFilter, depthBuffer: false });

export interface PostOptions {
  ao: boolean;
  edges: number;
  shafts: boolean;
  bloom: boolean;
  samples: number;
  steps: number;
  taps: number;
}

export interface Beyond {
  depths: Texture | null;
  back: Matrix4;
  plane: Vector4;
}

type Uniforms = Record<string, IUniform>;

interface Passes {
  both: RawShaderMaterial;
  ao: RawShaderMaterial;
  blur: RawShaderMaterial;
  shafts: RawShaderMaterial;
  bright: RawShaderMaterial;
  spread: RawShaderMaterial;
  last: RawShaderMaterial;
}

export class Post {
  main: WebGLRenderTarget;
  ao = smallTarget();
  aoB = smallTarget();
  shaft = smallTarget();
  shaftB = smallTarget();
  down = Array.from({ length: 5 }, () => smallTarget());
  upward = Array.from({ length: 4 }, () => smallTarget());
  scene = new Scene();
  eye = new OrthographicCamera(-1, 1, 1, -1, 0, 1);
  quad: Mesh<BufferGeometry, RawShaderMaterial>;
  shared = { depths: { value: null as Texture | null }, range: { value: new Vector2() }, back: { value: new Matrix4() } };
  m: Passes;
  both: WebGLRenderTarget | null = null;
  width = 0;
  height = 0;
  v = new Vector3();
  calls = 0;

  constructor(samples: number) {
    const depth = new DepthTexture(4, 4, UnsignedIntType);
    depth.minFilter = depth.magFilter = NearestFilter;
    this.main = new WebGLRenderTarget(4, 4, {
      type: HalfFloatType,
      format: RGBAFormat,
      samples,
      depthTexture: depth,
      minFilter: LinearFilter,
      magFilter: LinearFilter,
    });
    const geometry = new BufferGeometry();
    geometry.setAttribute(`position`, new Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
    const pass = (fragmentShader: string, uniforms: Uniforms) =>
      new RawShaderMaterial({ glslVersion: GLSL3, vertexShader: FULL_VERTEX, fragmentShader, uniforms, depthTest: false, depthWrite: false, blending: NoBlending });
    const u = <T>(value: T): IUniform<T> => ({ value });
    const shared = this.shared;
    const partial = {
      both: undefined as unknown as RawShaderMaterial,
      ao: pass(AO_FRAGMENT, { ...shared, texel: u(new Vector2()), taps: u(10), zoom: u(1) }),
      blur: pass(BLUR_FRAGMENT, { from: u(null), step_: u(new Vector2()) }),
      shafts: pass(SHAFTS_FRAGMENT, {
        ...shared,
        world: SHARED_UNIFORMS.atCam,
        eye: u(new Vector3()),
        steps: u(14),
        sunDir: SHARED_UNIFORMS.atSunDir,
        seconds: SHARED_UNIFORMS.atTime,
        atNear: SHARED_UNIFORMS.atNear,
        atFar: SHARED_UNIFORMS.atFar,
        atActors: SHARED_UNIFORMS.atActors,
        atNearM: SHARED_UNIFORMS.atNearM,
        atFarM: SHARED_UNIFORMS.atFarM,
        atActorsM: SHARED_UNIFORMS.atActorsM,
        atTexel: SHARED_UNIFORMS.atTexel,
        atPixel: SHARED_UNIFORMS.atPixel,
        atShade: SHARED_UNIFORMS.atShade,
      }),
      bright: pass(BRIGHT_FRAGMENT, { from: u(null), texel: u(new Vector2()), first: u(1) }),
      spread: pass(SPREAD_FRAGMENT, { from: u(null), own: u(null), texel: u(new Vector2()) }),
      last: pass(LAST_FRAGMENT, {
        ...shared,
        picture: u(null),
        shade: u(null),
        shaft: u(null),
        glow: u(null),
        on: u(new Vector4()),
        texel: u(new Vector2()),
        sun: u(new Color()),
        shaftColor: u(new Color()),
        toSun: u(new Vector2()),
        exposure: u(1),
        saturation: u(1),
        zoom: u(1),
        height: u(1),
        cool: u(new Color()),
      }),
    };
    this.m = partial;
    this.m.both = pass(BOTH_FRAGMENT, { ...shared, depths: u(null), beyond: u(null), seenBack: u(new Matrix4()), plane: u(new Vector4()) });
    for (const material of [this.m.last, this.m.both]) Object.assign(material, { depthTest: true, depthWrite: true, depthFunc: AlwaysDepth });
    this.quad = new Mesh(geometry, this.m.last);
    this.quad.frustumCulled = false;
    this.scene.add(this.quad);
  }

  size(width: number, height: number): void {
    if (width === this.width && height === this.height) return;
    this.width = width;
    this.height = height;
    const fit = (target: WebGLRenderTarget, div: number) => target.setSize(Math.max(1, Math.ceil(width / div)), Math.max(1, Math.ceil(height / div)));
    fit(this.main, 1);
    fit(this.ao, 2);
    fit(this.aoB, 2);
    fit(this.shaft, 4);
    fit(this.shaftB, 4);
    this.down.forEach((t, i) => fit(t, 2 ** (i + 1)));
    this.upward.forEach((t, i) => fit(t, 2 ** (i + 1)));
  }

  dispose(): void {
    this.main.depthTexture?.dispose();
    this.both?.depthTexture?.dispose();
    this.both?.dispose();
    this.both = null;
    for (const target of [this.main, this.ao, this.aoB, this.shaft, this.shaftB, ...this.down, ...this.upward]) target.dispose();
    for (const material of Object.values(this.m)) material.dispose();
    this.quad.geometry.dispose();
  }

  pass(gl: WebGLRenderer, material: RawShaderMaterial, target: WebGLRenderTarget | null): void {
    this.quad.material = material;
    gl.setRenderTarget(target);
    gl.render(this.scene, this.eye);
    this.calls++;
  }

  join(gl: WebGLRenderer, beyond: Beyond): void {
    const { m, main, shared } = this;
    if (this.both?.width !== main.width || this.both.height !== main.height) {
      this.both?.depthTexture?.dispose();
      this.both?.dispose();
      const depth = new DepthTexture(main.width, main.height, UnsignedIntType);
      depth.minFilter = depth.magFilter = NearestFilter;
      this.both = new WebGLRenderTarget(main.width, main.height, { type: UnsignedByteType, format: RedFormat, depthTexture: depth });
    }
    const u = m.both.uniforms;
    u.depths!.value = main.depthTexture;
    u.beyond!.value = beyond.depths;
    (u.seenBack!.value as Matrix4).copy(beyond.back);
    (u.plane!.value as Vector4).copy(beyond.plane);
    this.pass(gl, m.both, this.both);
    shared.depths.value = this.both.depthTexture;
  }

  async compile(gl: WebGLRenderer): Promise<void> {
    const material = this.quad.material;
    this.quad.material = this.m.both;
    const work = gl.compileAsync(this.scene, this.eye);
    this.quad.material = material;
    await work;
  }

  get depths(): Texture | null {
    return this.shared.depths.value;
  }

  rehearse(gl: WebGLRenderer, beyond: Beyond): void {
    const { depths } = this.shared;
    const was = depths.value;
    const autoClear = gl.autoClear;
    gl.autoClear = false;
    this.join(gl, beyond);
    gl.autoClear = autoClear;
    depths.value = was;
  }

  finish(gl: WebGLRenderer, camera: PerspectiveCamera, sky: Sky, o: PostOptions, outdoors: boolean, beyond?: Beyond): void {
    const { m, main, shared, width, height } = this;
    const zoom = camera.projectionMatrix.elements[5]! / 2;
    const autoClear = gl.autoClear;
    this.calls = 0;
    gl.autoClear = false;
    shared.depths.value = main.depthTexture;
    shared.range.value.set(camera.near, camera.far);
    shared.back.value.copy(camera.projectionMatrixInverse);
    if (beyond) this.join(gl, beyond);
    if (o.ao) {
      const u = m.ao.uniforms;
      (u.texel!.value as Vector2).set(1 / this.ao.width, 1 / this.ao.height);
      u.taps!.value = o.taps;
      u.zoom!.value = zoom;
      this.pass(gl, m.ao, this.ao);
      this.soften(gl, this.ao, this.aoB);
    }
    const shafts = o.shafts && outdoors;
    if (shafts) {
      (m.shafts.uniforms.eye!.value as Vector3).setFromMatrixPosition(camera.matrixWorld);
      m.shafts.uniforms.steps!.value = o.steps;
      this.pass(gl, m.shafts, this.shaft);
      this.soften(gl, this.shaft, this.shaftB);
    }
    if (o.bloom) {
      let from: WebGLRenderTarget = main;
      this.down.forEach((target, i) => {
        const u = m.bright.uniforms;
        u.from!.value = from.texture;
        (u.texel!.value as Vector2).set(1 / from.width, 1 / from.height);
        u.first!.value = +(i === 0);
        this.pass(gl, m.bright, target);
        from = target;
      });
      for (let i = 3; i >= 0; i--) {
        const u = m.spread.uniforms;
        u.from!.value = from.texture;
        u.own!.value = this.down[i]!.texture;
        (u.texel!.value as Vector2).set(1 / from.width, 1 / from.height);
        this.pass(gl, m.spread, this.upward[i]!);
        from = this.upward[i]!;
      }
    }
    const u = m.last.uniforms;
    const toSun = this.v.copy(sky.sunDir).transformDirection(camera.matrixWorldInverse);
    u.picture!.value = main.texture;
    u.shade!.value = this.ao.texture;
    u.shaft!.value = this.shaft.texture;
    u.glow!.value = this.upward[0]!.texture;
    (u.on!.value as Vector4).set(+!!o.ao, o.edges, shafts ? sky.shafts : 0, o.bloom ? sky.bloom : 0);
    (u.texel!.value as Vector2).set(1 / width, 1 / height);
    (u.toSun!.value as Vector2).set(toSun.x, toSun.y).normalize();
    u.zoom!.value = zoom;
    u.height!.value = height;
    (u.sun!.value as Color).copy(sky.sun);
    (u.shaftColor!.value as Color).copy(sky.sun).lerp(sky.fogSun, 0.35);
    u.exposure!.value = sky.exposure;
    u.saturation!.value = sky.saturation;
    (u.cool!.value as Color).copy(sky.sky);
    this.pass(gl, m.last, null);
    gl.autoClear = autoClear;
  }

  soften(gl: WebGLRenderer, target: WebGLRenderTarget, spare: WebGLRenderTarget): void {
    const u = this.m.blur.uniforms;
    u.from!.value = target.texture;
    (u.step_!.value as Vector2).set(1 / target.width, 0);
    this.pass(gl, this.m.blur, spare);
    u.from!.value = spare.texture;
    (u.step_!.value as Vector2).set(0, 1 / target.height);
    this.pass(gl, this.m.blur, target);
  }
}

export const mainTarget = (width: number, height: number, samples: number): WebGLRenderTarget => {
  const depth = new DepthTexture(width, height, UnsignedIntType);
  depth.minFilter = depth.magFilter = NearestFilter;
  return new WebGLRenderTarget(width, height, {
    type: HalfFloatType,
    format: RGBAFormat,
    samples,
    depthTexture: depth,
    minFilter: NearestFilter,
    magFilter: NearestFilter,
  });
};
