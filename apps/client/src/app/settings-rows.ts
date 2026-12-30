import { namespace, type Values } from "../i18n/i18n.js";
import { GRAPHICS_TEXTS } from "../i18n/texts/graphics.js";
import { FIRSTLOOK_TEXTS } from "../i18n/texts/firstlook.js";
import { setText, el, button } from "../ui/dom.js";
import { switchRow } from "../ui/settings-widgets.js";
import { mountsSetting } from "./mounts-setting.js";
import { choicesFor, isSlowChoice, RESTART_KEYS } from "../engine/graphics-settings.js";
import type { ExtraKey, GraphicsPreset, GraphicsSettings, LookKey } from "../engine/graphics-settings.js";
import type { Sound } from "../audio/sound.js";
import type { CameraSettings } from "./camera-settings.js";

type GraphicsKey = keyof typeof GRAPHICS_TEXTS;
const graphics = namespace("graphics", GRAPHICS_TEXTS);
const graphicsText = (key: string, values?: Values): string => graphics(key as GraphicsKey, values);

interface Row {
  key: string;
  el: HTMLElement;
  draw(): void;
}

export function soundAndCameraRows({ sound, camera }: { sound: Sound; camera: CameraSettings }): {
  sound: HTMLElement[];
  camera: HTMLElement[];
} {
  const slider = (label: string, get: () => number, set: (v: number) => void, done?: () => void): { el: HTMLElement; draw(): void } => {
    const input = el("input", "", { type: "range", min: "0", max: "100", step: "1" });
    const value = el("output");
    input.oninput = () => set(Number(input.value) / 100);
    input.onchange = () => done?.();
    input.onkeydown = (e) => {
      if (/^(Arrow|Page|Home|End)/.test(e.key)) e.stopPropagation();
    };
    return {
      el: el("label", "cf-row", {}, el("span", "", {}, label), input, value),
      draw: () => {
        const now = String(Math.round(get() * 100));
        if (input.value !== now) input.value = now;
        input.style.setProperty("--at", now);
        setText(value, now);
      },
    };
  };
  const cameraRow = (key: "edge" | "invertX" | "invertY"): HTMLButtonElement =>
    switchRow(graphicsText(key), () => camera.get(key), (on) => camera.set(key, on)).el;
  const edge = cameraRow("edge");
  edge.classList.add("only-mouse");
  const levels = [
    slider(graphicsText("music"), () => sound.settings.music, (music) => sound.set({ music })),
    slider(
      graphicsText("sounds"),
      () => sound.settings.effects,
      (v) => sound.set({ effects: v, ui: v }),
      () => sound.ui("click"),
    ),
  ];
  const rows = [switchRow(graphicsText("allSound"), () => !sound.settings.muted, (on) => sound.set({ muted: !on })), ...levels];
  function draw(): void {
    for (const row of rows) row.draw();
    for (const row of levels) row.el.classList.toggle("is-silent", sound.settings.muted);
  }
  sound.onChange(draw);
  draw();
  for (const row of rows) row.el.classList.add("is-wide");
  return { sound: rows.map((r) => r.el), camera: [cameraRow("invertY"), cameraRow("invertX"), edge] };
}

const metresText = (n: number): string => graphicsText("metres", { n });
const PLANT_NAMES: Record<string, string> = { 50: "near", 100: "normal", 150: "far" };

const LOOK_ROWS: { key: LookKey; name: (v: never) => string }[] = [
  { key: "view", name: (v: number) => metresText(v) },
  { key: "people", name: (v: number) => (v === 1700 ? graphicsText("all") : metresText(v / 25)) },
  { key: "names", name: (v: number) => metresText(v / 25) },
  { key: "crowd", name: (v: number) => graphicsText("nearest", { n: v }) },
  { key: "resolution", name: (v: number) => graphicsText("percent", { n: v }) },
  { key: "plants", name: (v: number) => graphicsText(PLANT_NAMES[String(v)]!) },
  { key: "effects", name: (v: string) => graphicsText(v) },
  { key: "textures", name: (v: string) => graphicsText(v === "large" ? "high" : "low") },
  { key: "smooth", name: (v: boolean) => graphicsText(v ? "on" : "off") },
];

const EXTRA_ROWS: { key: ExtraKey; names: [value: unknown, name: string | number][] }[] = [
  { key: "style", names: [["standard", "standard"], ["reimagined", "reimagined"]] },
  { key: "outline", names: [["auto", "automatic"], ["all", "targetAndMouse"], ["target", "targetOnly"], ["off", "off"]] },
  { key: "roles", names: [[true, "on"], [false, "off"]] },
  { key: "bubbles", names: [[true, "on"], [false, "off"]] },
  { key: "npcTalk", names: [[true, "on"], [false, "off"]] },
  { key: "onward", names: [[true, "on"], [false, "off"]] },
  { key: "fps", names: [[0, "noLimit"], [120, 120], [60, 60], [30, 30], [15, 15]] },
  { key: "unfocused", names: [["sleep", "sleep"], ["eco", "eco"], ["normal", "normal"]] },
  { key: "showFps", names: [[false, "off"], [true, "on"]] },
];

const PRESETS: GraphicsPreset[] = ["auto", "low", "medium", "high", "ultra", "light"];
const NAME_ROWS = ["names", "outline", "roles", "bubbles", "npcTalk"];

export function graphicsRows({
  settings,
  waiting,
  restart,
  compare,
}: {
  settings: GraphicsSettings;
  waiting: () => boolean;
  restart: () => void;
  compare?: () => void;
}): { graphics: HTMLElement[]; names: HTMLElement[]; note: HTMLElement } {
  let ids = 0;
  const labelParts = (key: string, needsRestart: boolean): (string | false | HTMLElement)[] => [
    graphicsText(key),
    needsRestart && el("em", "", {}, " *"),
  ];
  const selectRow = (key: string, needsRestart: boolean, names: string[], get: () => number, set: (i: number) => void) => {
    const field = el("select", "lx-drop gx-select", { id: `gx-${ids++}` }, ...names.map((name, i) => el("option", "", { value: String(i) }, name)));
    const label = el("label", "", { htmlFor: field.id }, ...labelParts(key, needsRestart));
    field.onchange = () => set(Number(field.value));
    return {
      key,
      el: el("div", "gx-row", {}, label, field),
      label: label as HTMLElement,
      field: field as HTMLSelectElement | HTMLButtonElement,
      draw() {
        field.value = String(get());
      },
    };
  };
  const toggleRow = (key: string, needsRestart: boolean, get: () => boolean, set: (on: boolean) => void) => {
    const label = el("span", "", {}, ...labelParts(key, needsRestart));
    const { el: row, draw } = switchRow(label, get, set);
    return { key, el: row as HTMLElement, label: label as HTMLElement, field: row as HTMLSelectElement | HTMLButtonElement, draw };
  };
  const look = settings.look as unknown as Record<string, unknown>;
  const lookRows: Row[] = LOOK_ROWS.map(({ key, name }) => {
    const choices = choicesFor(key, settings.device) as unknown[];
    const needsRestart = RESTART_KEYS.includes(key);
    const slow = el("em", "gx-slow", {}, ` ${graphicsText("slow")}`);
    const change = (v: unknown): void => settings.change(key, v as never);
    const current = (): unknown => (settings.look as unknown as Record<string, unknown>)[key];
    const row =
      typeof look[key] === "boolean"
        ? toggleRow(key, needsRestart, () => current() === true, change)
        : selectRow(
            key,
            needsRestart,
            choices.map((v) => name(v as never)),
            () => choices.indexOf(current()),
            (i) => change(choices[i]),
          );
    row.field.disabled = choices.length < 2;
    row.label.append(slow);
    return {
      ...row,
      draw() {
        row.draw();
        slow.hidden = !isSlowChoice(key, current(), settings.device, settings.now.style);
      },
    };
  });
  const now = (key: ExtraKey): unknown => (key === "fps" ? settings.fps : (settings.now as unknown as Record<string, unknown>)[key]);
  const extraRows: Row[] = EXTRA_ROWS.map(({ key, names }) =>
    typeof now(key) === "boolean"
      ? toggleRow(key, false, () => now(key) === true, (on) => settings.extra(key, on as never))
      : selectRow(
          key,
          key === "style",
          names.map(([, name]) => (typeof name === "number" ? String(name) : graphicsText(name))),
          () => names.findIndex(([value]) => value === now(key)),
          (i) => settings.extra(key, names[i]![0] as never),
        ),
  );
  const all: Row[] = [
    ...extraRows.filter((r) => r.key === "style"),
    ...lookRows.flatMap((r) => (r.key === "crowd" ? [r, { key: "hideOthers", el: mountsSetting.line(switchRow), draw() {} }] : [r])),
    ...extraRows.filter((r) => r.key !== "style"),
  ];
  const pick = (names: boolean): HTMLElement[] => all.filter((r) => NAME_ROWS.includes(r.key) === names).map((r) => r.el);
  const presets = PRESETS.map((preset) => ({ preset, el: button(graphicsText(preset), preset === "light" ? "gx-preset is-light" : "gx-preset", () => settings.preset(preset)) }));
  const what = el("p", "gx-what is-wide", { attrs: { role: "status" } });
  const again = button(graphicsText("restart"), "gx-again", restart);
  const note = el("p", "gx-note is-wide", {}, graphicsText("restartNote"), again);
  const [style, ...rest] = pick(false);
  const isSwitch = (row: HTMLElement): number => Number(row.matches(".cf-switch"));
  rest.sort((a, b) => isSwitch(a) - isSwitch(b));
  const film = compare && el("div", "gx-film", {}, button(namespace("firstlook", FIRSTLOOK_TEXTS)("compare"), "gx-compare", compare));
  function draw(): void {
    const { preset } = settings.now;
    for (const p of presets) p.el.setAttribute("aria-pressed", String(p.preset === preset));
    setText(what, preset === "custom" ? graphicsText("custom") : preset === "auto" ? graphicsText("chosen") : "");
    for (const row of all) row.draw();
    again.hidden = !waiting();
    note.classList.toggle("is-waiting", !again.hidden);
  }
  settings.onChange(draw);
  draw();
  return {
    graphics: [
      style!,
      ...(film ? [film] : []),
      el("div", "gx-presets is-wide", { attrs: { role: "group", "aria-label": graphicsText("preset") } }, ...presets.map((p) => p.el)),
      what,
      ...rest,
    ],
    names: pick(true),
    note,
  };
}
