import { watchTouch } from "../../ui/classes.js";
import { button, el, isVisible } from "../../ui/dom.js";
import { isTextField } from "../../input/keyboard.js";
import { AreaBanner, AreaTracker } from "../../fx/area-name.js";
import { ClearMap } from "./clear-map.js";
import type { WorldContext } from "./context.js";
import type { QuestDef } from "./data.js";
import { Dialogue } from "./dialogue.js";
import { MapWindow } from "./map-window.js";
import { Minimap } from "./minimap.js";
import type { MarkerState, WorldNpc } from "./model.js";
import { QuestLog } from "./quest-log.js";
import { BOOK_SPRITE, bookIcon, rewardsBox, richText } from "./rich-text.js";
import { worldText } from "./texts.js";
import { QuestTracker } from "./tracker.js";
import { TravelWindow } from "./travel.js";
import { WorldWindow } from "./window.js";

export type WorldToggle = "log" | "map" | "points" | "clearMap";

const PROMOTED_MS = 6e3;
const MARKER_LIFT = 5;
const MARKER_MIN_SCALE = 0.6;

export class WorldUi {
  c: WorldContext;
  stopTalking: () => void;
  keys: boolean;
  el = el("div", "lx-ui lx-world");
  dialogue: Dialogue;
  travel: TravelWindow;
  log: QuestLog;
  map: MapWindow;
  tracker: QuestTracker;
  minimap: Minimap;
  clear: ClearMap;
  banner = new AreaBanner();
  areas = new AreaTracker();
  markers = el("div", "lw-markers", { attrs: { "aria-hidden": "true" } });
  markerOf = new Map<number, { el: HTMLElement; state: MarkerState }>();
  over = el("div", "lx-stage lw-over");
  offer: HTMLDivElement | null = null;
  closed: HTMLDivElement | null = null;
  splash = 0;
  listening: AbortController | null = null;

  constructor(c: WorldContext, stopTalking: () => void, keys: boolean) {
    this.c = c;
    this.stopTalking = stopTalking;
    this.keys = keys;
    const clear = (this.clear = new ClearMap(c));
    this.tracker = new QuestTracker(c, () => this.toggle("log"));
    this.minimap = new Minimap(
      c,
      () => this.toggle("map"),
      () => this.toggle("log"),
    );
    this.dialogue = new Dialogue(c, stopTalking);
    this.travel = new TravelWindow(c, stopTalking);
    this.log = new QuestLog(
      c,
      this.tracker,
      () => this.log.close(),
      (quest) => {
        this.log.close();
        this.map.open(quest);
      },
    );
    this.map = new MapWindow(c, () => this.map.close(), {
      get possible() {
        return clear.possible;
      },
      lay: () => this.toggle("clearMap"),
    });
    this.el.append(
      this.markers,
      this.clear.el,
      this.banner.el,
      this.minimap.el,
      this.tracker.el,
      this.dialogue.window.el,
      this.travel.window.el,
      this.log.window.el,
      this.map.window.el,
      this.over,
    );
  }

  mount(root: HTMLElement): void {
    const win = root.ownerDocument.defaultView!;
    const { signal } = (this.listening = new AbortController());
    watchTouch(
      win,
      (touch) => {
        this.el.classList.toggle("is-touch", touch);
        this.tracker.render();
      },
      signal,
    );
    win.addEventListener("resize", () => this.tracker.render(), { signal });
    if (this.keys) win.addEventListener("keydown", (e) => this.key(e), { capture: true, signal });
    root.append(this.el);
    this.refresh();
  }

  unmount(): void {
    this.listening?.abort();
    this.el.remove();
    clearTimeout(this.splash);
  }

  key(e: KeyboardEvent): void {
    if (e.defaultPrevented || e.isComposing || e.repeat || e.ctrlKey || e.altKey || e.metaKey || !isVisible(this.el)) return;
    const handled =
      e.code === "Escape" ? this.cancel() : !isTextField(e.target) && (e.code === "KeyL" || e.code === "KeyM" || e.code === "KeyN");
    if (!handled) return;
    if (e.code !== "Escape") this.toggle(e.code === "KeyL" ? "log" : e.code === "KeyM" ? "map" : "clearMap");
    e.preventDefault();
  }

  toggle(what: WorldToggle): boolean {
    if (what === "points") {
      this.log.close();
      this.clear.close();
      this.stopTalking();
      this.map.openPoints();
      return true;
    }
    if (what === "clearMap") {
      if (this.clear.isOpen) {
        this.clear.close();
        return true;
      }
      if (!this.clear.possible) return false;
      this.map.close();
      this.clear.open();
      return true;
    }
    const target = this[what];
    const other = what === "log" ? this.map : this.log;
    if (target.window.isOpen) {
      target.close();
      return true;
    }
    other.close();
    this.stopTalking();
    if (what === "log") this.log.open();
    else {
      this.clear.close();
      this.map.open();
    }
    return true;
  }

  cancel(): boolean {
    if (this.offer) {
      this.offer.remove();
      this.offer = null;
      return true;
    }
    if (this.log.window.isOpen) {
      this.log.close();
      return true;
    }
    if (this.map.window.isOpen) {
      this.map.close();
      return true;
    }
    if (this.dialogue.back()) return true;
    if (this.dialogue.isOpen || this.travel.window.isOpen) {
      this.stopTalking();
      return true;
    }
    if (this.clear.isOpen) {
      this.clear.close();
      return true;
    }
    return false;
  }

  get isOpen(): boolean {
    return !!this.offer || [this.log, this.map, this.dialogue, this.travel].some((part) => part.window.isOpen);
  }

  get modal(): boolean {
    return !!this.offer || !!this.closed;
  }

  get windows(): { dialogue: HTMLElement; travel: HTMLElement; log: HTMLElement; map: HTMLElement } {
    return { dialogue: this.dialogue.window.el, travel: this.travel.window.el, log: this.log.window.el, map: this.map.window.el };
  }

  talk(npc: WorldNpc): void {
    this.log.close();
    this.map.close();
    this.travel.close();
    this.dialogue.open(npc);
  }

  walkedOn(): void {
    this.areas.walked();
    this.dialogue.close();
    this.travel.close();
  }

  closeAll(): void {
    this.areas.reset();
    this.banner.clear();
    this.dialogue.close();
    this.travel.close();
    this.log.close();
    this.map.close();
    this.offer?.remove();
    this.closed?.remove();
    this.offer = this.closed = null;
  }

  refresh(): void {
    this.tracker.render();
    this.dialogue.changed();
    this.log.changed();
    this.map.changed();
    this.travel.changed();
    this.clear.changed();
    this.minimap.draw();
  }

  frame(): void {
    this.tracker.wayText();
    this.minimap.draw();
    this.clear.draw();
    if (this.map.window.isOpen) this.map.draw();
    const { model } = this.c;
    const me = this.c.me();
    const entered = me && model.map && this.areas.step(model.mapId, model.map, me.x, me.y);
    if (entered) this.banner.show(entered);
  }

  drawMarkers(
    markers: { objectId: number; state: MarkerState }[],
    project: (objectId: number) => { x: number; y: number; above?: number; scale?: number } | null | undefined,
  ): void {
    const seen = new Set<number>();
    const frame = Math.floor(performance.now() / BOOK_SPRITE.msPerFrame) % BOOK_SPRITE.frames;
    for (const { objectId, state } of markers) {
      const at = project(objectId);
      if (!at) continue;
      seen.add(objectId);
      let marker = this.markerOf.get(objectId);
      if (marker?.state !== state) {
        marker?.el.remove();
        marker = { el: bookIcon(state), state };
        marker.el.classList.toggle("is-call", state === "ready" || state === "available");
        this.markerOf.set(objectId, marker);
        this.markers.append(marker.el);
      }
      marker.el.style.transform = `translate(${at.x.toFixed(1)}px, ${(at.y - Math.max(0, (at.above ?? 0) - MARKER_LIFT)).toFixed(1)}px) translate(-50%, -100%) scale(${Math.max(MARKER_MIN_SCALE, at.scale ?? 1).toFixed(3)})`;
      marker.el.style.setProperty("--frame", String(frame));
    }
    for (const [objectId, marker] of this.markerOf) {
      if (!seen.has(objectId)) {
        marker.el.remove();
        this.markerOf.delete(objectId);
      }
    }
  }

  offered(quest: QuestDef): void {
    this.offer?.remove();
    const dismiss = (): void => {
      this.offer?.remove();
      this.offer = null;
    };
    const box = new WorldWindow("lw-offer", quest.title, dismiss);
    box.el.hidden = false;
    box.body.append(richText(this.c, quest.goal), rewardsBox(this.c, quest) ?? "");
    box.foot.append(
      button(worldText("accept"), "is-main", () => {
        this.c.act.accept(quest, 0);
        dismiss();
      }),
      button(worldText("notNowButton"), "", dismiss),
    );
    this.over.append((this.offer = el("div", "lx-shade", {}, box.el)));
    this.c.texts().then(
      (texts) => {
        const story = texts.story[quest.id]?.[0];
        if (story) box.body.firstElementChild?.replaceWith(richText(this.c, story));
      },
      () => undefined,
    );
  }

  promoted(classId: number): void {
    clearTimeout(this.splash);
    this.over.querySelector(".lw-promoted")?.remove();
    const emblem = el("span", "lx-emblem", { attrs: { "aria-hidden": "true" } });
    emblem.style.setProperty("--class", String((classId - 1) % 8));
    const splash = el(
      "div",
      "lw-promoted",
      { attrs: { role: "status" } },
      emblem,
      el("small", "", {}, worldText("promoted")),
      el("strong", "", {}, this.c.model.data.classes[classId] ?? ""),
    );
    this.over.append(splash);
    this.splash = window.setTimeout(() => splash.remove(), PROMOTED_MS);
  }

  stillClosed(): void {
    for (const b of this.closed?.querySelectorAll("button") ?? []) b.disabled = false;
  }

  unavailable(mapId: number, canWalkBack: boolean): void {
    this.closeAll();
    const walkBack = button(worldText("walkBack"), "is-main", () => {
      walkBack.disabled = true;
      this.c.act.wayBack();
    });
    const dialog = el(
      "div",
      "lx-panel lx-dialog",
      { attrs: { role: "dialog" } },
      el("h2", "lx-plate", {}, this.c.model.mapName(mapId)),
      el("p", "", {}, worldText("landClosed")),
      el(
        "div",
        "lx-row",
        {},
        canWalkBack && walkBack,
        button(worldText("characterSelect"), "", () => this.c.act.leave()),
      ),
    );
    this.over.append((this.closed = el("div", "lx-shade lw-closed", {}, dialog)));
  }
}
