import { currentLanguage } from "../../i18n/i18n.js";
import { el, setText } from "../../ui/dom.js";
import { worldText } from "./texts.js";

let clockFormat: Intl.DateTimeFormat | null = null;
let clockLocale = "";

export function formatGameTime(minutes: number): string {
  const { locale } = currentLanguage();
  if (!clockFormat || clockLocale !== locale) {
    clockFormat = new Intl.DateTimeFormat(locale, { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: "UTC" });
    clockLocale = locale;
  }
  return clockFormat.format(minutes * 6e4);
}

export class GameClock {
  el = el("span", "lw-clock", { title: worldText("gameTime") });
  #minute = -1;

  draw(c: { hour?(): number | null }): void {
    const hour = c.hour?.() ?? null;
    const minute = hour === null ? -1 : Math.floor(hour * 60);
    if (minute === this.#minute) return;
    this.#minute = minute;
    setText(this.el, minute < 0 ? "" : formatGameTime(minute));
  }
}

export interface TileReadoutContext {
  me(): { x: number; y: number } | null;
  walkable?(x: number, y: number): boolean;
  hour?(): number | null;
}

export class TileReadout {
  c: TileReadoutContext;
  here: boolean;
  #tile = el("span", "lw-at-tile", { attrs: { dir: "ltr" } });
  #clock = new GameClock();
  el = el("p", "lw-at", {}, this.#clock.el, this.#tile);
  #point: { x: number; y: number } | null = null;

  constructor(c: TileReadoutContext, here: boolean) {
    this.c = c;
    this.here = here;
  }

  point(point: { x: number; y: number } | null): void {
    this.#point = point;
    this.draw();
  }

  draw(): void {
    const at = this.#point ?? (this.here ? this.c.me() : null);
    const x = Math.floor(at?.x ?? 0);
    const y = Math.floor(at?.y ?? 0);
    setText(this.#tile, at ? `X: ${x}, Y: ${y}` : "");
    this.#tile.classList.toggle("is-closed", this.#point !== null && this.here && this.c.walkable?.(x, y) === false);
    this.#clock.draw(this.c);
  }
}
