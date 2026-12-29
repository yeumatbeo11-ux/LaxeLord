export const toKeys = (keys: number[] | undefined): Float32Array | null => (keys && keys.length > 4 ? Float32Array.from(keys) : null);

function wrapTime(keys: Float32Array, time: number): number {
  const start = keys[1]!;
  const span = keys[2]! - start;
  if (keys[0] === 2 || span <= 0) return time;
  let t = (time - start) % span;
  if (t < 0) t += span;
  if (keys[0] === 1 && Math.floor((time - start) / span) % 2 != 0) t = span - t;
  return start + t;
}

export function sampleKeys(keys: Float32Array, time: number, out: Float32Array, offset = 0): void {
  const size = keys[3]!;
  const step = size + 1;
  const t = wrapTime(keys, time);
  const last = keys.length - step;
  let at = 4;
  while (at < last && keys[at + step]! <= t) at += step;
  const from = keys[at]!;
  if (at >= last || t <= from) {
    for (let i = 0; i < size; i++) out[offset + i] = keys[at + 1 + i]!;
    return;
  }
  const mix = (t - from) / (keys[at + step]! - from);
  for (let i = 0; i < size; i++) {
    const value = keys[at + 1 + i]!;
    out[offset + i] = value + (keys[at + step + 1 + i]! - value) * mix;
  }
}

const one = new Float32Array(4);

export function sampleKey(keys: Float32Array | null, time: number, fallback: number): number {
  if (!keys) return fallback;
  sampleKeys(keys, time, one);
  return one[0]!;
}
