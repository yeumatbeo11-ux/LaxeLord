import {
  BufferAttribute,
  BufferGeometry,
  ClampToEdgeWrapping,
  Mesh,
  RepeatWrapping,
  ShaderMaterial,
  TextureLoader,
  Vector2,
  type Texture,
} from "three";
import { flattenGround } from "./ground.js";
import { isHeldSign, type DungeonClock, type Sign } from "./run.js";
import type { StageScene } from "./stage.js";

const UNIT = 25;
const SIGN_KINDS = { out: 0, front: 1, together: 2, light: 3 };
const MARGIN = 0.3;
const SIGN_ORDER = 806;
const FADE_IN_MS = 220;

export const SIGN_VERTEX = `
varying vec2 vAt;
attribute vec2 flat2;
void main() {
  vAt = flat2;
  vec4 p = modelViewMatrix * vec4(position, 1.);
  p.xyz *= 1. - min(.3, .3 / max(-p.z, .3)); // the drawn ground lies a little above or below the height grid
  gl_Position = projectionMatrix * p;
}`;
export const SIGN_FRAGMENT = `
precision highp float;
varying vec2 vAt;
uniform sampler2D art; uniform sampler2D runes;
uniform int kind; uniform float R; uniform float full; uniform float drift; uniform vec2 head; uniform float half2; uniform float show; uniform float blow; uniform float wait; uniform vec2 eye;
const vec3 OUT = vec3(1., .22, .05), FRONT = vec3(1., .5, .04), TOG = vec3(.3, .74, 1.), LIGHT = vec3(1., .8, .3);
float ramp(float d) { float a = max(fwidth(d), .012) * .8; return smoothstep(-a, a, d); }
void put(inout vec4 c, vec3 rgb, float a) { a = clamp(a, 0., 1.); c.rgb = mix(c.rgb, rgb, a / max(a + c.a * (1. - a), .0001)); c.a = a + c.a * (1. - a); }
/** A picture of the sheet, at -1..1 of its cell: light, cover. */
vec2 pic(vec2 cell, vec2 at) { vec2 in2 = step(abs(at), vec2(.97)); return texture2D(art, vec2(cell.x + (at.x * .5 + .5) * .5, cell.y + (at.y * .5 + .5) * .5)).rg * in2.x * in2.y; }
/** A band of runes: along goes round (whole numbers are the seam), v = 0 its inner edge, 1 its outer one. Between two lines, on a dark ground, as the original's circles have it. */
void band(inout vec4 c, float along, float v, vec3 colour, float lit, float a) {
  float other = fract(along + .5) - .5, u = fwidth(along) < fwidth(other) ? along : other;
  float in2 = ramp(v) * ramp(1. - v), w = max(fwidth(v), .02), edge = max(1. - smoothstep(.07, .07 + w, v), smoothstep(.9 - w, .9, v));
  put(c, colour * .1, in2 * .82 * a);
  put(c, colour, in2 * a * .28 * lit);
  put(c, mix(colour, vec3(1., .97, .86), .25 + .6 * lit), in2 * a * max(edge, texture2D(runes, vec2(u, (v - .12) / .76)).r * step(.12, v) * step(v, .88)) * (.62 + .38 * lit));
}
void main() {
  float r = length(vAt);
  // "up" is away from who looked when it was laid: the clock begins at the top of the sign, and from then on it lies still, whatever the camera does
  vec2 up = eye, side = vec2(up.y, -up.x), p = vec2(dot(vAt, side), dot(vAt, up));
  float turn = atan(p.x, p.y) / 6.2831853; turn = turn < 0. ? turn + 1. : turn;
  float in1 = ramp(R - r), rim = clamp(R * .17, .5, .85), v = (r - R + rim) / rim, n = max(3., floor(6.2831853 * R / (rim * 4.) + .5));
  vec4 c = vec4(0.);
  if (kind == 0) {
    float w = r / R, glow = pic(vec2(.5, 0.), p / R * 1.05).x;
    put(c, vec3(.2, .01, 0.), in1 * .5);
    put(c, OUT, in1 * (.34 + .3 * w * w));
    put(c, vec3(1., .42, .1), in1 * ramp(R * full - r) * (.34 + .3 * glow));           // embers that fill it from the middle, whatever way one looks at the rim
    put(c, vec3(1., .8, .4), in1 * exp(-pow((r - R * full) / .16, 2.)) * step(.02, full) * .75);
    vec2 q = vec2(p.x + p.y, p.y - p.x) * .7071 / (R * .84); vec2 x = pic(vec2(0.), q);   // the cross of the original, lying down
    put(c, vec3(.13, .005, 0.), x.y * .95); put(c, vec3(1., .9, .72), x.x * 1.35);
    band(c, turn * n + drift * .06, v, OUT, step(turn, full), 1.);
  } else if (kind == 1) {
    float a = atan(dot(vAt, vec2(-head.y, head.x)), dot(vAt, head)), edge = (half2 - abs(a)) * r;   // tiles to the nearest side
    edge = abs(a) > half2 + 1.4 ? -1. : edge;
    float area = in1 * ramp(edge), step2 = 2.1, row = r - drift * 1.1, k = floor(row / step2), at = fract(row / step2) * step2;
    put(c, vec3(.2, .06, 0.), area * .5);
    put(c, FRONT, area * (.16 + .3 * r / R));
    put(c, vec3(1., .72, .25), area * ramp(R * full - r) * .36);
    float mid = max(1., (k + .3) * step2 + drift * 1.1), lines2 = max(1., floor(mid * half2 * 2. / 3.2 + .5));
    if (at < .85) band(c, a / (half2 * 2.) * lines2, at / .85, FRONT, step(r, R * full), area * .95);   // rows of runes that run away from the boss
    put(c, vec3(1., .9, .55), area * exp(-pow((r - R * full) / .14, 2.)) * step(.02, full) * .9);
    float border = min(edge, R - r);
    put(c, vec3(.13, .035, 0.), ramp(border + .06) * (1. - ramp(border - .42)) * .9);
    put(c, vec3(1., .84, .5), ramp(border - .1) * (1. - ramp(border - .3)));
  } else if (kind == 2) {
    float s = sin(-drift * .9), co = cos(-drift * .9), swirl = pic(vec2(.5, 0.), mat2(co, s, -s, co) * p / R * .98).x;
    put(c, vec3(0., .05, .16), in1 * .52);
    put(c, TOG, in1 * (.1 + .75 * swirl));                                                // the whirl of the original draws in
    vec2 q = abs(p.x) > abs(p.y) ? vec2(abs(p.x), p.y) : vec2(abs(p.y), p.x);             // four of its arrowheads, pointing at the middle
    float size = R * .29, wide = size * .95, far = R * (.5 + .08 * cos(drift * 2.6)); vec2 t = pic(vec2(.5, .5), vec2((far - q.x) / size, q.y / wide * .47 - .5));
    float tipIn = step(abs(far - q.x), size * .97) * step(abs(q.y), wide * .97);
    put(c, vec3(0., .05, .14), t.y * tipIn * .9); put(c, vec3(.86, .97, 1.), tipIn * t.y * (.62 + t.x));
    band(c, turn * n - drift * .1, v, TOG, step(turn, full), 1.);
  } else {
    float on = 1. - wait, s = sin(drift * .12), co = cos(drift * .12), spin = pic(vec2(0., .5), mat2(co, s, -s, co) * p / R * .75).x;   // the golden circle of the gates; its points stand outside the place
    put(c, vec3(.16, .09, 0.), in1 * .42);
    put(c, LIGHT, in1 * (.1 + .3 * on) * (1. - .4 * r / R));
    put(c, vec3(.16, .08, 0.), smoothstep(.05, .3, spin) * .7);
    put(c, mix(LIGHT, vec3(1., .96, .74), .2 + .6 * on), smoothstep(.12, .6, spin) * (.6 + .4 * on));
    float left = wait > .5 ? step(turn, full) : step(turn, 1. - full);
    band(c, turn * n, v, LIGHT, left, .9);
  }
  // The blow: the whole sign lights up once, and is gone.
  float area = kind == 1 ? in1 * step(abs(atan(dot(vAt, vec2(-head.y, head.x)), dot(vAt, head))), half2) : in1;
  if (blow > 0.) { put(c, vec3(1., .93, .8), area * (1. - blow) * .55); c.a *= 1. - blow; }
  c.a *= show;
  if (c.a < .004) discard;
  gl_FragColor = c;
}`;

export function signGrid(half: number, side: number): BufferGeometry {
  const geometry = new BufferGeometry();
  const flat = new Float32Array((side + 1) ** 2 * 2);
  const index = new Uint16Array(side * side * 6);
  for (let row = 0, i = 0; row <= side; row++)
    for (let col = 0; col <= side; col++) {
      flat[i++] = ((col / side) * 2 - 1) * half;
      flat[i++] = ((row / side) * 2 - 1) * half;
    }
  for (let row = 0, i = 0; row < side; row++)
    for (let col = 0; col < side; col++) {
      const k = row * (side + 1) + col;
      for (const v of [k, k + 1, k + side + 1, k + side + 1, k + 1, k + side + 2]) index[i++] = v;
    }
  geometry.setAttribute("flat2", new BufferAttribute(flat, 2));
  geometry.setAttribute("position", new BufferAttribute(new Float32Array((side + 1) ** 2 * 3), 3));
  geometry.setIndex(new BufferAttribute(index, 1));
  return geometry;
}

export function loadSignTexture(url: string, flipY: boolean): Texture {
  const texture = new TextureLoader().load(url);
  texture.flipY = flipY;
  texture.wrapS = flipY ? RepeatWrapping : ClampToEdgeWrapping;
  texture.anisotropy = 4;
  return texture;
}

interface LaidSign {
  mesh: Mesh<BufferGeometry, ShaderMaterial>;
  sign: Sign;
  at: { x: number; y: number };
  side: number;
  since: number;
}

export class SignDecals {
  hook: StageScene;
  clock: DungeonClock;
  still: () => boolean;
  laid = new Map<number, LaidSign>();
  art = loadSignTexture("/ui/signs.webp", false);
  runes = loadSignTexture("/ui/runes.png", true);
  shader = new Mesh(
    signGrid(1, 1),
    new ShaderMaterial({
      vertexShader: SIGN_VERTEX,
      fragmentShader: SIGN_FRAGMENT,
      transparent: true,
      depthWrite: false,
      toneMapped: false,
    }),
  );

  constructor(hook: StageScene, clock: DungeonClock, still: () => boolean) {
    this.hook = hook;
    this.clock = clock;
    this.still = still;
    this.shader.name = "sign-shader";
    this.shader.visible = false;
    hook.add(this.shader);
  }

  dispose(): void {
    this.clear();
    this.hook.remove(this.shader);
    this.shader.geometry.dispose();
    this.shader.material.dispose();
    this.art.dispose();
    this.runes.dispose();
  }

  get count(): number {
    return this.laid.size;
  }

  full(sign: Sign, now: number): number {
    const start = this.clock.local(sign.startedAt);
    const hit = this.clock.due(sign.hitAt);
    return isHeldSign(sign) && now >= hit
      ? sign.until
        ? Math.min(1, Math.max(0, (now - hit) / Math.max(1, this.clock.local(sign.until) - hit)))
        : 0
      : Math.min(1, Math.max(0, (now - start) / Math.max(1, hit - start)));
  }

  frame(signs: Map<number, Sign>, now: number): void {
    for (const [id, laid] of this.laid)
      if (!signs.has(id)) {
        this.drop(laid);
        this.laid.delete(id);
      }
    if (!signs.size) return;
    const still = this.still();
    for (const sign of signs.values()) {
      let laid = this.laid.get(sign.id);
      if (!laid) this.laid.set(sign.id, (laid = this.lay(sign, now)));
      laid.sign = sign;
      this.follow(laid);
      const uniforms = laid.mesh.material.uniforms;
      const hit = this.clock.due(sign.hitAt);
      const waits = sign.kind === "light" && now < hit;
      uniforms.full!.value = this.full(sign, now);
      uniforms.drift!.value = still ? 0 : (now - laid.since) / 1e3;
      uniforms.wait!.value = +!!waits;
      const blow = sign.blownAt < 1 / 0 ? Math.min(1, (now - sign.blownAt) / 650) : 0;
      uniforms.blow!.value = sign.cancelled || isHeldSign(sign) ? 0 : Math.max(blow, blow > 0 ? 1e-3 : 0);
      const pulse = waits && !still ? 0.7 + 0.3 * Math.sin(((now - laid.since) / 1e3) * Math.PI * 1.6) : 1;
      uniforms.show!.value =
        (still ? 1 : Math.min(1, (now - laid.since) / FADE_IN_MS)) * pulse * (sign.cancelled || isHeldSign(sign) ? 1 - blow : 1);
    }
  }

  lay(sign: Sign, now: number): LaidSign {
    const half = (sign.radius / UNIT) * (sign.kind === "light" ? 1.34 : 1) + MARGIN;
    const side = Math.min(48, Math.max(20, Math.round(half * (this.hook.quality === "phone" ? 1.5 : 2.25)) * 2));
    const camera = this.hook.camera.matrixWorld.elements;
    const flat = Math.hypot(camera[8]!, camera[10]!) || 1;
    const mesh = new Mesh(
      signGrid(half, side),
      new ShaderMaterial({
        vertexShader: SIGN_VERTEX,
        fragmentShader: SIGN_FRAGMENT,
        transparent: true,
        depthWrite: false,
        toneMapped: false,
        uniforms: {
          art: { value: this.art },
          runes: { value: this.runes },
          kind: { value: SIGN_KINDS[sign.kind] },
          R: { value: sign.radius / UNIT },
          full: { value: 0 },
          drift: { value: 0 },
          head: { value: new Vector2(Math.cos(sign.facing), Math.sin(sign.facing)) },
          half2: { value: sign.angle / 2 },
          show: { value: 0 },
          blow: { value: 0 },
          wait: { value: 0 },
          eye: { value: new Vector2(-camera[8]! / flat, camera[10]! / flat) },
        },
      }),
    );
    mesh.name = `sign-${sign.kind}`;
    mesh.renderOrder = SIGN_ORDER;
    mesh.frustumCulled = false;
    this.hook.add(mesh);
    return { mesh, sign, at: { x: NaN, y: NaN }, side, since: now };
  }

  follow(laid: LaidSign): void {
    const { sign, at } = laid;
    if (Math.abs(sign.x - at.x) < 2 && Math.abs(sign.y - at.y) < 2) return;
    at.x = sign.x;
    at.y = sign.y;
    const flat = laid.mesh.geometry.getAttribute("flat2");
    const position = laid.mesh.geometry.getAttribute("position");
    const heights = new Float32Array(position.count);
    for (let i = 0; i < position.count; i++)
      heights[i] = this.hook.groundHeight(sign.x + flat.getX(i) * UNIT, sign.y + flat.getY(i) * UNIT);
    const ground = flattenGround(heights, laid.side + 1, flat.getX(1) - flat.getX(0));
    for (let i = 0; i < position.count; i++)
      position.setXYZ(i, sign.x / UNIT + flat.getX(i), ground[i]! / UNIT, -sign.y / UNIT - flat.getY(i));
    position.needsUpdate = true;
  }

  drop(laid: LaidSign): void {
    this.hook.remove(laid.mesh);
    laid.mesh.geometry.dispose();
    laid.mesh.material.dispose();
  }

  clear(): void {
    for (const laid of this.laid.values()) this.drop(laid);
    this.laid.clear();
  }
}
