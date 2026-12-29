import { CanvasTexture, LinearFilter } from "three";
import { currentLanguage, namespace } from "../../i18n/i18n.js";
import { APP_TEXTS } from "../../app/texts.js";
import { drawMedal } from "../../ui/invite-marks.js";

export const ATLAS_WIDTH = 1024;
const LABELS_TOP = 64;
const CELL_WIDTH = 256;
export const CELL_HEIGHT = 32;
export const GLYPH_HEIGHT = 56;
const CELLS_PER_ROW = ATLAS_WIDTH / CELL_WIDTH;
const MAX_GLYPH = 250;

export const MEDAL_MARK = `\u0001`;

export const labelFonts = (): string =>
  [`"Trebuchet MS"`, (currentLanguage() as { fonts?: string }).fonts, `"Malgun Gothic", "Apple SD Gothic Neo", "Noto Sans KR", sans-serif`]
    .filter(Boolean)
    .join(`, `);

const app = namespace(`app`, APP_TEXTS);

export interface AtlasArea {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface AtlasLabel extends AtlasArea {
  used: number;
}

function leastUsedRun(used: number[], row: number, run: number): number {
  let best = 0;
  let oldest = Infinity;
  for (let start = 0; start < used.length; start += row) {
    for (let i = start; i + run <= start + row; i++) {
      const newest = Math.max(...used.slice(i, i + run));
      if (newest < oldest) [best, oldest] = [i, newest];
    }
  }
  return best;
}

export class LabelAtlas {
  height: number;
  texture: CanvasTexture;
  white: AtlasArea = { x: 1012, y: 4, w: 4, h: 4 };
  stone: AtlasArea = { x: 964, y: 2, w: 40, h: 40 };
  ctx: CanvasRenderingContext2D;
  glyphs = new Map<string, AtlasArea>();
  labels = new Map<string, AtlasLabel>();
  cells: (string | null)[];
  clock = 0;

  constructor(height: number) {
    this.height = height;
    const canvas = document.createElement(`canvas`);
    canvas.width = ATLAS_WIDTH;
    canvas.height = height;
    this.ctx = canvas.getContext(`2d`)!;
    const ctx = this.ctx;
    ctx.textBaseline = `middle`;
    ctx.lineJoin = `round`;
    ctx.fillStyle = `#fff`;
    ctx.fillRect(1008, 0, 16, 16);
    let x = 2;
    for (const glyph of [...`0123456789`, `MISS`, `BLOCK`]) {
      const word = glyph.length > 1;
      const text = glyph === `MISS` ? app(`miss`) : glyph === `BLOCK` ? app(`block`) : glyph;
      ctx.font = `900 ${word ? 34 : 46}px ${labelFonts()}`;
      const w = Math.min(MAX_GLYPH, Math.ceil(ctx.measureText(text).width) + 10);
      const fill = ctx.createLinearGradient(0, 8, 0, 50);
      fill.addColorStop(0, `#fff`);
      fill.addColorStop(0.5, `#fff`);
      fill.addColorStop(1, `#a9a9a9`);
      ctx.lineWidth = 8;
      ctx.strokeStyle = `rgba(28,8,0,.92)`;
      ctx.strokeText(text, x + 5, 31, w - 10);
      ctx.fillStyle = fill;
      ctx.fillText(text, x + 5, 31, w - 10);
      this.glyphs.set(glyph, { x, y: 2, w, h: GLYPH_HEIGHT });
      x += w + 4;
    }
    this.cells = Array<string | null>(Math.floor((height - LABELS_TOP) / CELL_HEIGHT) * CELLS_PER_ROW).fill(null);
    this.drawStone(ctx);
    this.texture = new CanvasTexture(canvas);
    this.texture.colorSpace = `` as CanvasTexture["colorSpace"];
    this.texture.flipY = false;
    this.texture.premultiplyAlpha = true;
    this.texture.generateMipmaps = false;
    this.texture.minFilter = LinearFilter;
  }

  drawStone(ctx: CanvasRenderingContext2D): void {
    const { x, y, w } = this.stone;
    const half = w / 2;
    const cx = x + half;
    const cy = y + half;
    const shape = (style: string, ...points: [number, number][]) => {
      ctx.fillStyle = style;
      ctx.beginPath();
      for (const [px, py] of points) ctx.lineTo(cx + px * half, cy + py * half);
      ctx.fill();
    };
    shape(`rgba(20,10,4,.9)`, [0, -0.98], [0.66, 0], [0, 0.98], [-0.66, 0]);
    shape(`#fff`, [0, -0.8], [0, 0], [-0.52, 0]);
    shape(`#cfcfcf`, [0, -0.8], [0.52, 0], [0, 0]);
    shape(`#a8a8a8`, [-0.52, 0], [0, 0], [0, 0.8]);
    shape(`#7d7d7d`, [0, 0], [0.52, 0], [0, 0.8]);
  }

  glyph(text: string): AtlasArea | undefined {
    return this.glyphs.get(text);
  }

  label(text: string): AtlasLabel {
    let label = this.labels.get(text);
    if (!label) this.labels.set(text, (label = this.draw(text)));
    label.used = ++this.clock;
    return label;
  }

  draw(text: string): AtlasLabel {
    const ctx = this.ctx;
    ctx.font = `700 22px ${labelFonts()}`;
    ctx.direction = `ltr`;
    ctx.textAlign = `left`;
    const medal = text.startsWith(MEDAL_MARK);
    const width = medal ? CELL_HEIGHT : Math.ceil(ctx.measureText(text).width) + 8;
    const run = Math.min(CELLS_PER_ROW, Math.ceil((width + 2) / CELL_WIDTH));
    const span = run * CELL_WIDTH;
    const first = leastUsedRun(
      this.cells.map((c) => (c === null ? 0 : this.labels.get(c)!.used)),
      CELLS_PER_ROW,
      run,
    );
    for (const old of new Set(this.cells.slice(first, first + run))) {
      if (old !== null) {
        this.labels.delete(old);
        this.cells.forEach((c, i) => {
          if (c === old) this.cells[i] = null;
        });
      }
    }
    this.cells.fill(text, first, first + run);
    const x = (first % CELLS_PER_ROW) * CELL_WIDTH;
    const y = LABELS_TOP + Math.floor(first / CELLS_PER_ROW) * CELL_HEIGHT;
    ctx.clearRect(x, y, span, CELL_HEIGHT);
    if (medal) drawMedal(ctx, Number(text.slice(1)), x + 2, y + 2, 28);
    else {
      ctx.lineWidth = 5;
      ctx.strokeStyle = `rgba(10,6,2,.85)`;
      ctx.strokeText(text, x + 4, y + 16, span - 10);
      ctx.fillStyle = `#fff`;
      ctx.fillText(text, x + 4, y + 16, span - 10);
    }
    this.texture.needsUpdate = true;
    return { x, y, w: Math.min(span - 2, width), h: CELL_HEIGHT, used: 0 };
  }
}
