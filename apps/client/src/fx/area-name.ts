import { el } from '../ui/dom.js';

export interface Area {
  name: string;
  rects: [number, number, number, number][];
}

export interface Land {
  name: string;
  areas?: Area[];
}

export interface AreaAnnouncement {
  land: string;
  area: string;
  large: 'land' | 'area';
}

const inside = (area: Area, x: number, y: number, pad = 0): boolean =>
  area.rects.some(([x1, y1, x2, y2]) => x >= x1 - pad && x <= x2 + pad && y >= y1 - pad && y <= y2 + pad);

export class AreaTracker {
  mapId = 0;
  name = '';
  area: Area | null = null;
  told = false;
  last: { x: number; y: number } | null = null;

  reset(): void {
    this.mapId = 0;
    this.quiet = false;
  }

  walked(): void {
    this.quiet = true;
  }

  quiet = false;

  step(mapId: number, land: Land, x: number, y: number): AreaAnnouncement | null {
    if (mapId !== this.mapId || land.name !== this.name) {
      this.mapId = mapId;
      this.name = land.name;
      this.area = this.last = null;
      this.told = this.quiet;
    }
    if (this.last && Math.hypot(x - this.last.x, y - this.last.y) < 6) return null;
    this.last = { x, y };
    if (!land.areas?.length) {
      if (this.told) return null;
      this.told = true;
      return { land: land.name, area: '', large: 'land' };
    }
    if (this.area && inside(this.area, x, y, 6)) return null;
    const area = land.areas.find((a) => inside(a, x, y));
    if (!area || area === this.area) return null;
    this.area = area;
    if (this.quiet) {
      this.quiet = false;
      return null;
    }
    const large = this.told ? 'area' : 'land';
    this.told = true;
    return { land: land.name, area: area.name, large };
  }
}

export const AREA_NAME_MS = 4920;

export class AreaBanner {
  el = el('div', 'lw-areaname', { attrs: { role: 'status' } });
  timer = 0;

  show({ land, area, large }: AreaAnnouncement): void {
    const line = (text: string, big: boolean) => el(big ? 'strong' : 'span', '', {}, big ? text : `- ${text} -`);
    this.clear();
    this.el.append(
      el(
        'div',
        `${area ? '' : 'is-plain'} ${document.querySelector('.lx-notices p') ? 'is-lower' : ''}`,
        {},
        line(land, large === 'land'),
        area && line(area, large === 'area'),
      ),
    );
    this.timer = window.setTimeout(() => this.clear(), AREA_NAME_MS);
  }

  clear(): void {
    clearTimeout(this.timer);
    this.el.replaceChildren();
  }
}
