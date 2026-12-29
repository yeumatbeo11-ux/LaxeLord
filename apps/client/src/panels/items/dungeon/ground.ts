const UNIT = 25;
const STEP_HEIGHT = 13;
const SLOPE_GAIN = 0.85;
const SLOPE_REACH = 0.67;
const SMOOTH_REACH = 1.2;

export const median = (values: number[]): number => values.sort((a, b) => a - b)[values.length >> 1]!;

export function flattenGround(heights: Float32Array, side: number, cell: number): Float32Array {
  const count = heights.length;
  const middle = (side >> 1) * side + (side >> 1);
  const floor = new Uint8Array(count);
  const reach = Math.max(1, Math.round(SLOPE_REACH / cell));
  const core = Math.max(1, Math.round(0.5 / cell));
  const around: number[] = [];
  for (let dy = -core; dy <= core; dy++) for (let dx = -core; dx <= core; dx++) around.push(heights[middle + dy * side + dx]!);
  const level = median(around);
  const queue: number[] = [];
  for (let dy = -core; dy <= core; dy++)
    for (let dx = -core; dx <= core; dx++) {
      const i = middle + dy * side + dx;
      if (Math.abs(heights[i]! - level) <= STEP_HEIGHT) {
        floor[i] = 1;
        queue.push(i);
      }
    }
  const sides = [
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1],
  ] as const;
  const slope = 4 + SLOPE_GAIN * reach * cell * UNIT;
  for (let q = 0; q < queue.length; q++) {
    const i = queue[q]!;
    const row = Math.floor(i / side);
    const col = i % side;
    for (const [dr, dc] of sides) {
      const r = row + dr;
      const c = col + dc;
      const next = r * side + c;
      if (r < 0 || c < 0 || r >= side || c >= side || floor[next] || Math.abs(heights[next]! - heights[i]!) > STEP_HEIGHT) continue;
      const back = (r - dr * reach) * side + c - dc * reach;
      if (floor[back] && Math.abs(heights[next]! - heights[back]!) > slope) continue;
      floor[next] = 1;
      queue.push(next);
    }
  }
  const flat = Float32Array.from(heights);
  const seen = floor.slice();
  const spread = queue.slice();
  for (let q = 0; q < spread.length; q++) {
    const i = spread[q]!;
    const row = Math.floor(i / side);
    const col = i % side;
    for (const [dr, dc] of sides) {
      const r = row + dr;
      const c = col + dc;
      const next = r * side + c;
      if (r >= 0 && c >= 0 && r < side && c < side && !seen[next]) {
        seen[next] = 1;
        flat[next] = flat[i]!;
        spread.push(next);
      }
    }
  }
  const at = (grid: Float32Array, r: number, c: number): number =>
    grid[Math.min(side - 1, Math.max(0, r)) * side + Math.min(side - 1, Math.max(0, c))]!;
  for (let pass = 0; pass < 12; pass++)
    for (let i = 0; i < count; i++)
      if (!floor[i]) {
        const r = Math.floor(i / side);
        const c = i % side;
        flat[i] = (at(flat, r - 1, c) + at(flat, r + 1, c) + at(flat, r, c - 1) + at(flat, r, c + 1)) / 4;
      }
  const out = new Float32Array(count);
  const smooth = Math.max(1, Math.round(SMOOTH_REACH / cell));
  for (let i = 0; i < count; i++) {
    const near: number[] = [];
    const r = Math.floor(i / side);
    const c = i % side;
    for (let dr = -smooth; dr <= smooth; dr += smooth) for (let dc = -smooth; dc <= smooth; dc += smooth) near.push(at(flat, r + dr, c + dc));
    out[i] = median(near);
  }
  return out;
}
