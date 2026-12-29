export interface LabelBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

const BUBBLE_GAP = 1;
const BUBBLE_SIDE = 4;

export function fitLabels(list: (LabelBox & { shown: boolean })[]): boolean[] {
  const taken: LabelBox[] = [];
  return list.map((box) => {
    const slack = box.shown ? 5 : 0;
    const fits = !taken.some(
      (t) => Math.abs(t.x - box.x) < (t.w + box.w) / 2 - slack && box.y + slack < t.y + t.h && t.y + slack < box.y + box.h,
    );
    if (fits) taken.push(box);
    return fits;
  });
}

export function fitTitles(list: (LabelBox & { title: number; must: boolean; shown: boolean })[]): boolean[] {
  const widths = list.map((b) => b.w);
  return list.map((box, i) => {
    if (box.title <= 0) return false;
    const slack = box.shown ? 5 : 0;
    const wide = box.w + box.title;
    const fits =
      box.must ||
      list.every(
        (o, k) =>
          k === i || Math.abs(o.x - box.x) >= (widths[k]! + wide) / 2 - slack || box.y + slack >= o.y + o.h || o.y + slack >= box.y + box.h,
      );
    if (fits) widths[i] = wide;
    return fits;
  });
}

export function stackBubbles(list: LabelBox[], most: number, reach: number): (number | null)[] {
  const placed: LabelBox[] = [];
  return list.map((box) => {
    if (placed.length >= most) return null;
    const near = placed.filter((p) => Math.abs(p.x - box.x) < (p.w + box.w) / 2 + BUBBLE_SIDE).sort((a, b) => a.y - b.y);
    let { y } = box;
    for (const p of near) if (p.y < y + box.h + BUBBLE_GAP && y < p.y + p.h + BUBBLE_GAP) y = p.y + p.h + BUBBLE_GAP;
    if (y - box.y > reach) return null;
    placed.push({ ...box, y });
    return y - box.y;
  });
}
