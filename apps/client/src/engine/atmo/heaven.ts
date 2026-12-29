import { AdditiveBlending, BufferGeometry, Float32BufferAttribute, Mesh, ShaderMaterial } from "three";
import type { Color } from "three";
import { SHARED_UNIFORMS } from "./patches.js";

export class Heaven {
  mesh: Mesh<BufferGeometry, ShaderMaterial>;
  own = { stars: { value: 0 }, isSun: { value: 1 }, disc: { value: null as Color | null } };

  constructor() {
    const geometry = new BufferGeometry();
    geometry.setAttribute(`position`, new Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
    this.mesh = new Mesh(
      geometry,
      new ShaderMaterial({
        transparent: true,
        depthWrite: false,
        blending: AdditiveBlending,
        toneMapped: false,
        uniforms: { ...this.own, sunDir: SHARED_UNIFORMS.atSunDir, cam: SHARED_UNIFORMS.atCam, time: SHARED_UNIFORMS.atTime },
        vertexShader: `varying vec3 way; uniform mat4 cam; void main() { way = mat3(cam) * vec3(position.x / projectionMatrix[0][0], position.y / projectionMatrix[1][1], -1.); gl_Position = vec4(position.xy, .999999, 1.); }`,
        fragmentShader: `
varying vec3 way; uniform vec3 sunDir; uniform float stars; uniform float isSun; uniform float time; uniform vec3 disc;
float hash(vec3 p) { p = fract(p * .3183099 + .1); p *= 17.; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
void main() {
  vec3 v = normalize(way), c = vec3(0.); float a = dot(v, sunDir), ang = acos(clamp(a, -1., 1.));
  if (isSun > .5) c += disc * (smoothstep(.042, .034, ang) * 9. + exp(-ang * 14.) * 1.1 + exp(-ang * 4.) * .28);
  else {
    float m = smoothstep(.040, .036, ang); vec3 side = normalize(cross(sunDir, vec3(0., 1., 0.))), high = cross(side, sunDir); vec2 q = vec2(dot(v, side), dot(v, high)) / .04;
    float spots = .82 + .18 * sin(q.x * 3.1 + 1.) * sin(q.y * 2.7 + q.x) - .12 * smoothstep(.45, .2, length(q - vec2(-.25, .3)));
    c += vec3(.86, .92, 1.) * (m * spots * 1.7 + exp(-ang * 16.) * .30 + exp(-ang * 4.) * .055);
  }
  if (stars > 0. && v.y > -.05) {
    vec3 p = v * 150., cell = floor(p); float h = hash(cell);
    if (h > .992) { vec3 at = cell + .5 + .3 * (vec3(hash(cell + 3.), hash(cell + 7.), hash(cell + 11.)) - .5); float d = length(p - at); c += mix(vec3(.7, .8, 1.), vec3(1., .86, .7), hash(cell + 19.)) * smoothstep(.34, .0, d) * (.35 + 1.9 * pow(hash(cell + 5.), 3.)) * (.75 + .25 * sin(time * 2.5 + h * 9000.)) * stars * smoothstep(-.02, .25, v.y); }
  }
  gl_FragColor = vec4(c, 1.);
}`,
      }),
    );
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = -80;
  }

  update(disc: Color, stars: number, isSun: number): void {
    this.own.disc.value = disc;
    this.own.stars.value = stars;
    this.own.isSun.value = isSun;
  }
}
