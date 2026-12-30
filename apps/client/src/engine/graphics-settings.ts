import type { Unfocused } from "./power.js";

export type Device = "phone" | "tablet" | "desktop";
export type GraphicsStyle = "standard" | "reimagined";
export type GraphicsPreset = "auto" | "custom" | "light" | "low" | "medium" | "high" | "ultra";

export interface GraphicsLook {
  view: number;
  people: number;
  names: number;
  resolution: number;
  textures: "small" | "large";
  smooth: boolean;
  plants: number;
  effects: "low" | "medium" | "high";
  crowd: number;
  /** For several accounts on one computer: one pixel per pixel of the page on any screen, and near fog. */
  light: boolean;
}

export type LookKey = keyof GraphicsLook;

export interface GraphicsExtras {
  style: GraphicsStyle;
  fps: number;
  unfocused: Unfocused;
  showFps: boolean;
  outline: "auto" | "all" | "target" | "off";
  roles: boolean;
  bubbles: boolean;
  npcTalk: boolean;
  onward: boolean;
}

export type ExtraKey = keyof GraphicsExtras;

export interface GraphicsSaved extends GraphicsExtras {
  preset: GraphicsPreset;
  own: GraphicsLook | null;
}

const LOOK_CHOICES: { [K in LookKey]: GraphicsLook[K][] } = {
  view: [50, 72, 100, 140, 180, 220, 300],
  people: [600, 1100, 1500, 1700],
  names: [300, 600, 800, 1000, 1500],
  resolution: [50, 67, 80, 100, 125, 150],
  textures: [`small`, `large`],
  smooth: [false, true],
  plants: [50, 100, 150],
  effects: [`low`, `medium`, `high`],
  crowd: [10, 25, 40, 60, 100],
  light: [false, true],
};

const EXTRA_CHOICES: { [K in ExtraKey]: GraphicsExtras[K][] } = {
  style: [`standard`, `reimagined`],
  fps: [0, 120, 60, 30, 15],
  unfocused: [`sleep`, `eco`, `normal`],
  showFps: [false, true],
  outline: [`auto`, `all`, `target`, `off`],
  roles: [true, false],
  bubbles: [true, false],
  npcTalk: [true, false],
  onward: [true, false],
};

const DEVICE_LOOKS: Record<Device, GraphicsLook> = {
  phone: { view: 72, people: 1100, names: 600, resolution: 100, textures: `small`, smooth: false, plants: 100, effects: `low`, crowd: 25, light: false },
  tablet: { view: 100, people: 1500, names: 800, resolution: 100, textures: `small`, smooth: true, plants: 100, effects: `medium`, crowd: 40, light: false },
  desktop: { view: 140, people: 1700, names: 1000, resolution: 100, textures: `large`, smooth: true, plants: 100, effects: `high`, crowd: 60, light: false },
};

const PRESET_LOOKS: Record<"light" | "low" | "medium" | "high" | "ultra", GraphicsLook> = {
  light: { view: 50, people: 600, names: 300, resolution: 100, textures: `small`, smooth: false, plants: 50, effects: `low`, crowd: 10, light: true },
  low: { view: 72, people: 1100, names: 600, resolution: 80, textures: `small`, smooth: false, plants: 50, effects: `low`, crowd: 25, light: false },
  medium: { view: 100, people: 1500, names: 800, resolution: 100, textures: `small`, smooth: true, plants: 100, effects: `medium`, crowd: 40, light: false },
  high: { view: 140, people: 1700, names: 1000, resolution: 100, textures: `large`, smooth: true, plants: 100, effects: `high`, crowd: 60, light: false },
  ultra: { view: 220, people: 1700, names: 1500, resolution: 125, textures: `large`, smooth: true, plants: 150, effects: `high`, crowd: 100, light: false },
};

const LIGHT_FPS = 30;

const REIMAGINED_VIEW: Record<number, number> = { 140: 180, 220: 300 };

const DEVICE_LIMITS: Record<Device, Partial<GraphicsLook>> = {
  phone: { view: 100, people: 1500, names: 1000, resolution: 100, textures: `small`, plants: 100, crowd: 40, light: false },
  tablet: { view: 140, resolution: 125, crowd: 60, light: false },
  desktop: {},
};

export const RESTART_KEYS: readonly LookKey[] = [`smooth`];

const LOOK_KEYS = Object.keys(LOOK_CHOICES) as LookKey[];

const DEFAULT_SAVED: GraphicsSaved = {
  preset: `auto`,
  own: null,
  style: `standard`,
  fps: 0,
  unfocused: `sleep`,
  showFps: false,
  outline: `auto`,
  roles: true,
  bubbles: true,
  npcTalk: true,
  onward: true,
};

export function choicesFor<K extends LookKey>(key: K, device: Device): GraphicsLook[K][] {
  const all = LOOK_CHOICES[key];
  const limit = DEVICE_LIMITS[device][key];
  return limit === undefined ? all : all.slice(0, all.indexOf(limit as GraphicsLook[K]) + 1);
}

function clampChoice(look: GraphicsLook, key: LookKey, device: Device): void {
  const list = choicesFor(key, device) as unknown[];
  if (!list.includes(look[key])) (look as unknown as Record<string, unknown>)[key] = list[list.length - 1];
}

function resolveLook(saved: GraphicsSaved, device: Device): GraphicsLook {
  const look: GraphicsLook = {
    ...(saved.preset === `auto`
      ? DEVICE_LOOKS[device]
      : saved.preset === `custom`
        ? (saved.own ?? DEVICE_LOOKS[device])
        : PRESET_LOOKS[saved.preset]),
  };
  if (saved.style === `reimagined` && saved.preset !== `custom` && device === `desktop`) look.view = REIMAGINED_VIEW[look.view] ?? look.view;
  for (const key of LOOK_KEYS) clampChoice(look, key, device);
  return look;
}

export const isSlowChoice = (key: LookKey, value: unknown, device: Device, style: GraphicsStyle = `standard`): boolean =>
  (LOOK_CHOICES[key] as unknown[]).indexOf(value) > (LOOK_CHOICES[key] as unknown[]).indexOf(resolveLook({ ...DEFAULT_SAVED, style }, device)[key]);

/** The light preset caps the frames without touching the player's own limit, which is back with any other preset. */
const fpsOf = ({ preset, fps }: GraphicsSaved): number => (preset === `light` ? Math.min(fps || LIGHT_FPS, LIGHT_FPS) : fps);

const customized = <K extends LookKey>(saved: GraphicsSaved, device: Device, key: K, value: GraphicsLook[K]): GraphicsSaved => ({
  ...saved,
  fps: fpsOf(saved),
  preset: `custom`,
  own: { ...resolveLook(saved, device), [key]: value },
});

function parseSaved(text: string | null): GraphicsSaved {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text ?? `null`);
  } catch {
    return DEFAULT_SAVED;
  }
  if (typeof parsed != `object` || !parsed) return DEFAULT_SAVED;
  const raw = parsed as Record<string, unknown>;
  const own = raw.own;
  const saved: GraphicsSaved = { ...DEFAULT_SAVED };
  for (const key of Object.keys(EXTRA_CHOICES) as ExtraKey[]) {
    if ((EXTRA_CHOICES[key] as unknown[]).includes(raw[key])) Object.assign(saved, { [key]: raw[key] });
  }
  if (typeof own == `object` && own) {
    const look: GraphicsLook = { ...PRESET_LOOKS.medium };
    for (const key of LOOK_KEYS) {
      const value = (own as Record<string, unknown>)[key];
      if ((LOOK_CHOICES[key] as unknown[]).includes(value)) (look as unknown as Record<string, unknown>)[key] = value;
    }
    saved.own = look;
  }
  const preset = raw.preset;
  if (typeof preset == `string` && (Object.hasOwn(PRESET_LOOKS, preset) || (preset === `custom` && saved.own))) saved.preset = preset as GraphicsPreset;
  return saved;
}

const STORAGE_KEY = `laxe.graphics`;

const localStore = (): Storage | null => {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
};

export class GraphicsSettings {
  device: Device;
  saved: GraphicsSaved;
  touched: boolean;
  heard = new Set<(s: GraphicsSettings) => void>();
  store: Storage | null;

  constructor(device: Device, fixed = false, store: Storage | null = localStore()) {
    this.device = device;
    this.store = fixed ? null : store;
    let text: string | null = null;
    try {
      text = this.store?.getItem(STORAGE_KEY) ?? null;
    } catch {
    }
    this.saved = parseSaved(text);
    this.touched = fixed || text !== null;
  }

  get chosen(): boolean {
    return this.touched;
  }

  get now(): GraphicsSaved {
    return this.saved;
  }

  get look(): GraphicsLook {
    return resolveLook(this.saved, this.device);
  }

  get fps(): number {
    return fpsOf(this.saved);
  }

  preset(p: GraphicsPreset): void {
    this.set({ ...this.saved, preset: p });
  }

  change<K extends LookKey>(k: K, v: GraphicsLook[K]): void {
    if (this.look[k] !== v) this.set(customized(this.saved, this.device, k, v));
  }

  extra<K extends ExtraKey>(k: K, v: GraphicsSaved[K]): void {
    const next: GraphicsSaved = { ...this.saved, [k]: v };
    // More frames than the light preset gives: the player's own choice from here on.
    if (fpsOf(next) !== next.fps && k === `fps`) Object.assign(next, { preset: `custom`, own: this.look });
    this.set(next);
  }

  onChange(fn: (s: GraphicsSettings) => void): () => void {
    this.heard.add(fn);
    return () => void this.heard.delete(fn);
  }

  set(saved: GraphicsSaved): void {
    this.saved = saved;
    this.touched = true;
    try {
      this.store?.setItem(STORAGE_KEY, JSON.stringify(saved));
    } catch {
    }
    for (const fn of this.heard) fn(this);
  }
}
