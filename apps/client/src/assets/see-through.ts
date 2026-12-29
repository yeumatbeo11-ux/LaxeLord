import { Vector3, type Camera, type Material, type WebGLProgramParametersWithUniforms } from "three";
import { FloorProbe } from "../engine/render/floor.js";
import type { Ground } from "../engine/types.js";

const FLOOR_POINTS = 16;
const SIDE = 2;
const STEP_UP = 1;
const NO_FLOOR = -1e3;

const uniforms = {
  seeMiddle: { value: new Vector3(0, 0, 1) },
  seeUp: { value: new Vector3(0, 1, 0) },
  seeFloor: { value: Array.from({ length: FLOOR_POINTS }, () => new Vector3()) },
  seeSheet: { value: 2 },
};

const LIFT = 1;
export const SEE_THROUGH_RADIUS = 2.6;
const UNITS = 25;
const probe = new FloorProbe(() => 0, 1);
const middle = new Float64Array(31);
const left = new Float64Array(31);
const right = new Float64Array(31);

function traceFloor(ground: Ground, person: Vector3, eye: Vector3, out: Vector3[] = uniforms.seeFloor.value): Vector3[] {
  const dx = eye.x - person.x;
  const dz = eye.z - person.z;
  const length = Math.hypot(dx, dz);
  const steps = middle.length;
  const step = length / (steps - 1);
  const ux = length && dx / length;
  const uz = length && dz / length;
  const serverX = (along: number, aside: number) => (person.x + ux * along - uz * aside) * UNITS;
  const serverY = (along: number, aside: number) => -(person.z + uz * along + ux * aside) * UNITS;
  probe.begin(ground, person.y * UNITS, step * UNITS);
  for (let i = 0; i < steps; i++) {
    const along = i * step;
    const height = probe.next(serverX(along, 0), serverY(along, 0));
    const found = height !== null;
    const mid = found ? height / UNITS - person.y : NO_FLOOR;
    middle[i] = mid;
    for (const [list, aside] of [
      [left, -2],
      [right, SIDE],
    ] as const) {
      const x = serverX(along, aside);
      const y = serverY(along, aside);
      const side = found ? ground(x, y) / UNITS - person.y : NO_FLOOR;
      list[i] = Math.abs(side - mid) <= (ground.walkable?.(x, y) === false ? STEP_UP : SIDE * 1.2) ? side : mid;
    }
  }
  const peak = (list: Float64Array, i: number) => Math.max(list[i]!, list[i - 1] ?? NO_FLOOR, list[i + 1] ?? NO_FLOOR);
  out.forEach((point, i) => point.set(peak(left, i * 2), peak(middle, i * 2), peak(right, i * 2)));
  return out;
}

const eyeAt = new Vector3();

export function aimSeeThrough(camera: Camera, person: Vector3, ground: Ground | undefined, sheet = 2): void {
  uniforms.seeSheet.value = sheet;
  const { seeMiddle, seeUp, seeFloor } = uniforms;
  if (ground) traceFloor(ground, person, eyeAt.setFromMatrixPosition(camera.matrixWorld));
  else for (const point of seeFloor.value) point.setScalar(0);
  seeMiddle.value.copy(person).setY(person.y + LIFT).applyMatrix4(camera.matrixWorldInverse);
  seeUp.value.set(0, 1, 0).transformDirection(camera.matrixWorldInverse);
}

const SEEN_VERTEX = `#include <project_vertex>
vSeen = mvPosition.xyz;`;

const SEEN_FRAGMENT = `
{
  float away = -vSeen.z, far = -seeMiddle.z;
  vec2 beside = vSeen.xy * (far / max(away, 0.01)) - seeMiddle.xy;
  float open = (1. - smoothstep(${(SEE_THROUGH_RADIUS * 0.55).toFixed(2)}, ${SEE_THROUGH_RADIUS.toFixed(2)}, length(beside * vec2(1., .8)))) * smoothstep(1.2, 2.4, far - away);
  open *= smoothstep(-1.1, -.75, beside.y);                         // below his feet it hides nothing of him: stairs, a deck he comes down from
  open = max(open, 1. - smoothstep(.8, 2., away));
  #ifdef SEE_SHEET
    open = max(open, (1. - smoothstep(.4 * seeSheet, seeSheet, away)) * smoothstep(1.2, 2.4, far - away));
  #endif
  #ifdef SEE_SHEET
    open = max(open, (1. - smoothstep(.4 * seeSheet, seeSheet, away)) * smoothstep(1.2, 2.4, far - away));
  #endif
  if (far > 0. && open > 0.) {                                       // the floor stays
    vec3 off = vSeen - seeMiddle, way = seeUp * dot(seeMiddle, seeUp) - seeMiddle, side = cross(way, seeUp);
    float high = dot(off, seeUp), k = clamp(dot(off, way) / max(dot(way, way), .01), 0., 1.) * 15., beside2 = clamp(dot(off, side) / max(length(side), .01) / ${SIDE.toFixed(1)}, -1., 1.);
    int i = int(min(k, 15. - 1.));
    vec3 f0 = seeFloor[i], f1 = seeFloor[i + 1], f = mix(max(f0, f1), mix(f0, f1, k - float(i)), step(vec3(-500.), min(f0, f1)));
    open *= smoothstep(.3, .8, high + ${LIFT.toFixed(1)} - max(0., mix(f.y, beside2 < 0. ? f.x : f.z, abs(beside2))));
  }
  if (far > 0. && open > 0.) {
    #ifdef SEE_BLEND
      diffuseColor.a *= 1. - open;
    #else
      ivec2 p = ivec2(gl_FragCoord.xy) & 3;                          // ordered pattern of 4 x 4 points
      int m = p.x ^ p.y;
      float point = float(((m & 1) << 3) | ((p.y & 1) << 2) | (m & 2) | ((p.y & 2) >> 1)) / 16.;
      if (open * .95 > point + .02) discard;
    #endif
  }
}`;

function patchShader(shader: WebGLProgramParametersWithUniforms, blend = false, sheet = false): void {
  Object.assign(shader.uniforms, uniforms);
  shader.vertexShader = shader.vertexShader
    .replace(
      "#include <common>",
      `#include <common>
varying vec3 vSeen;`,
    )
    .replace("#include <project_vertex>", SEEN_VERTEX);
  shader.fragmentShader = shader.fragmentShader
    .replace(
      "#include <common>",
      `#include <common>
${blend ? `#define SEE_BLEND
` : ""}${sheet ? `#define SEE_SHEET
` : ""}varying vec3 vSeen;
uniform vec3 seeMiddle;
uniform vec3 seeUp;
uniform vec3 seeFloor[${FLOOR_POINTS}];
uniform float seeSheet;`,
    )
    .replace("#include <alphatest_fragment>", `#include <alphatest_fragment>${SEEN_FRAGMENT}`);
}

export function seeThrough<M extends Material>(material: M): M {
  const { onBeforeCompile, customProgramCacheKey } = material;
  const baseKey = customProgramCacheKey.call(material);
  const blend = material.transparent && !material.depthWrite;
  const sheet = material.alphaTest > 0.1;
  material.onBeforeCompile = (shader, renderer) => {
    onBeforeCompile.call(material, shader, renderer);
    patchShader(shader, blend, sheet);
  };
  material.customProgramCacheKey = () => `${baseKey} see-through${blend ? " blend" : ""}${sheet ? " sheet" : ""}`;
  return material;
}
