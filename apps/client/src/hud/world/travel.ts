import { button, el } from "../../ui/dom.js";
import type { Portal, WorldContext } from "./context.js";
import { landsMap } from "./map-window.js";
import { worldText } from "./texts.js";
import { WorldWindow } from "./window.js";

export class TravelWindow {
  c: Pick<WorldContext, "model" | "act" | "hasMap" | "marks">;
  window: WorldWindow;
  portal: Portal | null = null;
  to = 0;

  constructor(c: TravelWindow["c"], onClose: () => void) {
    this.c = c;
    this.window = new WorldWindow("lw-travel", worldText("travel"), onClose);
  }

  open(portal: Portal, to?: number): void {
    this.portal = portal;
    this.window.el.hidden = false;
    const open = this.c.model.destinations(portal).filter((d) => this.c.hasMap(d.portal.map));
    this.to = to ?? (open.length === 1 ? open[0]!.portal.map : 0);
    this.render();
  }

  close(): void {
    this.window.el.hidden = true;
  }

  changed(): void {
    if (this.window.isOpen) this.render();
  }

  render(): void {
    const { model } = this.c;
    const destinations = model.destinations(this.portal!);
    const { body, foot } = this.window;
    const chosen = destinations.find((d) => d.portal.map === this.to);
    const pick = (mapId: number): void => {
      if (destinations.some((d) => d.portal.map === mapId)) {
        this.to = mapId;
        this.render();
      }
    };
    body.replaceChildren(
      landsMap(
        this.c,
        (mapId) =>
          mapId === model.mapId ? "here" : destinations.some((d) => d.portal.map === mapId) && this.c.hasMap(mapId) ? "open" : "closed",
        pick,
        this.to,
      ),
      el(
        "div",
        "lw-people",
        {},
        el("p", "lw-count", {}, worldText("whereTo")),
        ...destinations.map((d) => {
          const closed = !this.c.hasMap(d.portal.map);
          return el(
            "button",
            "lw-choice",
            { type: "button", disabled: closed, onclick: () => pick(d.portal.map), attrs: { "aria-current": String(d.portal.map === this.to) } },
            el("i", "lw-service is-travel"),
            el("span", "", {}, model.mapName(d.portal.map)),
            el("small", "", {}, closed ? worldText("notOpen") : worldText("gold", { n: d.fee })),
          );
        }),
        el("p", "lw-purse", {}, el("i", "lw-coin"), worldText("gold", { n: model.self.money })),
      ),
    );
    const go = button(chosen ? worldText("travelFor", { n: chosen.fee }) : worldText("travel"), "is-main", () => {
      if (chosen) {
        go.disabled = true;
        this.c.act.travel(this.portal!.id, chosen.portal.id);
      }
    });
    const broke = !!chosen && model.self.money < chosen.fee;
    go.disabled = !chosen || broke;
    foot.replaceChildren(broke ? el("p", "lx-error", {}, worldText("notEnoughGold")) : "", go);
  }
}
