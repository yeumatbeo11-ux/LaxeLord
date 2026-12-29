import { el, isVisible, setText } from "../../ui/dom.js";
import { pixelRatio, unscale } from "../../ui/size.js";
import { ALL_GATES, gateShift, shiftYaw } from "../../game/shift.js";
import { GameClock } from "./clock.js";
import type { WorldContext } from "./context.js";
import { closedGateMarks } from "./gates-region.js";
import type { MarkerState } from "./model.js";
import { BOOK_SPRITE } from "./rich-text.js";
import { worldText } from "./texts.js";

export const ARROW_PICTURE =
  "data:image/webp;base64,UklGRkoCAABXRUJQVlA4TD0CAAAvD8ADEK/kvLbetHmS7DKN1H27RUfoBszwK9haWsNtbNuqsu/9H3cLGQqgaRohowwIid2eHrexbavKuvfi7ikRBVIdEbWQEruDo0i2XaU/0QFyojJkoAgLrCl2Oef334l92aT9p1IHsKHft2e+KYmXC2Mlf93bl/9pouauEIr/zZ7h1t9Rf3g3H9bhO8AGfO/Ih7/z+zAT2WA2Jr2f7/SnCk9y+ZBCX/AfLuo50qENlDNdxhPlQ2TKDY+MBMKDaiU+ID9yiHJlpqpnwqKbm0ZheJnnLWMjOwkQ8hIt6zLqVTd3szPslFS7O/PMeFAj358avx5gf/X7bXtUpLqBBLbgjwH64BLoYFAIWYNbICCCPUjICyTkCQp4gxqAAD3QCFpcA2rIBgR8kBaUANAFb/AHAQEt+IGAgAraZL6CP6aK9NWkr1YgLssAwQFjPMjF5rAa78JRG+jAPyPr/tZq9xH8TJsv6NL8M21LIiQWhLmWPUCQJNm09Wzbto1v27Ztn/O+bf/3Z8MXa4jo/wQA6f7kxAHQxffNTXeYzm7hTXa1RQPdtpQ5tTeIaicnKvM6rrcp0HLj9x9bWVw6JtvLi39+WS9Vw3skaK7h/fOf8ayLryDCYVbyxWU+PmkqBw4BAM3XfwheFXKVWp9YOAHAGSnfbGxrNxm0FUMYSmt1QouzJpWsdtg9nfMleGi1uuPdi4tdMZc3PAiraVvwYnwd4/Wxy4DvdLXPHz2fPQIAOJo5i4R6p/tHNzGQ4o2RnikA";

export const NPC_ICON_ORDER = [1, 2, 3, 4, 5, 6, 7, 8, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 99, 100];
export const NPC_ICON_DEFAULT = NPC_ICON_ORDER.indexOf(99);
export const npcIconColumn = (icon: number): number =>
  NPC_ICON_ORDER.indexOf(icon) < 0 ? NPC_ICON_DEFAULT : NPC_ICON_ORDER.indexOf(icon);

export const MARKER_COLORS: Record<MarkerState, string> = {
  ready: "#ffd84a",
  available: "#6ff0ff",
  progress: "#9fb8ff",
  soon: "#c0c4cc",
};

const TURN_MS = 700;
const FADE_MS = 300;
const ENTER_WINDOW_MS = 400;
const LOOK_AHEAD = 70;

export function loadImage(src: string): HTMLImageElement {
  const image = new Image();
  image.src = src;
  return image;
}

type MinimapContext = Pick<
  WorldContext,
  "model" | "me" | "mapPicture" | "hasMap" | "guiding" | "marks" | "party" | "others" | "hour"
>;

export class Minimap {
  c: MinimapContext;
  el: HTMLDivElement;
  canvas = el("canvas", "lw-mini-view");
  name = el("span", "lw-mini-name");
  place = el("span", "lw-mini-place");
  clock = new GameClock();
  picture: HTMLImageElement | null = null;
  pictureOf = 0;
  ahead: { of: number; picture: HTMLImageElement } | null = null;
  change: { by: number; since: number; last: HTMLCanvasElement } | null = null;
  drawn = 0;
  still = matchMedia("(prefers-reduced-motion: reduce)");
  icons = loadImage("/ui/npc-icons.webp");
  arrow = loadImage(ARROW_PICTURE);
  books = loadImage(BOOK_SPRITE.url);
  spans = [60, 100, 170, 280];
  zoom = 1;
  font = "";
  zoomed: HTMLButtonElement;
  mouse: { x: number; y: number } | null = null;

  constructor(c: MinimapContext, openMap: () => void, openLog: () => void) {
    this.c = c;
    const small = (className: string, title: string, label: string, onclick: () => void): HTMLButtonElement =>
      el("button", className, { type: "button", title, onclick, attrs: { "aria-label": title } }, label);
    this.el = el(
      "div",
      "lw-mini",
      {},
      this.canvas,
      el("div", "lw-mini-frame", { attrs: { "aria-hidden": "true" } }),
      this.name,
      this.place,
      this.clock.el,
      el("button", "lw-mini-open", { type: "button", title: worldText("mapKey"), onclick: openMap, attrs: { "aria-label": worldText("openMap") } }),
      small("lw-mini-fold only-mouse", worldText("foldMinimap"), "", () => this.el.classList.toggle("is-folded")),
      (this.zoomed = small("lw-mini-zoom is-in only-mouse", worldText("zoomIn"), "+", () => this.step(-1))),
      small("lw-mini-zoom is-out only-mouse", worldText("zoomOut"), "\u2212", () => this.step(1)),
      el("button", "lw-log-button only-touch", {
        type: "button",
        title: worldText("questLog"),
        onclick: openLog,
        attrs: { "aria-label": worldText("questLog") },
      }),
    );
    this.el.onpointermove = (e) => {
      const rect = this.canvas.getBoundingClientRect();
      this.mouse = e.pointerType === "mouse" ? { x: unscale(e.clientX - rect.left), y: unscale(e.clientY - rect.top) } : null;
    };
    this.el.onpointerleave = () => {
      this.mouse = null;
    };
  }

  step(by: number): void {
    this.zoom = Math.min(this.spans.length - 1, Math.max(0, this.zoom + by));
    this.draw();
  }

  get turning(): boolean {
    return this.change !== null;
  }

  enter(mapId: number, now: number): void {
    const gate = now - this.drawn < ENTER_WINDOW_MS && ALL_GATES.find((g) => g.map === this.pictureOf && g.to === mapId);
    const by = gate ? shiftYaw(gateShift(gate)) : 0;
    this.change = null;
    if (gate && !this.still.matches && this.canvas.width) {
      const last = document.createElement("canvas");
      last.width = last.height = this.canvas.width;
      last.getContext("2d")!.drawImage(this.canvas, 0, 0);
      this.change = { by, since: now, last };
    }
    this.picture = this.ahead?.of === mapId ? this.ahead.picture : loadImage(this.c.mapPicture(mapId));
    this.pictureOf = mapId;
    this.ahead = null;
  }

  look(mapId: number, x: number, y: number): void {
    const gate = ALL_GATES.find((g) => g.map === mapId && Math.hypot(g.at[0] - x, -g.at[2] - y) < LOOK_AHEAD);
    if (gate && this.ahead?.of !== gate.to && this.c.hasMap(gate.to)) this.ahead = { of: gate.to, picture: loadImage(this.c.mapPicture(gate.to)) };
  }

  draw(): void {
    const { model } = this.c;
    const me = this.c.me();
    const map = model.map;
    const size = this.canvas.clientWidth;
    const now = performance.now();
    if (!size) return;
    const px = Math.round(size * Math.min(2, pixelRatio()));
    if (this.canvas.width !== px) this.canvas.width = this.canvas.height = px;
    const g = this.canvas.getContext("2d")!;
    if (map && me && this.pictureOf !== model.mapId) this.enter(model.mapId, now);
    g.setTransform(px / size, 0, 0, px / size, 0, 0);
    g.fillStyle = "#17150f";
    g.fillRect(0, 0, size, size);
    setText(this.name, model.mapName());
    this.clock.draw(this.c);
    if (!map || !me) {
      setText(this.place, "");
      return;
    }
    this.place.title = model.areaName(me.x, me.y) ?? "";
    setText(this.place, model.areaName(me.x, me.y) || `${Math.floor(me.x)}, ${Math.floor(me.y)}`);
    this.look(model.mapId, me.x, me.y);
    this.drawn = now;
    const since = this.change ? now - this.change.since : 0;
    const turn = 1 - since / TURN_MS;
    const last = since < FADE_MS ? this.change?.last : undefined;
    if (turn <= 0) this.change = null;
    g.save();
    if (this.change) {
      g.translate(size / 2, size / 2);
      g.rotate(this.change.by * turn * turn * (3 - 2 * turn));
      g.translate(-size / 2, -size / 2);
    }
    const scale = size / this.spans[this.zoom]!;
    const sx = (x: number): number => size / 2 + (x - me.x) * scale;
    const sy = (y: number): number => size / 2 - (y - me.y) * scale;
    const [x0, y0, x1, y1] = map.rect;
    const picture = this.picture!;
    if (picture.complete && picture.naturalWidth) g.drawImage(picture, sx(x0), sy(y1), (x1 - x0) * scale, (y1 - y0) * scale);
    const inView = (x: number, y: number, margin = 8): boolean =>
      Math.abs(sx(x) - size / 2) < size / 2 + margin && Math.abs(sy(y) - size / 2) < size / 2 + margin;
    const { guide, bearing } = this.c.guiding;
    for (const aim of guide?.aims ?? []) if (aim.r && inView(aim.x, aim.y, aim.r * scale)) huntGlow(g, sx(aim.x), sy(aim.y), aim.r * scale);
    for (const gate of map.gates) {
      const x = (gate.rect[0] + gate.rect[2]) / 2;
      const y = (gate.rect[1] + gate.rect[3]) / 2;
      if (inView(x, y)) ring(g, sx(x), sy(y), 5, "#8fe3ff");
    }
    for (const { x, y } of closedGateMarks(model.mapId)) if (inView(x, y)) ring(g, sx(x), sy(y), 5, SHUT_GATE_COLOR);
    const marks = this.c.marks().filter((mark) => mark.mapId === model.mapId);
    for (const mark of marks) {
      if ((mark.kind === "shop" || mark.kind === "own") && inView(mark.x, mark.y)) {
        dot(g, sx(mark.x), sy(mark.y), 2.2, mark.kind === "own" ? "#8df07c" : "#e8a05a");
      }
    }
    const mates = this.c.party().filter((mate) => mate.known && mate.mapId === model.mapId);
    const mateIds = new Set(mates.map((mate) => mate.objectId));
    for (const other of this.c.others()) {
      if (!mateIds.has(other.id) && inView(other.x, other.y)) {
        dot(g, sx(other.x), sy(other.y), other.kind === "monster" ? 2 : 2.6, other.kind === "monster" ? "#ff5340" : "#58a8ff");
      }
    }
    for (const place of model.places()) {
      if (!inView(place[1], place[2])) continue;
      const npc = model.data.npc(place[0]);
      const marker = model.markerOf(place[0]);
      const column = npcIconColumn(npc?.icon ?? 99);
      if (marker) dot(g, sx(place[1]), sy(place[2]), marker === "soon" ? 3 : 4.5, MARKER_COLORS[marker]);
      else if (column === NPC_ICON_DEFAULT || !this.icons.complete) dot(g, sx(place[1]), sy(place[2]), 2.4, "#f4ea8a");
      else g.drawImage(this.icons, column * 15, 0, 15, 15, sx(place[1]) - 5.5, sy(place[2]) - 5.5, 11, 11);
    }
    for (const mark of marks) {
      if (mark.kind === "portal" && inView(mark.x, mark.y)) {
        ring(g, sx(mark.x), sy(mark.y), 6, "#ffd84a");
        dot(g, sx(mark.x), sy(mark.y), 1.6, "#ffd84a");
      }
    }
    for (const mark of marks) if (mark.kind === "post" && inView(mark.x, mark.y)) drawLetter(g, sx(mark.x), sy(mark.y));
    for (const mark of marks) {
      if (mark.kind !== "way") continue;
      const dx = sx(mark.x) - size / 2;
      const dy = sy(mark.y) - size / 2;
      const k = Math.min(1, (size / 2 - 10) / (Math.hypot(dx, dy) || 1));
      ring(g, size / 2 + dx * k, size / 2 + dy * k, 6, "#ffd84a");
    }
    if (guide && bearing && !(bearing.aim.r && bearing.there) && this.books.complete) {
      const dx = sx(bearing.aim.x) - size / 2;
      const dy = sy(bearing.aim.y) - size / 2;
      const edge = size / 2 - 15;
      const k = Math.min(1, edge / (Math.hypot(dx, dy) || 1));
      const cell = BOOK_SPRITE.size;
      g.save();
      g.shadowColor = "#000";
      g.shadowBlur = (3 * px) / size;
      g.drawImage(this.books, BOOK_FRAME * cell, 0, cell, cell, size / 2 + dx * k - 13, size / 2 + dy * k - 13, 26, 26);
      g.restore();
    }
    const zoomShown = isVisible(this.zoomed);
    const named: [typeof mates[number], number, number][] = [];
    for (const mate of mates) {
      const dx = sx(mate.x) - size / 2;
      const dy = sy(mate.y) - size / 2;
      const far = Math.hypot(dx, dy);
      const edge = size / 2 - 11 - (zoomShown ? 6 + 5 * Math.max(0, Math.cos(Math.atan2(dy, dx) - MATE_EDGE_ANGLE)) ** 3 : 0);
      const k = far > edge ? edge / far : 1;
      const x = size / 2 + dx * k;
      const y = size / 2 + dy * k;
      mateArrow(g, x, y, mate.dead, k < 1 ? Math.atan2(dy, dx) : null);
      if ((this.zoom === 0 && k === 1) || (this.mouse && Math.hypot(this.mouse.x - x, this.mouse.y - y) < 11)) named.push([mate, x, y]);
    }
    if (named.length) {
      g.font = `600 11px ${(this.font ||= getComputedStyle(this.canvas).fontFamily)}`;
      g.textAlign = "center";
      g.textBaseline = "middle";
      g.lineJoin = "round";
      g.lineWidth = 3;
      g.strokeStyle = "#1b0e05";
      g.fillStyle = "#ffd3f7";
      for (const [mate, x, y] of named) {
        const ty = y + (y > size / 2 ? -13 : 13);
        const half = Math.max(0, Math.sqrt(Math.max(0, (size / 2) ** 2 - (ty - size / 2) ** 2)) - g.measureText(mate.name).width / 2 - 2);
        const tx = Math.min(size / 2 + half, Math.max(size / 2 - half, x));
        g.strokeText(mate.name, tx, ty);
        g.fillText(mate.name, tx, ty);
      }
    }
    g.save();
    g.translate(size / 2, size / 2);
    g.rotate(Math.PI / 2 - me.facing);
    if (this.arrow.complete) g.drawImage(this.arrow, -9, -9, 18, 18);
    g.restore();
    g.restore();
    if (last) {
      g.globalAlpha = 1 - since / FADE_MS;
      g.drawImage(last, 0, 0, size, size);
      g.globalAlpha = 1;
    }
  }
}

export function dot(g: CanvasRenderingContext2D, x: number, y: number, r: number, color: string): void {
  g.beginPath();
  g.arc(x, y, r + 1, 0, 7);
  g.fillStyle = "#1b0e05";
  g.fill();
  g.beginPath();
  g.arc(x, y, r, 0, 7);
  g.fillStyle = color;
  g.fill();
}

let letterImage: HTMLImageElement | undefined;

export function drawLetter(g: CanvasRenderingContext2D, x: number, y: number): void {
  if (!letterImage) {
    letterImage = new Image();
    letterImage.src = new URL("/ui/letter.webp", "" + import.meta.url).href;
  }
  if (letterImage.complete && letterImage.naturalWidth) g.drawImage(letterImage, x - 9, y - 9, 18, 18);
}

export function ring(g: CanvasRenderingContext2D, x: number, y: number, r: number, color: string): void {
  g.beginPath();
  g.arc(x, y, r, 0, 7);
  g.lineWidth = 4;
  g.strokeStyle = "#1b0e05";
  g.stroke();
  g.lineWidth = 2;
  g.strokeStyle = color;
  g.stroke();
}

export function mateArrow(g: CanvasRenderingContext2D, x: number, y: number, dead: boolean, angle: number | null): void {
  g.save();
  g.translate(x, y);
  g.rotate(angle ?? 0);
  const shape = (r: number, tip: number, color: string): void => {
    g.beginPath();
    if (angle === null) g.arc(0, 0, r, 0, 7);
    else {
      g.arc(0, 0, r, 0.75, -0.75);
      g.lineTo(tip, 0);
      g.closePath();
    }
    g.fillStyle = color;
    g.fill();
  };
  shape(6.2, 11, "#1b0e05");
  shape(5.2, 9.4, "#fff");
  shape(3.9, 7, dead ? DEAD_MATE_COLOR : MATE_COLOR);
  g.restore();
}

const MATE_EDGE_ANGLE = 0.6;
export const MATE_COLOR = "#e13fd0";
export const DEAD_MATE_COLOR = "#6d6672";
export const SHUT_GATE_COLOR = "#b3b3ab";
const BOOK_FRAME = 6;

export function huntGlow(g: CanvasRenderingContext2D, x: number, y: number, r: number): void {
  const fill = g.createRadialGradient(x, y, 0, x, y, r);
  fill.addColorStop(0, "rgb(255 214 90 / .2)");
  fill.addColorStop(0.75, "rgb(255 214 90 / .34)");
  fill.addColorStop(0.93, "rgb(255 240 170 / .85)");
  fill.addColorStop(1, "rgb(255 214 90 / 0)");
  g.beginPath();
  g.arc(x, y, r, 0, 7);
  g.fillStyle = fill;
  g.fill();
}
