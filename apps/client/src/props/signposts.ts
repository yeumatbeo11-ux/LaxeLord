import '../styles/play/signposts.css';

import { Vector3, type PerspectiveCamera } from 'three';
import { unscale } from '../ui/size.js';
import { dataText, namespace } from '../i18n/i18n.js';
import { gateTexts, wayTexts } from '../data/gate-texts.js';
import type { FxScene } from '../fx/types.js';

type Arm = [number, number, number, number, number, number];
type Post = Arm[];

const POSTS: Record<number, Post[]> = {
  40001: [
    [[10700, 16819.8, 8541.1, 2763, 0, 0], [10701, 16818, 8542.2, 2751, 2.27, 1], [10702, 16817.7, 8545.4, 2741, -2.18, 2]],
    [[10703, 13769.1, 14336.6, 2707, 2.32, 0], [10704, 13773, 14334, 2694.9, 0.59, 1], [10700, 13768.3, 14335.9, 2685, -1.64, 2]],
    [[10703, 5943.9, 13494.4, 2338, 2.18, 0], [10705, 5941.4, 13495.4, 2326, -2.65, 1], [10706, 5940.6, 13499.2, 2316, -0.26, 2]],
    [[10701, 16608.4, 6826.7, 2710, 1.48, 0], [10707, 16606.9, 6831.8, 2698, -0.65, 1], [10702, 16602.5, 6830.8, 2688, -2.36, 2]],
    [[10708, 5906.1, 3543, 2394, 0, 0], [10709, 5907.9, 3541.3, 2382.7, -2.05, 1], [10710, 5908.6, 3543.4, 2373, 1.54, 2]],
  ],
  40002: [
    [[10711, 3471.5, 8472.5, 608, 3.14, 1], [10712, 3473.1, 8478, 597, 0.87, 1], [10713, 3470.9, 8474.3, 586, -0.86, 1]],
    [[10714, 13058, 6903.1, 1132, -0.07, 1], [10713, 13057.9, 6899.2, 1121, -2.16, 1], [10712, 13058.2, 6901.4, 1109, 2.06, 1]],
    [[10715, 20972.5, 8217.5, 2026, 2.78, 1], [10716, 20973, 8212.3, 2015, 1.05, 1], [10714, 20967.5, 8211.5, 2005, -1.75, 1]],
    [[10717, 10585.7, 20759, 687, 0, 1], [10718, 10587.2, 20758.5, 676, 1.57, 1], [10719, 10584.7, 20757.4, 665, 3.14, 1], [10720, 10581.8, 20758.2, 654, -1.57, 1]],
  ],
  40003: [
    [[10721, 14757.7, 2873.3, 743, -1.71, 1], [10722, 14754, 2872.5, 731, 2.37, 1], [10723, 14755.9, 2872.1, 719, 0.77, 1]],
    [[10724, 15172.2, 13694.5, 843, 0.84, 1], [10725, 15168.9, 13698.5, 832, -3.14, 1], [10723, 15171.4, 13692.8, 821, -1.77, 1]],
    [[10729, 11147.8, 19853.1, 899, 0.86, 1], [10730, 11144.2, 19858.6, 888, 2.78, 1], [10725, 11141.5, 19852.5, 877, -1.75, 1]],
    [[10729, 9715.2, 14652, 986, 1.31, 1], [10725, 9712.8, 14650.9, 975, -2.93, 1], [10728, 9716, 14656.6, 963, -0.68, 1]],
    [[10729, 9403.1, 12187, 929, 1.57, 1], [10727, 9405.4, 12188.6, 918, -1.57, 1]],
    [[10724, 17579.8, 19265.1, 670, 0.37, 1], [10728, 17579.1, 19263.6, 659, -2.79, 1]],
    [[10726, 20030.9, 9570.4, 793, 0.51, 1], [10727, 20032.9, 9570.1, 782, -1.55, 1], [10728, 20027.2, 9567.5, 771, 3.14, 1]],
  ],
  40006: [
    [[10731, 7062.6, 9936.3, 164.6, -1.57, 3], [10732, 7062.1, 9936.1, 157.6, 0, 4], [10733, 7062.7, 9935.8, 151.6, 3.14, 4], [10735, 7061.9, 9936.4, 145.6, 1.57, 5]],
    [[10735, 7098.7, 11313.6, 158.3, 0, 4], [10731, 7099.4, 11313.5, 148.5, -1.57, 4]],
    [[10736, 9890.9, 6946, 163.6, 0, 4], [10731, 9890.4, 6947, 156.6, 3.14, 4], [10737, 9890, 6946.7, 151.6, -1.57, 4], [10734, 9889.5, 6946.9, 145.6, 1.57, 4]],
    [[10736, 7071.9, 3864.6, 165.4, 0, 4], [10733, 7069.4, 3863.9, 160, 3.14, 4], [10738, 7069.7, 3864, 153.4, -1.57, 4], [10731, 7070.8, 3864.2, 147, 1.57, 4]],
    [[10731, 3650.8, 6718.6, 159, 0, 4], [10733, 3650.6, 6718.4, 151, 3.14, 4], [10738, 3651.7, 6719, 146, -1.57, 4], [10734, 3650.6, 6718.4, 139, 1.57, 4]],
  ],
};

const ARM_SHAPES: [number, number, number][] = [[-16, 33, 6], [-15, 29, 5.4], [-15, 24, 4.6], [-1, 49, 6.6], [-1, 42, 5.8], [-1, 36, 5]];

interface Aim {
  post: Post;
  arm: Arm;
  distance: number;
}

interface Ray {
  origin: { x: number; y: number; z: number };
  dir: { x: number; y: number; z: number };
}

function aimAt(ray: Ray, mapId: number, slope: number, reach: number): Aim | null {
  const { origin, dir } = ray;
  let best: Aim | null = null;
  let bestMiss = Infinity;
  for (const post of POSTS[mapId] ?? []) {
    const [, px, py] = post[0]!;
    if (Math.hypot(px - origin.x, py - origin.y) > reach + 60) continue;
    for (const arm of post) {
      const [, x, y, z, heading, shape] = arm;
      const [from, to, radius] = ARM_SHAPES[shape]!;
      const ax = Math.cos(heading);
      const ay = Math.sin(heading);
      const ox = origin.x - x;
      const oy = origin.y - y;
      const oz = origin.z - z;
      const b = dir.x * ax + dir.y * ay;
      const d = dir.x * ox + dir.y * oy + dir.z * oz;
      const e = ax * ox + ay * oy;
      const det = 1 - b * b;
      const s = Math.min(to, Math.max(from, det < 1e-6 ? 0 : (e - b * d) / det));
      const t = b * s - d;
      if (t <= 0 || t > reach) continue;
      const miss = Math.max(0, Math.hypot(ox + t * dir.x - s * ax, oy + t * dir.y - s * ay, oz + t * dir.z) - radius);
      if (miss > slope * t || miss > bestMiss || (miss === bestMiss && best && t > best.distance)) continue;
      bestMiss = miss;
      best = { post, arm, distance: t };
    }
  }
  return best;
}

const signText = namespace('signposts', {
  tower: 'Abandoned Watchtower',
  beachEast: 'Eastern Sunny Beach',
  beachWest: 'Western Sunny Beach',
  marsh: 'Chilly Marsh',
  ruins: 'Ruins of the Wind',
  wraiths: 'Skeleton Wraith Grounds',
  altar: 'Altar of Death',
  oldHarbor: 'Abandoned Harbor',
  hill: 'Sunlit Hill',
  gardener: "Gardener's Grove",
  parade: 'Parade Ground',
});
const gateText = namespace('gates', gateTexts);
const guideText = namespace('guide', wayTexts);
const label = (key: string, fallback: string) => (): string => dataText(key, fallback);
const own = (key: Parameters<typeof signText>[0]) => (): string => signText(key);
const wayTo = (map: () => string) => (): string => guideText('wayTo', { map: map() });
const mioden = label('map.40006', 'Mioden');
const dungeonEntrance = label('area.40002.1', 'Dungeon Entrance');
const gateTitle = (): string => gateText('title');

const DESTINATIONS: Record<number, () => string> = {
  10700: label('area.40001.6', 'Emerald Harbor'),
  10701: label('area.40001.0', 'Northern Elf Woods'),
  10702: label('area.40001.4', 'Southern Elf Woods'),
  10703: label('area.40001.1', 'Forgotten Village'),
  10704: own('tower'),
  10705: gateTitle,
  10706: label('area.40001.2', 'Explorer Outpost'),
  10707: own('beachEast'),
  10708: label('area.40001.5', 'Secret Outpost'),
  10709: own('beachWest'),
  10710: own('marsh'),
  10711: label('area.40002.4', 'Wind Forest Harbor'),
  10712: gateTitle,
  10713: own('ruins'),
  10714: label('area.40002.7', 'Ghost Road'),
  10715: own('wraiths'),
  10716: own('altar'),
  10717: mioden,
  10718: dungeonEntrance,
  10719: label('area.40002.0', 'Wind Forest Beach'),
  10720: own('oldHarbor'),
  10721: mioden,
  10722: dungeonEntrance,
  10723: label('area.40003.6', 'Undiscovered Ruins'),
  10724: own('hill'),
  10725: label('area.40003.2', 'Maple Village'),
  10726: own('gardener'),
  10727: label('area.40003.7', 'Treeshade Village'),
  10728: label('area.40003.3', 'Sealed Hills'),
  10729: label('area.40003.1', 'Autumn Glow Harbor'),
  10730: label('area.40003.0', 'Twilight Maple Region'),
  10731: label('area.40006.0', 'Central Plaza'),
  10732: wayTo(label('map.40003', 'Twilight Forest')),
  10733: label('area.40006.4', 'West Harbor'),
  10734: label('area.40006.3', 'Great Mansion'),
  10735: own('parade'),
  10736: label('area.40006.1', 'Library'),
  10737: wayTo(label('map.40002', 'Wind Forest')),
  10738: label('area.40006.2', 'Cathedral'),
};

const REACH = 1500;
const MOUSE_PX = 2;
const FINGER_PX = 22;
const LOOK_MS = 50;
const READ_MS = 6e3;
const ABOVE = 16;

export type PickResult =
  | { t: 'entity' | 'thing' }
  | { t: 'ground'; x: number; y: number }
  | { t: string; x?: number; y?: number };

export interface SignScene extends FxScene {
  camera: PerspectiveCamera;
  unitsPerSceneUnit: number;
  onFrame(callback: (dt: number, now: number) => void): () => void;
  toScene(at: { x: number; y: number; z: number }, out: Vector3): Vector3;
}

export class Signposts {
  o: { canvas: HTMLCanvasElement; scene: SignScene; pick: (x: number, y: number) => PickResult };
  el = document.createElement('div');
  map = 0;
  mouse: { x: number; y: number } | null = null;
  byFinger = false;
  read: { aim: Aim; until: number } | null = null;
  looked = -Infinity;
  said = '';
  off = new AbortController();
  v = new Vector3();
  offFrame: () => void;

  constructor(options: { canvas: HTMLCanvasElement; scene: FxScene; pick: (x: number, y: number) => PickResult }) {
    this.o = options as Signposts['o'];
    const { canvas } = options;
    const { signal } = this.off;
    const forget = (): void => {
      this.mouse = null;
    };
    this.el.className = 'sg-tip';
    this.el.hidden = true;
    this.el.setAttribute('role', 'status');
    canvas.after(this.el);
    const moved = (event: PointerEvent): void => {
      if (event.pointerType !== 'mouse' || event.buttons) {
        forget();
        return;
      }
      const box = canvas.getBoundingClientRect();
      this.mouse = { x: event.clientX - box.left, y: event.clientY - box.top };
    };
    canvas.addEventListener(
      'pointerdown',
      (event) => {
        this.byFinger = event.pointerType !== 'mouse';
        forget();
      },
      { signal, capture: true },
    );
    canvas.addEventListener('pointermove', moved, { signal });
    canvas.addEventListener('pointerup', moved, { signal });
    for (const name of ['pointerleave', 'pointercancel']) canvas.addEventListener(name, forget, { signal });
    this.offFrame = this.o.scene.onFrame((_dt, now) => this.frame(now));
  }

  enter(mapId?: number): void {
    this.map = mapId ?? 0;
    this.read = null;
    this.say([]);
  }

  tap(x: number, y: number, now = performance.now()): boolean {
    const last = this.read;
    this.read = null;
    if (!this.byFinger) return false;
    const aim = this.at(x, y, FINGER_PX);
    if (!aim || aim.post === last?.aim.post) {
      this.say([]);
      return false;
    }
    this.read = { aim, until: now + READ_MS };
    this.say(aim.post.map(([id]) => id));
    this.over(aim);
    return true;
  }

  frame(now: number): void {
    if (this.read) {
      if (now > this.read.until || !this.over(this.read.aim)) {
        this.read = null;
        this.say([]);
      }
      return;
    }
    if (!this.mouse) {
      this.say([]);
      return;
    }
    if (now - this.looked < LOOK_MS && now >= this.looked) return;
    this.looked = now;
    const { x, y } = this.mouse;
    const aim = this.at(x, y, MOUSE_PX);
    this.say(aim ? [aim.arm[0]] : []);
    if (aim) this.place(x, y - 14);
  }

  at(x: number, y: number, px: number): Aim | null {
    if (!this.map) return null;
    const { camera } = this.o.scene;
    const { clientWidth: width, clientHeight: height } = this.o.canvas;
    const units = this.o.scene.unitsPerSceneUnit;
    const eye = camera.position;
    const dir = this.v.set((x / width) * 2 - 1, 1 - (y / height) * 2, 0.5).unproject(camera).sub(eye).normalize();
    const ray: Ray = {
      origin: { x: eye.x * units, y: -eye.z * units, z: eye.y * units },
      dir: { x: dir.x, y: -dir.z, z: dir.y },
    };
    const aim = aimAt(ray, this.map, ((2 * Math.tan((camera.fov * Math.PI) / 360)) / height) * px, REACH);
    if (!aim) return null;
    const hit = this.o.pick(x, y);
    return hit.t === 'entity' ||
      hit.t === 'thing' ||
      (hit.t === 'ground' &&
        Math.hypot(hit.x! - ray.origin.x, hit.y! - ray.origin.y) <
          Math.hypot(aim.arm[1] - ray.origin.x, aim.arm[2] - ray.origin.y) - 60)
      ? null
      : aim;
  }

  over({ post }: Aim): boolean {
    const [, x, y, z] = post[0]!;
    const { camera } = this.o.scene;
    const { clientWidth: width, clientHeight: height } = this.o.canvas;
    const at = this.o.scene.toScene({ x, y, z: z + ABOVE }, this.v);
    const far = at.distanceTo(camera.position) * this.o.scene.unitsPerSceneUnit;
    at.project(camera);
    if (far > REACH * 1.2 || at.z > 1 || Math.abs(at.x) > 1 || Math.abs(at.y) > 1) return false;
    this.place(((at.x + 1) / 2) * width, ((1 - at.y) / 2) * height);
    return true;
  }

  say(ids: number[]): void {
    const lines = ids.flatMap((id) => DESTINATIONS[id]?.() ?? []);
    const text = lines.join('\n');
    if (text === this.said) return;
    this.said = text;
    this.el.hidden = !lines.length;
    this.el.replaceChildren(...lines.map((line) => Object.assign(document.createElement('span'), { textContent: line })));
  }

  place(x: number, y: number): void {
    const { el } = this;
    const width = unscale(this.o.canvas.clientWidth);
    const halfWidth = el.offsetWidth / 2 + 6;
    const height = el.offsetHeight + 6;
    el.style.transform = `translate(${Math.round(Math.min(Math.max(halfWidth, width - halfWidth), Math.max(halfWidth, unscale(x))))}px, ${Math.round(Math.max(height, unscale(y)))}px) translate(-50%, -100%)`;
  }

  dispose(): void {
    this.off.abort();
    this.offFrame();
    this.el.remove();
  }
}
