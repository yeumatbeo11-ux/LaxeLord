export const FX = {
  flame: 1,
  blueFlame: 2,
  stones: 10,
  dust: 11,
  bones: 28,
  dark: 12,
  casts: 13,
  sweep: 14,
  bigSweep: 15,
  sphere: 16,
  cross: 17,
  brand: 18,
  gathers: 19,
  bursts: 20,
  souls: 21,
  lightComes: 22,
  column: 23,
  orb: 24,
  mended: 25,
  mage: 26,
  rest: 27,
} as const;

export const SOUND = {
  stones: 90011,
  slam: 90012,
  crush: 90013,
  guard: 90014,
  brand: 90015,
  mended: 90016,
  pulse: 90017,
  sweep: 90018,
  gate: 90022,
  flame: 90023,
  won: 90024,
} as const;

const TOSS_VOICES = [90101, 90102];
const FRONT_VOICES = [90111, 90112];
const OUT_VOICES = [90121, 90122];
const TOGETHER_VOICES = [90131, 90132];
const LIGHT_VOICES = [90141, 90142];

const KIND_VOICES: Record<string, number[]> = {
  out: OUT_VOICES,
  front: FRONT_VOICES,
  together: TOGETHER_VOICES,
  light: LIGHT_VOICES,
};
const MOVE_VOICES: Record<string, number[]> = {
  boneToss: TOSS_VOICES,
  cleaverSweep: FRONT_VOICES,
  ironGuard: FRONT_VOICES,
  graveSlam: OUT_VOICES,
  soulCrush: TOGETHER_VOICES,
  lightsOut: LIGHT_VOICES,
};

export const MODEL_TEMPLATES: Record<number, number> = {
  51103400: 10051,
  51103700: 30008,
  51103800: 10192,
  51103900: 10200,
  51104100: 51104100,
  51104200: 10192,
  51104400: 51104400,
  51104500: 10250,
  51104600: 10091,
};

export const moveVoices = (m: { move: string; kind: string }): number[] | undefined =>
  MOVE_VOICES[m.move] ?? KIND_VOICES[m.kind];

export const BOSS_VOICES = { tanise: 90201, gordon: 90202, wraith: 90203, hero: 90203 } as const;

export const BOSS_SOUND = 17011;

export const BOSS_HURT_SOUNDS = { tanise: 34024, gordon: 34024, wraith: 34020 } as const;

export interface MoveVisual {
  fx: number;
  scale: number;
  sound?: number;
}
export interface BossMove {
  icon: string;
  own?: boolean;
  throws?: { size: number; ms: number };
  cast?: MoveVisual;
  done?: MoveVisual;
  blow?: { fx: number[]; scale: number; sound: number };
}

export const BOSS_MOVES: Record<string, BossMove> = {
  boneToss: { icon: "out", throws: { size: 2.3, ms: 1100 }, blow: { fx: [FX.bones], scale: 1.6, sound: SOUND.stones } },
  cleaverSweep: { icon: "front", done: { fx: FX.bigSweep, scale: 2.2, sound: SOUND.sweep } },
  cagedSouls: { icon: "soul", cast: { fx: FX.gathers, scale: 1.4 } },
  ironGuard: {
    icon: "shield",
    cast: { fx: FX.sphere, scale: 1.6 },
    done: { fx: FX.cross, scale: 1.8, sound: SOUND.guard },
  },
  graveSlam: {
    icon: "out",
    cast: { fx: FX.casts, scale: 2 },
    blow: { fx: [FX.dark, FX.dust], scale: 3, sound: SOUND.slam },
  },
  soulBrand: { icon: "brand", cast: { fx: FX.casts, scale: 1.6 } },
  soulCrush: {
    icon: "together",
    cast: { fx: FX.gathers, scale: 1.8 },
    blow: { fx: [FX.bursts], scale: 2.2, sound: SOUND.crush },
  },
  rise: { icon: "rise", cast: { fx: FX.casts, scale: 2 } },
  lightsOut: { icon: "light" },
  orbPulse: { icon: "pulse", own: true },
  greedyBite: { icon: "front", done: { fx: FX.sweep, scale: 1.5, sound: SOUND.sweep } },
  chainSwing: { icon: "front", done: { fx: FX.bigSweep, scale: 1.7, sound: SOUND.sweep } },
  graveCut: { icon: "front", done: { fx: FX.bigSweep, scale: 1.7, sound: SOUND.sweep } },
  boneHail: {
    icon: "out",
    throws: { size: 1.4, ms: 850 },
    cast: { fx: FX.mage, scale: 1 },
    blow: { fx: [FX.bones], scale: 1.6, sound: SOUND.stones },
  },
  lidSlam: { icon: "out", blow: { fx: [FX.dark, FX.dust], scale: 1.8, sound: SOUND.slam } },
  lastToll: {
    icon: "together",
    cast: { fx: FX.gathers, scale: 1.4 },
    blow: { fx: [FX.bursts], scale: 1.8, sound: SOUND.crush },
  },
  wail: { icon: "brand", cast: { fx: FX.casts, scale: 1.2 } },
  linenCurse: { icon: "brand", cast: { fx: FX.casts, scale: 1.2 } },
  sweetScent: {
    icon: "mend",
    cast: { fx: FX.mage, scale: 1.2 },
    done: { fx: FX.mended, scale: 1.2, sound: SOUND.mended },
  },
  witchBroth: {
    icon: "mend",
    cast: { fx: FX.mage, scale: 1.1 },
    done: { fx: FX.mended, scale: 1.1, sound: SOUND.mended },
  },
  newLinen: {
    icon: "mend",
    cast: { fx: FX.mage, scale: 1.1 },
    done: { fx: FX.mended, scale: 1.1, sound: SOUND.mended },
  },
  boneMend: {
    icon: "mend",
    cast: { fx: FX.mage, scale: 1 },
    done: { fx: FX.mended, scale: 1, sound: SOUND.mended },
  },
};

export interface BossTiming {
  seq: number;
  length: number;
  hit: number;
  look: number;
  down: number;
}

const timing = (length: number, hit: number, look: number, down: number, seq = 13): BossTiming => ({
  seq,
  length,
  hit,
  look,
  down,
});

const TIMINGS: Record<number, BossTiming> = {
  51201800: timing(2633, 1500, 2333, 1633, 21),
  51203100: timing(1667, 900, 4e3, 1700, 21),
  51103500: timing(1e3, 467, 4e3, 3333),
  51102120: timing(1833, 1667, 3333, 0),
  51100510: timing(1333, 667, 2e3, 2500),
  51100610: timing(1333, 533, 2667, 2e3),
  51101410: timing(1333, 500, 3333, 3333),
  51102e3: timing(1200, 833, 2667, 2133),
  51102100: timing(1e3, 467, 3333, 0),
  51102110: timing(1e3, 567, 3333, 0),
  51103400: timing(1333, 467, 2667, 1833),
  51103700: timing(1e3, 467, 4667, 2167),
  51103800: timing(1333, 600, 3667, 1533),
  51103900: timing(1333, 467, 3333, 3333),
  51104100: timing(1167, 467, 3333, 3e3),
  51104200: timing(1333, 467, 4067, 1700),
  51104400: timing(1333, 467, 4667, 1633),
  51104500: timing(1167, 467, 5333, 2e3),
  51104600: timing(1e3, 467, 3167, 867),
};

export const bossTiming = (modelId: number): BossTiming | null => TIMINGS[modelId] ?? null;

const MIN_RATE = 0.6;

export function attackPace({ hit }: { hit: number }, ms: number): { after: number; rate: number } {
  const rate = Math.min(2.2, Math.max(MIN_RATE, hit / Math.max(200, ms)));
  return { after: Math.max(0, ms - hit / rate), rate };
}

const LEAD_STEP = 130;
const LEAD_MIN = 400;

export const leadMs = ({ ms }: { ms: number }, n: number): number => Math.max(LEAD_MIN, ms - n * LEAD_STEP);
