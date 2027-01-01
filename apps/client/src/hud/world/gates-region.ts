import { dataText, namespace } from "../../i18n/i18n.js";
import { gateTexts } from "../../data/gate-texts.js";
import { el } from "../../ui/dom.js";

export interface ClosedGate {
  map: number;
  to: number;
  at: [x: number, y: number, z: number];
  turn: number;
  front: number;
  name: string;
}

export type RegionState = "open" | "closed" | "here" | "land" | string;

export interface RegionPlace {
  map: number;
  name: string;
  state: RegionState;
  signs?: Node[];
}

const gateText = namespace("gates", gateTexts);

export const closedGates: ClosedGate[] = [{ map: 40003, to: 40012, at: [912, 17.84, -334.2], turn: 0, front: -1, name: "Mist Forest" }];

export const closedGateName = (gate: ClosedGate): string => dataText(`map.${gate.to}`, gate.name);

export const closedGateMarks = (mapId: number): { x: number; y: number; label: string }[] =>
  closedGates
    .filter((gate) => gate.map === mapId)
    .map((gate) => ({ x: gate.at[0], y: -gate.at[2], label: `${closedGateName(gate)}\n${gateText("locked")}` }));

export const lockedText = (): string => gateText("locked");
export const levelText = (level: number): string => gateText("minLevel", { level });

/** Maps without one, as most of our own, are only in the list beside the picture: it has no room for the names of all. */
const REGION_SPOTS: Record<number, [number, number]> = {
  40003: [0.454, 0.5243],
  40006: [0.377, 0.7172],
  40002: [0.443, 0.8562],
  40001: [0.187, 0.7305],
  50001: [0.187, 0.885],
  40012: [0.5664, 0.6828],
  60001: [0.79, 0.4],
  60002: [0.66, 0.84],
};

/** Our own maps, of the server's custom-maps.json, have ids above this. */
export const LAST_ORIGINAL_MAP = 60000;
export const REGION_LANDS = [40003, 40006, 40002, 40001];
const REGION_RING_MAP = 40012;

export function createRegionMap(places: RegionPlace[], pick: (mapId: number) => void, current: number): HTMLDivElement {
  const region = el("div", "lw-region");
  for (const { map, name, state, signs = [] } of places) {
    const spot = REGION_SPOTS[map];
    if (!spot) continue;
    const place =
      state === "land"
        ? el("div", "lw-place is-land", { attrs: { "data-map": String(map) } }, el("span", "", {}, name))
        : el(
            "button",
            `lw-place is-${state}`,
            {
              type: "button",
              disabled: state === "closed",
              onclick: () => pick(map),
              attrs: { "aria-pressed": String(map === current), "data-map": String(map) },
            },
            el("i"),
            el("span", "", {}, name),
            ...signs,
          );
    place.style.left = `${spot[0] * 100}%`;
    place.style.top = `${spot[1] * 100}%`;
    region.append(place);
    if (map === REGION_RING_MAP) {
      const ring = el("i", "lw-region-ring");
      ring.style.left = place.style.left;
      ring.style.top = place.style.top;
      region.append(ring);
    }
    if (state === "land") region.prepend(el("i", "lw-bare"));
  }
  return region;
}
