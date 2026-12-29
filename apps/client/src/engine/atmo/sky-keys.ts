import { Color, Vector3 } from "three";

type SkyKey = (number | string)[];

const SKY_KEYS: SkyKey[] = [
  [0, `#9db8ff`, 0.62, `#5f7cc8`, 0.3, `#2c3560`, 0.22, `#0a1230`, `#1b2a55`, `#16234a`, `#2a3b6c`, `#141f45`, `#101a38`, 0, 1, 1.16, 0.92, 0.12, 0.1, 0.85],
  [4.6, `#9db8ff`, 0.52, `#5f7cc8`, 0.3, `#2c3560`, 0.22, `#0c1536`, `#26335f`, `#1c2a54`, `#33426f`, `#18244c`, `#1a2244`, 0.1, 0.9, 1.16, 0.92, 0.2, 0.1, 0.85],
  [5.7, `#ff9a66`, 0.3, `#8f8fce`, 0.46, `#5a4a66`, 0.3, `#3a4a86`, `#e0a08c`, `#a98aa0`, `#ffb08a`, `#6f7cb4`, `#c0a0b8`, 0.7, 0.25, 1.1, 1, 0.3, 0.25, 0.75],
  [6.8, `#ffb070`, 2.7, `#a4b4e8`, 0.46, `#8a6a5a`, 0.3, `#5a7cc4`, `#ffcfa0`, `#cfae9c`, `#ffcf9a`, `#b0b8dc`, `#ffe0cc`, 0.55, 0, 1.09, 1.12, 0.168, 0.42, 0.65],
  [8.5, `#ffd9a4`, 2.3, `#b8ccf4`, 0.5, `#a08a68`, 0.34, `#5a8ae0`, `#cfe0f4`, `#a8c4ea`, `#ffe4bc`, `#f0f2ff`, `#ffffff`, 0, 0, 1.07, 1.12, 0.07, 0.26, 0.45],
  [12, `#ffedcc`, 1.85, `#c0d4fa`, 0.58, `#b09c74`, 0.4, `#4f86ea`, `#bcd8f8`, `#88b0ee`, `#cfe2fa`, `#ffffff`, `#ffffff`, 0, 0, 1.05, 1.12, 0.021, 0.12, 0.38],
  [15.5, `#ffe2b0`, 2.1, `#bcccf4`, 0.54, `#b0946a`, 0.38, `#5486e4`, `#cfdcf0`, `#98b6ea`, `#ffe6bc`, `#fffaf0`, `#ffffff`, 0, 0, 1.07, 1.13, 0.035, 0.2, 0.42],
  [17.2, `#ffb566`, 2.9, `#b4b4e4`, 0.47, `#a87e5c`, 0.33, `#5a74c0`, `#ffd0a0`, `#b89496`, `#ffc88a`, `#f4d4c0`, `#ffe8d4`, 0.65, 0, 1.09, 1.16, 0.07, 0.36, 0.62],
  [18.1, `#ff9450`, 2.7, `#a08cc8`, 0.43, `#7c5458`, 0.29, `#464f94`, `#ff9c6a`, `#a06c74`, `#ffac74`, `#b08aa8`, `#ffd0b4`, 1, 0, 1.11, 1.16, 0.126, 0.45, 0.8],
  [19, `#c87890`, 0.3, `#7c80c8`, 0.42, `#4c4068`, 0.28, `#232f68`, `#a06888`, `#54497c`, `#b06c7c`, `#4c5490`, `#8c6c94`, 0.8, 0.35, 1.1, 0.98, 0.2, 0.2, 0.9],
  [20.4, `#9db8ff`, 0.55, `#6482cc`, 0.32, `#2e3764`, 0.23, `#0e173c`, `#2a3a70`, `#1e2c58`, `#36487c`, `#1a2650`, `#202a50`, 0.15, 0.95, 1.16, 0.93, 0.14, 0.1, 0.88],
  [24, `#9db8ff`, 0.62, `#5f7cc8`, 0.3, `#2c3560`, 0.22, `#0a1230`, `#1b2a55`, `#16234a`, `#2a3b6c`, `#141f45`, `#101a38`, 0, 1, 1.16, 0.92, 0.12, 0.1, 0.85],
];

export const ramp = (from: number, to: number, x: number): number => {
  const t = Math.min(1, Math.max(0, (x - from) / (to - from)));
  return t * t * (3 - 2 * t);
};

const mixColor = (a: string, b: string, t: number, scale = 1): Color => new Color(a).lerp(new Color(b), t).multiplyScalar(scale);

const SUN_EAST = new Vector3(1, 0, -0.3);
const SUN_HIGH = new Vector3(0, 0.88, 0.5);
const sunPath = (angle: number): Vector3 => SUN_EAST.clone().multiplyScalar(Math.cos(angle)).addScaledVector(SUN_HIGH, Math.sin(angle)).normalize();

export interface Sky {
  sunDir: Vector3;
  sun: Color;
  sky: Color;
  ground: Color;
  zenith: Color;
  horizon: Color;
  fog: Color;
  fogSun: Color;
  daySky: Color;
  eveSky: Color;
  evening: number;
  stars: number;
  exposure: number;
  saturation: number;
  haze: number;
  shafts: number;
  bloom: number;
  lamps: number;
  isSun: number;
}

const SUNRISE = 5.35;
const SUNSET = 19.15;

export function skyAt(hour: number): Sky {
  const h = ((hour % 24) + 24) % 24;
  const i = Math.max(0, SKY_KEYS.findIndex((k) => (k[0] as number) > h) - 1);
  const a = SKY_KEYS[i]!;
  const b = SKY_KEYS[i + 1]!;
  const t = (h - (a[0] as number)) / ((b[0] as number) - (a[0] as number));
  const num = (c: number): number => (a[c] as number) + ((b[c] as number) - (a[c] as number)) * t;
  const col = (c: number, strength?: number): Color => mixColor(a[c] as string, b[c] as string, t, strength === undefined ? 1 : num(strength));
  const day = h > SUNRISE && h < SUNSET;
  const sunAngle = ((h - SUNRISE) / 13.8) * Math.PI;
  const moonAngle = (((h - 18.6 + 24) % 24) / 11.4) * Math.PI;
  const sunDir = sunPath(day ? sunAngle : moonAngle);
  const fromEdge = Math.min(Math.abs(h - SUNRISE), Math.abs(h - SUNSET));
  const sun = col(1, 2).multiplyScalar(ramp(0.05, 0.6, fromEdge));
  if (sunDir.y < 0.12) sunDir.setY(0.12).normalize();
  return {
    sunDir,
    sun,
    sky: col(3, 4),
    ground: col(5, 6),
    zenith: col(7),
    horizon: col(8),
    fog: col(9),
    fogSun: col(10),
    daySky: col(11),
    eveSky: col(12),
    evening: num(13),
    stars: num(14),
    exposure: num(15),
    saturation: num(16),
    haze: num(17),
    shafts: num(18),
    bloom: num(19),
    lamps: h < 12 ? 1 - ramp(5.6, 6.6, h) : ramp(17.4, 18.6, h),
    isSun: +!!day,
  };
}

export function indoorSky(): Sky {
  const sky = skyAt(12);
  sky.sun.setScalar(0);
  sky.sky.setRGB(0.95, 0.96, 1.05);
  sky.ground.setRGB(0.55, 0.52, 0.5);
  return Object.assign(sky, { lamps: 1, haze: 0, shafts: 0, stars: 0, evening: 0, bloom: 0.7, exposure: 1, saturation: 1.05, isSun: 0 });
}
