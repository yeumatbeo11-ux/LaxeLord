import { MAPFX_FLAGS } from '../app/mapfx-format.js';

const on = (flag: number): string => `((flags & ${flag}) != 0)`;

export const COMMON = `
uniform highp sampler2D things; uniform highp sampler2D curves; uniform float now; uniform float pace; uniform vec2 dayNight;
vec4 thing(int i, int k) { return texelFetch(things, ivec2((i % 100) * 10 + k, i / 100), 0); }
vec4 curve(float row, float phase) { float x = clamp(phase, 0., 1.) * 63.; int a = min(int(x), 62); return mix(texelFetch(curves, ivec2(a, int(row)), 0), texelFetch(curves, ivec2(a + 1, int(row)), 0), x - float(a)); }
float at(float period) { return period > 0. ? fract(now * pace / period) : 0.; }
vec3 turn(vec4 q, vec3 v) { q = normalize(q); return v + 2. * cross(q.xyz, cross(q.xyz, v) + q.w * v); }
`;

export const MAPFX_VERTEX = `
${COMMON}
uniform float sheetWidth; uniform vec4 switches[96]; uniform vec2 quiet;
in vec4 col; in float of;
out vec4 vUv; out vec4 vTint; flat out vec4 vA; flat out vec4 vB; flat out int vFlags; flat out float vTwo; out vec2 vHeld;
#include <fog_pars_vertex>
vec2 place(vec2 uv, vec4 move, vec4 size) { vec2 p = size.xy * (uv + move.xy) - .5; float c = cos(move.z), s = -sin(move.z); return vec2(c * p.x - s * p.y, s * p.x + c * p.y) + .5; }
void main() {
  int i = int(of + .5);
  vec4 P = thing(i, 0), V = thing(i, 1), G = thing(i, 2), rows = thing(i, 4), periods = thing(i, 5), extra = thing(i, 6), last = thing(i, 7), two = thing(i, 9);
  int flags = int(P.w + .5);
  int number = (flags >> 11) & 255; vec4 pair = switches[number >> 1]; vec2 lit = (number & 1) == 0 ? pair.xy : pair.zw;      // how much it burns (above 1: it flares up), how golden
  if ${on(MAPFX_FLAGS.unlit)} lit = vec2(1. - min(lit.x, 1.), 0.);
  float show = (${on(MAPFX_FLAGS.day)} ? dayNight.x : ${on(MAPFX_FLAGS.night)} ? dayNight.y : 1.) * (${on(MAPFX_FLAGS.particle)} ? min(lit.x, 1.) : lit.x);
  vec3 centre = P.xyz, p = position; float life = at(periods.x);
  if ${on(MAPFX_FLAGS.particle)} {
    float age = fract(now / periods.w + V.w) * periods.w, size = extra.x;
    if (age > G.w) show = 0.;
    if (extra.y > 0.) size *= min(1., age / extra.y);
    if (extra.z > 0.) size *= clamp((G.w - age) / extra.z, 0., 1.);
    centre += V.xyz * age + G.xyz * age * age * .5;
    if (rows.w < 0.) life = age / G.w;
    p *= size * (lit.x < 1. ? .4 + .6 * lit.x : 1. + .6 * (lit.x - 1.));           // a flame sinks into its bowl, or leaps up
    float a = last.x + extra.w * age, c = cos(a), s = sin(a);
    if ${on(MAPFX_FLAGS.face)} p.xy = vec2(c * p.x - s * p.y, s * p.x + c * p.y); else p.xz = vec2(c * p.x - s * p.z, s * p.x + c * p.z);
  } else if (rows.w >= 0.) {
    vec4 shift = curve(rows.w, at(periods.w));
    centre += shift.xyz; p = turn(curve(rows.w + 1., at(periods.w)), p) * shift.w;
  }
  vec3 back = vec3(viewMatrix[0][2], viewMatrix[1][2], viewMatrix[2][2]);
  if ${on(MAPFX_FLAGS.face)} p = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]) * p.x + vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]) * p.y + back * p.z;
  else if ${on(MAPFX_FLAGS.upright)} { vec3 axis = mat3(modelMatrix) * V.xyz, x = normalize(cross(axis, back) + vec3(1e-5, 0., 0.)); p = x * p.x + axis * p.y + cross(x, axis) * p.z; }
  vec4 tint = curve(rows.x, life);
  bool gone = tint.a * show <= .002;                    // of the whole thing, never of one corner: a soft rim has corners without light
  vTint = tint * col; vTint.a *= show; vTint.rgb *= mix(vec3(1.), vec3(1., 1.42, 1.7), lit.y);
  vUv = vec4(place(uv, curve(rows.y, at(periods.y)), curve(rows.z, at(periods.z))), 0., 0.);
  vA = thing(i, 3); vB = thing(i, 8); vFlags = flags; vTwo = vB.z > 0. ? two.w : 0.;
  if (vTwo > 0.) vUv.zw = place(uv, curve(two.x, at(two.z)), curve(two.y, at(two.z)));
  if (last.y > 1.) {                                   // frames side by side, each with a rim of one pixel
    float cell = (vA.z * sheetWidth + 1.) / last.y, k = floor(fract(now / last.z) * last.y);
    vA.x += (k * cell + 1.) / sheetWidth; vA.z = (cell - 3.) / sheetWidth;
  }
  // the land behind a gate does not lie at the origin (features/onward)
  centre = (modelMatrix * vec4(centre, 1.)).xyz;
  if ((flags & ${MAPFX_FLAGS.face | MAPFX_FLAGS.upright}) == 0) p = mat3(modelMatrix) * p;
  // how much of a fire's glow "Reimagined" keeps: nothing within three tiles of the camera, and the less the more of the screen it covers
  float off = length((viewMatrix * vec4(centre, 1.)).xyz), wide = length(p) * projectionMatrix[1][1] / max(off, .1);
  bool flame = ${on(MAPFX_FLAGS.particle)};                    // the flame itself keeps more than the halo round it, or it goes pale
  vHeld = ${on(MAPFX_FLAGS.laid)} ? vec2(1.) : vec2(smoothstep(3., flame ? 6. : 8., off) * min(1., (flame ? 1.6 : .8) / max(wide, .01)), smoothstep(1.5, 3., off));      // y: the normal look, only for a camera that is right in the fire
  if (number == int(quiet.x + .5)) vHeld.x *= flame ? sqrt(quiet.y) : quiet.y;
  vec4 mvPosition = viewMatrix * vec4(centre + p, 1.);
  if ${on(MAPFX_FLAGS.near)} vTint.a *= smoothstep(1.5, 6., length(mvPosition.xyz));      // one can walk through it with the camera
  gl_Position = gone ? vec4(2., 2., 2., 1.) : projectionMatrix * mvPosition;
  if (${on(MAPFX_FLAGS.laid)} && !gone) { vec4 nearer = projectionMatrix * vec4(mvPosition.xyz * (1. - .03 / max(length(mvPosition.xyz), 1.) - .002), 1.); gl_Position.z = nearer.z / nearer.w * gl_Position.w; }
  #include <fog_vertex>
}`;

export const MAPFX_FRAGMENT = `
precision highp float;
uniform sampler2D sheet;
in vec4 vUv; in vec4 vTint; flat in vec4 vA; flat in vec4 vB; flat in int vFlags; flat in float vTwo; in vec2 vHeld;
out vec4 color;
#include <fog_pars_fragment>
vec2 wrap(vec2 uv, bool u, bool v) { return vec2(u ? fract(uv.x) : clamp(uv.x, 0., 1.), v ? fract(uv.y) : clamp(uv.y, 0., 1.)); }
void main() {
  int flags = vFlags;
  vec4 a = textureLod(sheet, vA.xy + wrap(vUv.xy, ${on(MAPFX_FLAGS.wrapU)}, ${on(MAPFX_FLAGS.wrapV)}) * vA.zw, 0.);
  if (vTwo > 0.) { vec4 b = textureLod(sheet, vB.xy + wrap(vUv.zw, ${on(MAPFX_FLAGS.wrapU2)}, ${on(MAPFX_FLAGS.wrapV2)}) * vB.zw, 0.); a.rgb = min(a.rgb * b.rgb * vTwo, 1.); if (vTwo < 1.5) a.a *= b.a; }
  float alpha = (${on(MAPFX_FLAGS.whole)} ? 1. : a.a) * vTint.a;
  vec3 rgb = a.rgb * vTint.rgb; bool add = ${on(MAPFX_FLAGS.add)};
  #ifdef USE_FOG
    float f = smoothstep(fogNear, fogFar, vFogDepth);
    if (add) alpha *= 1. - f; else rgb = mix(rgb, fogColor, f);
  #endif
  #ifndef MULTIPLIES
    bool linear = linearToOutputTexel(vec4(.5)).r < .6, fire = add && ((flags >> 11) & 255) > 0;
    if (fire) alpha *= linear ? vHeld.x : vHeld.y;
    if (linear) {                                        // "Reimagined" draws into a linear picture and has real lamps at the fires: less is added there
      if (${on(MAPFX_FLAGS.laid)}) alpha *= .3;
      else if (fire && !${on(MAPFX_FLAGS.particle)} && !${on(MAPFX_FLAGS.unlit)}) alpha *= pow(clamp(max(rgb.r, max(rgb.g, rgb.b)) * alpha, 0., 1.), 1.2);   // the glow round a fire with a number is painted for display colours: in linear ones its thin edge would make it a ball
    }
  #endif
  if (${on(MAPFX_FLAGS.laid)} && !gl_FrontFacing) alpha = 0.;      // with the camera inside a wall the light on its front would hang in the air
  color = vec4(rgb * alpha, add ? 0. : alpha);         // premultiplied: adding and mixing in one draw call
}`;

export const SOLID_CHUNKS = {
  head: `#include <common>
${COMMON}
attribute vec4 col; attribute float of; attribute float morph;
varying vec4 vSolid; varying vec2 vPlace; flat varying vec4 vRect; flat varying float vWrap;
vec4 solidTurn; vec4 solidShift; vec3 solidCentre; float solidShow;`,
  normal: `
int thingAt = int(of + .5); vec4 thingP = thing(thingAt, 0), thingRows = thing(thingAt, 4), thingPeriods = thing(thingAt, 5); int flags = int(thingP.w + .5);
solidShow = ${on(MAPFX_FLAGS.day)} ? dayNight.x : ${on(MAPFX_FLAGS.night)} ? dayNight.y : 1.;
solidCentre = thingP.xyz; solidShift = vec4(0., 0., 0., 1.); solidTurn = vec4(0., 0., 0., 1.);
if (thingRows.w >= 0.) { solidShift = curve(thingRows.w, at(thingPeriods.w)); solidTurn = curve(thingRows.w + 1., at(thingPeriods.w)); }
vec3 objectNormal = turn(solidTurn, normal);
vSolid = vec4(pow(col.rgb, vec3(2.2)), col.a); vPlace = uv; vRect = thing(thingAt, 3); vWrap = ${on(MAPFX_FLAGS.wrapU)} ? 1. : 0.;`,
  position: `
vec3 transformed = position;
if (morph >= 0.) transformed += curve(morph, at(thingPeriods.x)).xyz;
transformed = solidCentre + solidShift.xyz + turn(solidTurn, transformed) * solidShift.w * step(.5, solidShow);`,
  fragmentHead: `#include <common>
uniform sampler2D sheet; varying vec4 vSolid; varying vec2 vPlace; flat varying vec4 vRect; flat varying float vWrap;`,
  map: `
diffuseColor *= textureLod(sheet, vRect.xy + (vWrap > .5 ? fract(vPlace) : clamp(vPlace, 0., 1.)) * vRect.zw, 0.) * vSolid;`,
};
