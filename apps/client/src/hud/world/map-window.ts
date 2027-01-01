import { dataText, formatArgs, unitList } from "../../i18n/i18n.js";
import { el, setText } from "../../ui/dom.js";
import { renderName } from "../../ui/name-tags.js";
import { socialText } from "../social-strings.js";
import { TileReadout } from "./clock.js";
import type { Aim, WorldContext } from "./context.js";
import type { NpcDef } from "./data.js";
import { LAST_ORIGINAL_MAP, REGION_LANDS, closedGateMarks, closedGateName, closedGates, createRegionMap, levelText } from "./gates-region.js";
import type { RegionState } from "./gates-region.js";
import { mergeAreas } from "./guide.js";
import { ARROW_PICTURE, npcIconColumn } from "./minimap.js";
import { bookIcon } from "./rich-text.js";
import { worldText } from "./texts.js";
import { WorldWindow } from "./window.js";
import type { QuestDef } from "./data.js";

type MapContext = Pick<
  WorldContext,
  "model" | "act" | "me" | "guiding" | "marks" | "party" | "marketArea" | "hour" | "walkable" | "hasMap" | "gates" | "mapPicture" | "monsterLevel" | "monsterName"
>;

export function landsMap(
  c: Pick<WorldContext, "model" | "marks">,
  stateOf: (mapId: number) => RegionState,
  pick: (mapId: number) => void,
  current: number,
): HTMLDivElement {
  return createRegionMap(
    [
      ...REGION_LANDS.map((map) => ({ map, name: c.model.mapName(map), state: stateOf(map), signs: landMarks(c, map) })),
      ...closedGates.map((gate) => ({ map: gate.to, name: closedGateName(gate), state: "closed" })),
    ],
    pick,
    current,
  );
}

export function landMarks(c: Pick<WorldContext, "marks">, mapId: number): HTMLElement[] {
  return c
    .marks()
    .filter((mark) => mark.kind === "portal" && mark.mapId === mapId)
    .map((mark) => el("b", "lw-land-mark", { title: mark.label, attrs: { role: "img", "aria-label": mark.label ?? "" } }));
}

export const MAP_ZOOMS = [1, 2, 3.5];

/** At the smallest zoom two monster names closer than this, as shares of the map, would lie over each other. */
const NAME_ROOM = [0.24, 0.04] as const;

export const SERVICE_SHORT: Record<string, Parameters<typeof worldText>[0]> = {
  shop: "smallShop",
  travel: "travel",
  skills: "smallSkills",
  storage: "smallStorage",
  enhance: "smallSmith",
  craft: "craft",
  market: "smallMarket",
  mount: "lostMount",
  post: "smallPost",
};

export const npcRole = (npcId: number, npc: NpcDef): string =>
  npc.services ? (npc.services.includes("travel") ? dataText(`npc.${npcId}.role`, "Ship Travel") : npc.title) : "";

export class MapWindow {
  c: MapContext;
  over: { readonly possible: boolean; lay(): void };
  window: WorldWindow;
  tab: "area" | "world" | "points" = "area";
  shown = 0;
  zoom = 0;
  middle: [number, number] = [0, 0];
  /** An NPC's id, or the label of a kind of monster. */
  picked: number | string = 0;
  view: HTMLDivElement | null = null;
  sheet: HTMLDivElement | null = null;
  me: HTMLSpanElement | null = null;
  at: TileReadout | null = null;
  mates = new Map<number, HTMLSpanElement>();
  mateRows = new Map<number, HTMLButtonElement>();
  mateList: HTMLDivElement | null = null;
  pickedMate = 0;
  quest: QuestDef | null = null;

  constructor(c: MapContext, onClose: () => void, over: { readonly possible: boolean; lay(): void }) {
    this.c = c;
    this.over = over;
    this.window = new WorldWindow("lw-map", worldText("map"), onClose);
  }

  open(quest?: QuestDef): void {
    this.window.el.hidden = false;
    this.tab = "area";
    this.shown = this.c.model.mapId;
    this.zoom = 0;
    this.picked = this.pickedMate = 0;
    this.quest = quest ?? null;
    const place = quest && this.c.guiding.of(quest)?.place;
    const area = place?.areas[0];
    const me = this.c.me();
    if (place && area) {
      this.shown = place.map;
      this.zoom = 1;
      this.middle = [area.x, area.y];
    } else if (me) this.middle = [me.x, me.y];
    this.render();
  }

  openPoints(): void {
    this.open();
    this.tab = "points";
    this.render();
  }

  close(): void {
    this.window.el.hidden = true;
  }

  changed(): void {
    if (this.window.isOpen) this.render();
  }

  draw(): void {
    this.party();
    this.at?.draw();
    const me = this.c.me();
    const map = this.c.model.map;
    if (!this.me || !me || !map || this.shown !== this.c.model.mapId) return;
    const [x, y] = this.fraction(me.x, me.y);
    this.me.style.left = `${x * 100}%`;
    this.me.style.top = `${y * 100}%`;
    this.me.style.rotate = `${90 - (me.facing * 180) / Math.PI}deg`;
  }

  party(): void {
    const party = this.c.party();
    const { model } = this.c;
    const sheet = this.sheet;
    const list = this.mateList;
    const prune = <E extends Element>(nodes: Map<number, E>, keep: { key: number }[]): void => {
      for (const [key, node] of nodes) {
        if (!keep.some((mate) => mate.key === key)) {
          node.remove();
          nodes.delete(key);
        }
      }
    };
    const here = sheet ? party.filter((mate) => mate.known && mate.mapId === this.shown) : [];
    prune(this.mates, here);
    for (const mate of here) {
      let mark = this.mates.get(mate.key);
      if (!mark) {
        mark = el("span", "lw-mark is-mate", {}, el("i", "lw-mate-dot"), renderName(el("em"), mate.name));
        mark.onclick = () => {
          this.pickedMate = this.pickedMate === mate.key ? 0 : mate.key;
          this.party();
        };
        this.mates.set(mate.key, mark);
        sheet!.append(mark);
      }
      const [x, y] = this.fraction(mate.x, mate.y);
      mark.style.left = `${x * 100}%`;
      mark.style.top = `${y * 100}%`;
      mark.classList.toggle("is-dead", mate.dead);
      mark.classList.toggle("is-picked", mate.key === this.pickedMate);
    }
    prune(this.mateRows, list ? party : []);
    if (!list) return;
    list.hidden = !party.length;
    for (const mate of party) {
      let row = this.mateRows.get(mate.key);
      if (!row) {
        row = el(
          "button",
          "lw-choice is-mate",
          { type: "button", onclick: () => this.showMate(mate.key) },
          el("i", "lw-mate-dot"),
          renderName(el("span"), mate.name),
          el("small"),
        );
        this.mateRows.set(mate.key, row);
        list.append(row);
      }
      const where =
        model.data.map(mate.mapId) &&
        ((mate.known && mate.mapId === model.mapId && model.areaName(mate.x, mate.y)) || model.mapName(mate.mapId));
      setText(row.lastElementChild!, [mate.note, where].filter(Boolean).join(" \xB7 "));
      row.disabled = !where;
      row.classList.toggle("is-dead", mate.dead);
      row.setAttribute("aria-current", String(mate.key === this.pickedMate));
    }
  }

  showMate(key: number): void {
    const mate = this.c.party().find((m) => m.key === key);
    if (!mate) return;
    const redraw = this.tab !== "area" || this.shown !== mate.mapId;
    this.tab = "area";
    this.shown = mate.mapId;
    this.pickedMate = key;
    this.picked = 0;
    if (mate.known) {
      this.middle = [mate.x, mate.y];
      if (this.zoom === 0) this.zoom = 1;
    }
    if (redraw) this.render();
    else {
      this.place();
      this.party();
    }
  }

  mateBox(): HTMLDivElement {
    return (this.mateList = el("div", "lw-mates", { hidden: true, attrs: { role: "group", "aria-label": socialText.party } }));
  }

  fraction(x: number, y: number): [number, number] {
    const [x0, y0, x1, y1] = this.c.model.data.map(this.shown)!.rect;
    return [(x - x0) / (x1 - x0), 1 - (y - y0) / (y1 - y0)];
  }

  render(): void {
    const { body, foot } = this.window;
    const tabs: ["area" | "world" | "points", string][] = [
      ["area", worldText("tabArea")],
      ["world", worldText("tabRegion")],
      ["points", worldText("tabPoints")],
    ];
    this.view = this.sheet = this.me = this.mateList = null;
    this.at = null;
    this.mates.clear();
    this.mateRows.clear();
    this.window.setTitle(this.tab === "area" ? this.c.model.mapName(this.shown) : worldText("map"));
    this.window.el.dataset.tab = this.tab;
    foot.replaceChildren();
    const tabList = el(
      "div",
      "lw-tabs",
      { attrs: { role: "tablist" } },
      ...tabs.map(([tab, label]) =>
        el(
          "button",
          "",
          {
            type: "button",
            onclick: () => {
              this.tab = tab;
              if (tab === "area") this.shown = this.c.model.mapId;
              this.render();
            },
            attrs: { role: "tab", "aria-selected": String(tab === this.tab) },
          },
          label,
        ),
      ),
    );
    body.replaceChildren(tabList, this.tab === "area" ? this.area() : this.tab === "world" ? this.world() : this.points());
    if (this.view) this.place();
    this.draw();
  }

  mark(x: number, y: number, className: string, label = "", icon?: Node): HTMLSpanElement {
    const [fx, fy] = this.fraction(x, y);
    const mark = el("span", `lw-mark ${className}`, label ? { title: label } : {}, icon, label && el("em", "", {}, label));
    mark.style.left = `${fx * 100}%`;
    mark.style.top = `${fy * 100}%`;
    return mark;
  }

  /** What can be fought on the shown map, weakest first; kinds of the same name and level are one. */
  monsters(): { label: string; level: number; areas: Aim[] }[] {
    const kinds = new Map<string, { label: string; level: number; areas: Aim[] }>();
    for (const [key, places] of Object.entries(this.c.model.data.map(this.shown)?.spawns ?? {})) {
      if (!places.length) continue;
      const level = this.c.monsterLevel(Number(key)) ?? 0;
      const name = this.c.monsterName(Number(key));
      const label = level ? `${name} (${formatArgs(socialText.level, level)})` : name;
      const areas = places.map(([x, y, r = 30]) => ({ x, y, r }));
      kinds.set(label, { label, level, areas: [...(kinds.get(label)?.areas ?? []), ...areas] });
    }
    return [...kinds.values()].map((kind) => ({ ...kind, areas: mergeAreas(kind.areas) })).sort((a, b) => a.level - b.level);
  }

  area(): HTMLElement {
    const { model } = this.c;
    const map = model.data.map(this.shown);
    if (!map) return el("p", "lw-empty", {}, worldText("noMap"));
    const sheet = (this.sheet = el("div", "lw-sheet"));
    const here = this.shown === model.mapId;
    sheet.style.backgroundImage = `url("${this.c.mapPicture(this.shown)}")`;
    const market = this.c.marketArea();
    if (market?.mapId === this.shown) {
      const ground = el("i", "lw-market-ground");
      const [x0, y0, x1, y1] = map.rect;
      Object.assign(ground.style, {
        left: `${(100 * (market.x - x0)) / (x1 - x0)}%`,
        top: `${(100 * (y1 - market.y - market.size)) / (y1 - y0)}%`,
        width: `${(100 * market.size) / (x1 - x0)}%`,
        height: `${(100 * market.size) / (y1 - y0)}%`,
        backgroundImage: `url("${market.picture}")`,
      });
      sheet.append(ground);
    }
    const monsters = this.monsters();
    const named: [number, number][] = [];
    for (const { label, areas } of monsters) {
      const roomy = areas.find((area) => {
        const [x, y] = this.fraction(area.x, area.y);
        return named.every(([a, b]) => Math.abs(a - x) > NAME_ROOM[0] || Math.abs(b - y) > NAME_ROOM[1]);
      });
      if (roomy) named.push(this.fraction(roomy.x, roomy.y));
      for (const area of areas) {
        const mark = this.mark(area.x, area.y, `is-prey${area === roomy ? " is-named" : ""}${label === this.picked ? " is-picked" : ""}`, label);
        mark.dataset.pick = label;
        mark.style.width = mark.style.height = `${Math.max(1.5, (200 * area.r) / (map.rect[2] - map.rect[0]))}%`;
        sheet.append(mark);
      }
    }
    const guide = this.quest ? this.c.guiding.of(this.quest) : this.c.guiding.guide;
    const goals: HTMLSpanElement[] = [];
    if (guide) {
      const onThisMap = guide.place.map === this.shown;
      const [x0, , x1] = map.rect;
      const me = here && this.c.me();
      const aims = onThisMap ? guide.place.areas : here ? guide.aims : [];
      const nearest = me
        ? aims.reduce((best, aim) => (Math.hypot(aim.x - me.x, aim.y - me.y) < Math.hypot(best.x - me.x, best.y - me.y) ? aim : best), aims[0]!)
        : aims[0];
      for (const aim of aims) {
        if (aim.r) {
          const hunt = this.mark(aim.x, aim.y, "is-hunt");
          hunt.style.width = hunt.style.height = `${(200 * aim.r) / (x1 - x0)}%`;
          sheet.append(hunt);
        }
        if (!aim.r || aim === nearest) goals.push(this.mark(aim.x, aim.y, "is-goal", guide.quest.title, bookIcon("ready")));
      }
    }
    for (const area of map.areas ?? []) {
      const rect = area.rects[0];
      if (rect) sheet.append(this.mark((rect[0] + rect[2]) / 2, (rect[1] + rect[3]) / 2, "is-area", area.name));
    }
    for (const gate of map.gates) {
      sheet.append(this.mark((gate.rect[0] + gate.rect[2]) / 2, (gate.rect[1] + gate.rect[3]) / 2, "is-gate", model.mapName(gate.to)));
    }
    for (const { x, y, label } of closedGateMarks(this.shown)) sheet.append(this.mark(x, y, "is-gate is-shut", label));
    const people: HTMLElement[] = [];
    const spots = new Map<number, [number, number]>();
    for (const [id, x, y] of here ? model.places() : model.posts(this.shown)) if (!spots.has(id)) spots.set(id, [x, y]);
    const rank = (id: number): number => {
      const marker = model.markerOf(id);
      return marker === "ready" ? 0 : marker === "available" ? 1 : marker === "progress" ? 2 : model.data.npc(id)?.services ? 3 : 4;
    };
    const sorted = [...spots].sort((a, b) => rank(a[0]) - rank(b[0]));
    const trains = ([id]: [number, [number, number]]): boolean => !!model.data.npc(id)?.services?.includes("skills");
    const firstTrainer = sorted.findIndex(trains);
    const ownTrainer = sorted.findIndex((entry) => trains(entry) && !model.otherTrainer(entry[0]));
    if (ownTrainer > firstTrainer) sorted.splice(firstTrainer, 0, ...sorted.splice(ownTrainer, 1));
    for (const [id, [x, y]] of sorted) {
      const npc = model.data.npc(id);
      const marker = model.markerOf(id);
      if (!npc) continue;
      const icon = marker ? bookIcon(marker) : el("i", "lw-npc-icon");
      if (!marker) icon.style.setProperty("--col", String(npcIconColumn(npc.icon)));
      const mark = this.mark(x, y, `is-npc${marker ? " has-quest" : ""}${id === this.picked ? " is-picked" : ""}`, npc.name, icon);
      const role = npcRole(id, npc);
      mark.dataset.pick = String(id);
      if (role) {
        mark.title = `${npc.name} \xB7 ${role}`;
        mark.lastElementChild!.append(el("small", "", {}, role));
      }
      sheet.append(mark);
      if (rank(id) < 4) {
        people.push(
          el(
            "button",
            "lw-choice",
            { type: "button", onclick: () => this.show(id, x, y), attrs: { "aria-current": String(id === this.picked) } },
            icon.cloneNode(true),
            el(
              "span",
              "lw-who",
              {},
              el("span", "", {}, npc.name),
              el(
                "small",
                "",
                {},
                role || (npc.services ? unitList(npc.services.map((service) => worldText(SERVICE_SHORT[service]!))) : worldText("quest")),
              ),
            ),
          ),
        );
      }
    }
    const prey = monsters.map(({ label, areas: [first] }) =>
      el(
        "button",
        "lw-choice",
        { type: "button", onclick: () => this.show(label, first!.x, first!.y), attrs: { "aria-current": String(label === this.picked) } },
        el("span", "", {}, label),
      ),
    );
    if (prey.length) people.push(el("p", "lw-count", {}, worldText("monster")), ...prey);
    sheet.append(...goals);
    for (const mark of this.c.marks()) if (mark.mapId === this.shown) sheet.append(this.mark(mark.x, mark.y, `is-${mark.kind}`, mark.label));
    if (here && this.c.me()) {
      this.me = el("span", "lw-mark is-me", { title: worldText("you") });
      this.me.style.backgroundImage = `url("${ARROW_PICTURE}")`;
      sheet.append(this.me);
    }
    const view = (this.view = el("div", "lw-view", {}, sheet));
    this.drag(view);
    const at = (this.at = new TileReadout(this.c, here));
    const [x0, y0, x1, y1] = map.rect;
    view.addEventListener("pointermove", (e) => {
      const rect = sheet.getBoundingClientRect();
      const x = x0 + ((e.clientX - rect.left) / rect.width) * (x1 - x0);
      const y = y1 - ((e.clientY - rect.top) / rect.height) * (y1 - y0);
      const [width, height] = map.size;
      at.point(x < 0 || y < 0 || x >= width || y >= height ? null : { x, y });
    });
    view.addEventListener("pointerleave", () => at.point(null));
    const zoomButton = (label: string, className: string, by: number): HTMLButtonElement =>
      el("button", className, { type: "button", title: label, onclick: () => this.setZoom(this.zoom + by), attrs: { "aria-label": label } }, label);
    return el(
      "div",
      "lw-area",
      {},
      el(
        "div",
        "lw-view-box",
        {},
        view,
        at.el,
        el("div", "lw-zoom", {}, zoomButton(worldText("zoomIn"), "is-in", 1), zoomButton(worldText("zoomOut"), "is-out", -1)),
        here && this.over.possible && el("button", "lw-lay", { type: "button", onclick: () => this.over.lay() }, worldText("layOver")),
      ),
      el("div", "lw-people", {}, this.mateBox(), ...(people.length ? people : [el("p", "lw-empty", {}, worldText("nobodyLives"))])),
    );
  }

  show(pick: number | string, x: number, y: number): void {
    this.picked = pick;
    this.middle = [x, y];
    if (this.zoom === 0) this.zoom = 1;
    for (const mark of this.sheet?.querySelectorAll<HTMLElement>("[data-pick]") ?? []) {
      mark.classList.toggle("is-picked", mark.dataset.pick === String(pick));
    }
    this.place();
  }

  setZoom(zoom: number): void {
    this.zoom = Math.min(MAP_ZOOMS.length - 1, Math.max(0, zoom));
    this.place();
  }

  place(): void {
    if (!this.sheet) return;
    const scale = MAP_ZOOMS[this.zoom]!;
    const [fx, fy] = this.fraction(...this.middle);
    const offset = (f: number): number => Math.min(0, Math.max(1 - scale, 0.5 - f * scale));
    this.sheet.style.width = this.sheet.style.height = `${scale * 100}%`;
    this.sheet.style.left = `${offset(fx) * 100}%`;
    this.sheet.style.top = `${offset(fy) * 100}%`;
    this.sheet.dataset.zoom = String(this.zoom);
  }

  drag(view: HTMLDivElement): void {
    view.onwheel = (e) => {
      e.preventDefault();
      this.setZoom(this.zoom + (e.deltaY < 0 ? 1 : -1));
    };
    view.onpointerdown = (down) => {
      if (this.zoom === 0 || down.button !== 0) return;
      view.setPointerCapture(down.pointerId);
      const [x0, y0, x1, y1] = this.c.model.data.map(this.shown)!.rect;
      const scale = MAP_ZOOMS[this.zoom]!;
      const half = 0.5 / scale;
      const clamp = (v: number, min: number, max: number): number => Math.min(max - (max - min) * half, Math.max(min + (max - min) * half, v));
      this.middle = [clamp(this.middle[0], x0, x1), clamp(this.middle[1], y0, y1)];
      let { clientX, clientY } = down;
      view.onpointermove = (move) => {
        const width = view.getBoundingClientRect().width * scale;
        this.middle = [
          clamp(this.middle[0] - ((move.clientX - clientX) / width) * (x1 - x0), x0, x1),
          clamp(this.middle[1] + ((move.clientY - clientY) / width) * (y1 - y0), y0, y1),
        ];
        ({ clientX, clientY } = move);
        this.place();
      };
      view.onpointerup = view.onpointercancel = () => {
        view.onpointermove = null;
      };
    };
  }

  world(): HTMLElement {
    const { model, act } = this.c;
    const pick = (mapId: number): void => {
      this.shown = mapId;
      this.tab = "area";
      this.zoom = 0;
      this.picked = 0;
      this.render();
    };
    const far = [4e4, 40009, 40010, 40011, 40005, 50001, 50002, 50003, 50004].filter((mapId) => model.data.map(mapId));
    const own = model.data.mapIds.filter((mapId) => mapId > LAST_ORIGINAL_MAP);
    const choice = (mapId: number, note?: string): HTMLButtonElement =>
      el(
        "button",
        "lw-choice",
        { type: "button", onclick: () => pick(mapId), attrs: { "aria-current": String(mapId === model.mapId) } },
        el("i", "lw-service is-travel"),
        el("span", "", {}, model.mapName(mapId)),
        note && el("small", "", {}, note),
        ...landMarks(this.c, mapId),
      );
    return el(
      "div",
      "lw-world",
      {},
      landsMap(this.c, (mapId) => (mapId === model.mapId ? "here" : "open"), pick, model.mapId),
      el(
        "div",
        "lw-people",
        {},
        this.mateBox(),
        el("p", "lw-count", {}, worldText("captains")),
        ...far.map((mapId) => choice(mapId)),
        ...own.map((mapId) => {
          const closed = !this.c.hasMap(mapId);
          return el(
            "div",
            "lw-own",
            {},
            choice(mapId, levelText(this.c.gates()?.on(mapId)?.minLevel ?? 1)),
            el(
              "button",
              "lw-small",
              { type: "button", onclick: () => act.toOwnMap(mapId), disabled: closed, ...(closed && { title: worldText("notInWeb") }) },
              worldText("travel"),
            ),
          );
        }),
      ),
    );
  }

  points(): HTMLElement {
    const { model, act } = this.c;
    const list = el("div", "lw-points");
    for (const point of model.points) {
      if (!point.mapId) {
        list.append(el("div", "lw-point is-empty", {}, el("span", "", {}, worldText("emptyPlace"))));
        continue;
      }
      const isDefault = point.slot === model.defaultPoint;
      const closed = !this.c.hasMap(point.mapId);
      const name = model.mapName(point.mapId);
      const small = (label: string, onclick: () => void, props: { disabled?: boolean; title?: string } = {}): HTMLButtonElement =>
        el("button", "lw-small", { type: "button", onclick, ...props }, label);
      list.append(
        el(
          "div",
          "lw-point",
          { attrs: { "data-slot": String(point.slot) } },
          el("span", "", {}, el("b", "", {}, name), isDefault && el("small", "", {}, worldText("risesHere", { map: name }))),
          small(worldText("travel"), () => act.warpToPoint(point.slot), { disabled: closed, ...(closed && { title: worldText("notInWeb") }) }),
          !isDefault && small(worldText("riseHere"), () => act.defaultPoint(point.slot), { title: worldText("riseHereHint") }),
        ),
      );
    }
    return el("div", "lw-points-page", {}, list);
  }
}
