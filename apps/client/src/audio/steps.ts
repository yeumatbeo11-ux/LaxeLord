const MIN_STEP_S = 0.05;
const FORGET_S = 0.7;
const SWITCH_RATIO = 0.75;
const RUMBLE_GAP_S = 0.15;
const RUMBLE_JITTER_S = 0.04;
const RUMBLE_LATE_S = 0.1;
const DULL_RATE = 0.72;
const DULL_RATE_SPREAD = 0.2;
const VOICE_HUSH_S = 0.3;

export const DULL_STEP_VOLUME = 0.7;

export interface Step {
  foot: number;
  dull: boolean;
  rate: number;
  wait: number;
}

export class StepMixer {
  runners = new Map<number, { at: number; distance: number; steps: number }>();
  first = 0;
  rumbled = -Infinity;
  spoke = -Infinity;

  step(id: number, own: boolean, distance: number, nowS: number, random: () => number = Math.random): Step | null {
    let runner = this.runners.get(id);
    if (runner && nowS - runner.at < MIN_STEP_S) return null;
    if (!runner) this.runners.set(id, (runner = { at: nowS, distance, steps: 0 }));
    runner.at = nowS;
    runner.distance = distance;
    for (const [key, r] of this.runners) if (nowS - r.at > FORGET_S) this.runners.delete(key);
    let nearest = id;
    for (const [key, r] of this.runners) if (r.distance < this.runners.get(nearest)!.distance) nearest = key;
    const current = this.runners.get(this.first);
    if (own) this.first = id;
    else if (!current || this.runners.get(nearest)!.distance < current.distance * SWITCH_RATIO) this.first = nearest;
    const foot = runner.steps++ % 2;
    if (id === this.first) return { foot, dull: false, rate: 1, wait: 0 };
    const at = Math.max(nowS, this.rumbled + RUMBLE_GAP_S + RUMBLE_JITTER_S * random());
    if (foot === 1 || at - nowS > RUMBLE_LATE_S) return null;
    this.rumbled = at;
    return { foot: random() < 0.5 ? 0 : 1, dull: true, rate: DULL_RATE + DULL_RATE_SPREAD * random(), wait: at - nowS };
  }

  silence(nowS: number): number {
    return Math.max(0, this.spoke + VOICE_HUSH_S - nowS);
  }

  spoken(nowS: number): void {
    this.spoke = nowS;
  }

  clear(): void {
    this.runners.clear();
    this.first = 0;
    this.rumbled = this.spoke = -Infinity;
  }
}

const QUIET = 0.002;
const JOIN_S = 0.04;
const MIN_PART_S = 0.1;
const FADE_IN_S = 0.002;
const FADE_OUT_S = 0.02;
const DULL_HZ = 450;

function parts(samples: Float32Array, rate: number): [number, number][] {
  const found: [number, number][] = [];
  for (let i = 0; i < samples.length; i++) {
    if (Math.abs(samples[i]!) < QUIET) continue;
    const last = found.at(-1);
    if (last && i - last[1] < JOIN_S * rate) last[1] = i + 1;
    else found.push([i, i + 1]);
  }
  const long = found.filter(([a, b]) => b - a >= MIN_PART_S * rate);
  return long.length ? long : [[0, samples.length]];
}

function muffle(samples: Float32Array, rate: number): Float32Array {
  const out = new Float32Array(samples.length);
  const k = 1 - Math.exp((-2 * Math.PI * DULL_HZ) / rate);
  let a = 0;
  let b = 0;
  for (let i = 0; i < samples.length; i++) {
    a += k * (samples[i]! - a);
    b += k * (a - b);
    out[i] = b;
  }
  return out;
}

export function splitSteps(ctx: AudioContext, buffer: AudioBuffer): { clear: AudioBuffer[]; dull: AudioBuffer[] } {
  const rate = buffer.sampleRate;
  const samples = buffer.getChannelData(0);
  const dull = muffle(samples, rate);
  const found = parts(samples, rate);
  const cut = (source: Float32Array): AudioBuffer[] =>
    found.map(([a, b]) => {
      const part = ctx.createBuffer(1, b - a, rate);
      const data = part.getChannelData(0);
      for (let i = 0; i < data.length; i++) data[i] = source[a + i]! * Math.min(1, i / (FADE_IN_S * rate), (data.length - i) / (FADE_OUT_S * rate));
      return part;
    });
  return { clear: cut(samples), dull: cut(dull) };
}
