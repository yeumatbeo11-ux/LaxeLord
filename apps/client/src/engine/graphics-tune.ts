import { QUALITY_PROFILES } from "../app/quality.js";
import type { Device, GraphicsLook, GraphicsSettings } from "./graphics-settings.js";

const VIEW_BUDGETS: [number, number, number, number, number][] = [
  [72, 60, 72000, 24, 120],
  [100, 100, 160000, 40, 200],
  [140, 250, 400000, 80, 400],
  [180, 350, 600000, 100, 550],
  [Infinity, 450, 900000, 120, 700],
];

const EFFECT_LEVELS = {
  low: { level: `phone`, range: 60, density: 0.6 },
  medium: { level: `tablet`, range: 90, density: 0.85 },
  high: { level: `desktop`, range: Infinity, density: 1 },
} as const;

const tallTier = (look: GraphicsLook): 0 | 1 | 2 => (look.effects === `high` ? (look.view >= 220 ? 2 : 1) : 0);
const TALL_SCALE = [1, 1.4, 2];
const waterTier = (look: GraphicsLook): 0 | 1 | 2 => (look.effects === `low` ? (look.resolution < 100 ? 0 : 1) : 2);
const RENDER_FAR = 7000;
const LIGHT_FAR = 1800;

export interface GraphicsTargets {
  assets: { tune(o: Record<string, unknown>): Promise<unknown> };
  renderer: { tune(o: Record<string, unknown>): void };
  players: { tune(o: { limit: number; textures: GraphicsLook["textures"] }): void };
  effects: { tune(level: string): void };
  mapFx(o: { range: number; density: number }): void;
  shops(count: number): void;
  light?: (tier: number, smooth: boolean) => void;
}

function applyLook(look: GraphicsLook, device: Device, to: GraphicsTargets): void {
  const [, maxDraws, maxTriangles, rough, drawCalls] = VIEW_BUDGETS.find(([upTo]) => look.view <= upTo)!;
  const effects = EFFECT_LEVELS[look.effects];
  const tuneRenderer = () =>
    to.renderer.tune({
      far: look.light ? LIGHT_FAR : RENDER_FAR,
      maxDpr: look.light ? 1 : QUALITY_PROFILES[device].maxDpr,
      actorRange: look.people,
      labelRange: look.names,
      animated: look.crowd,
      drawCalls,
      resolution: look.resolution / 100,
    });
  to.players.tune({ limit: Math.max(look.crowd, Math.min(60, Math.round(look.crowd * 1.6))), textures: look.textures });
  to.effects.tune(effects.level);
  to.mapFx({ range: Math.min(look.view, effects.range), density: effects.density });
  to.shops(look.crowd > 40 ? Math.round(look.crowd / 2) : Math.max(2, Math.round(look.crowd * 0.55 - 8)));
  to.assets
    .tune({
      view: look.view,
      maxDraws,
      maxTriangles,
      rough,
      small: look.plants / 100,
      water: waterTier(look),
      ...(to.light && { tall: TALL_SCALE[tallTier(look)] }),
      textures: look.textures,
    })
    .then(tuneRenderer);
  to.light?.(tallTier(look), look.smooth);
  tuneRenderer();
}

export function followGraphics(settings: GraphicsSettings, to: GraphicsTargets): () => void {
  let last = ``;
  const apply = () => {
    const { look } = settings;
    const text = JSON.stringify(look);
    if (text !== last) applyLook(look, settings.device, to);
    last = text;
  };
  apply();
  return settings.onChange(apply);
}
