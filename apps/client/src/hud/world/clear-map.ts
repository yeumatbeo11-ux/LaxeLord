import { el } from "../../ui/dom.js";
import { renderName } from "../../ui/name-tags.js";
import type { WorldContext } from "./context.js";
import { closedGateMarks } from "./gates-region.js";
import { ARROW_PICTURE, npcIconColumn } from "./minimap.js";
import { worldText } from "./texts.js";

export const CLEAR_MAPS = new Set([40001, 40002, 40003, 40006, 50001, 50002]);

export class ClearMap {
  c: Pick<WorldContext, "model" | "me" | "party" | "marks" | "mapPicture">;
  el = el("div", "lw-clear", { hidden: true, attrs: { role: "img" } });
  sheet = el("div", "lw-clear-sheet");
  still = el("div");
  mates = new Map<number, HTMLSpanElement>();
  me = el("span", "lw-mark is-me");

  constructor(c: Pick<WorldContext, "model" | "me" | "party" | "marks" | "mapPicture">) {
    this.c = c;
    this.me.style.backgroundImage = `url("${ARROW_PICTURE}")`;
    this.sheet.append(this.still, this.me);
    this.el.append(el("i"), this.sheet);
  }

  get isOpen(): boolean {
    return !this.el.hidden;
  }

  get possible(): boolean {
    return CLEAR_MAPS.has(this.c.model.mapId) && !!this.c.model.map;
  }

  open(): void {
    this.el.hidden = !this.possible;
    this.changed();
  }

  close(): void {
    this.el.hidden = true;
  }

  changed(): void {
    if (!this.isOpen) return;
    if (!this.possible) {
      this.close();
      return;
    }
    const { model } = this.c;
    const map = model.map!;
    const picture = this.el.firstElementChild as HTMLElement;
    const mask = `url("${this.c.mapPicture(model.mapId).replace(/([^/]+)$/, "clear/$1")}")`;
    this.el.setAttribute("aria-label", `${worldText("map")}: ${model.mapName()}`);
    picture.style.backgroundImage = `url("${this.c.mapPicture(model.mapId)}")`;
    picture.style.setProperty("-webkit-mask-image", mask);
    picture.style.maskImage = mask;
    const marks = (map.areas ?? []).flatMap(({ name, rects: [rect] }) =>
      rect ? [this.mark((rect[0] + rect[2]) / 2, (rect[1] + rect[3]) / 2, "is-area", name)] : [],
    );
    for (const gate of map.gates) {
      marks.push(this.mark((gate.rect[0] + gate.rect[2]) / 2, (gate.rect[1] + gate.rect[3]) / 2, "is-gate", model.mapName(gate.to)));
    }
    for (const { x, y, label } of closedGateMarks(model.mapId)) marks.push(this.mark(x, y, "is-gate is-shut", label));
    for (const mark of this.c.marks()) if (mark.kind === "portal" && mark.mapId === model.mapId) marks.push(this.mark(mark.x, mark.y, "is-portal"));
    for (const [id, x, y] of model.places()) {
      const icon = el("i", "lw-npc-icon");
      const mark = this.mark(x, y, "is-npc");
      icon.style.setProperty("--col", String(npcIconColumn(model.data.npc(id)?.icon ?? 99)));
      mark.append(icon);
      marks.push(mark);
    }
    this.still.replaceChildren(...marks);
    this.draw();
  }

  draw(): void {
    if (!this.isOpen || !this.possible) return;
    const me = this.c.me();
    const mates = this.c.party().filter((mate) => mate.known && mate.mapId === this.c.model.mapId);
    this.me.hidden = !me;
    if (me) {
      this.put(this.me, me.x, me.y);
      this.me.style.rotate = `${90 - (me.facing * 180) / Math.PI}deg`;
    }
    for (const [key, mark] of this.mates) {
      if (!mates.some((mate) => mate.key === key)) {
        mark.remove();
        this.mates.delete(key);
      }
    }
    for (const mate of mates) {
      let mark = this.mates.get(mate.key);
      if (!mark) this.mates.set(mate.key, (mark = el("span", "lw-mark is-mate", {}, el("i", "lw-mate-dot"), renderName(el("em"), mate.name))));
      if (!mark.parentElement) this.sheet.append(mark);
      this.put(mark, mate.x, mate.y);
      mark.classList.toggle("is-dead", mate.dead);
    }
  }

  put(node: HTMLElement, x: number, y: number): void {
    const [x0, y0, x1, y1] = this.c.model.map!.rect;
    node.style.left = `${(100 * (x - x0)) / (x1 - x0)}%`;
    node.style.top = `${100 * (1 - (y - y0) / (y1 - y0))}%`;
  }

  mark(x: number, y: number, className: string, label = ""): HTMLSpanElement {
    const mark = el("span", `lw-mark ${className}`, {}, label && el("em", "", {}, label));
    this.put(mark, x, y);
    return mark;
  }
}
