export interface MountBody {
  scale: number;
  idle: number;
  walk: number;
  run: number;
  walkLength: number;
  runLength: number;
  walkPace: number;
  runPace: number;
  walkReach: number;
  runReach: number;
  walkMost: number;
  walkSteps: number[];
  runSteps: number[];
  back: string[];
  legs: string[];
  neck: string[];
  seat: [number, number];
  hold: [number, number];
  knee: number;
  foot: number;
  blots: number[];
  blot: number;
  voice: { land: number; idle: [number, number] };
  give: number;
}

export interface Mount extends MountBody {
  template: number;
  model: number;
  name: string;
  percent: number;
  tack: { shape: string; cloth: number; skin?: string };
}

const TIGER: MountBody = {
  scale: 1.1,
  idle: 1,
  walk: 6,
  run: 8,
  walkLength: 1.3333,
  runLength: 0.7333,
  walkPace: 1.29,
  runPace: 6.5,
  walkReach: 1.25,
  runReach: 1.15,
  walkMost: 3.2,
  walkSteps: [0, 0.13, 0.5, 0.56],
  runSteps: [0.28, 0.47, 0.79, 0.98],
  back: ["Bip01_Spine", "Bip01_Spine1", "Bip01_Spine2"],
  legs: ["Bip01_L_UpperArm", "Bip01_R_UpperArm", "Bip01_L_Thigh", "Bip01_R_Thigh"],
  neck: ["Bip01_Neck", "Bip01_Head"],
  seat: [0.34, -0.07],
  hold: [0.27, 0],
  knee: 0.36,
  foot: 0.42,
  blots: [-0.75, 0.1, 0.95],
  blot: 0.95,
  voice: { land: 123, idle: [121, 123] },
  give: 1,
};

const WOLF: MountBody = {
  scale: 1.8,
  idle: 1,
  walk: 6,
  run: 8,
  walkLength: 1.3333,
  runLength: 0.7333,
  walkPace: 1.5,
  runPace: 6,
  walkReach: 1.2,
  runReach: 1.15,
  walkMost: 3.2,
  walkSteps: [0.06, 0.47, 0.58, 0.98],
  runSteps: [0.03, 0.31, 0.66, 0.84],
  back: ["Bip01_Spine", "Bip01_Spine1", "Bip01_Spine2"],
  legs: ["Bip01_L_UpperArm", "Bip01_R_UpperArm", "Bip01_L_Thigh", "Bip01_R_Thigh"],
  neck: ["Bip01_Neck", "Bip01_Head"],
  seat: [0.215, -0.055],
  hold: [0.19, 0.01],
  knee: 0.34,
  foot: 0.38,
  blots: [-0.6, 0, 0.6],
  blot: 0.8,
  voice: { land: 73, idle: [73, 75] },
  give: 1,
};

export const MOUNTS = new Map<number, Mount>([
  [10090, { ...WOLF, template: 10090, model: 51100900, name: "wolf", percent: 20, tack: { shape: "wolf", cloth: 0, skin: "wolf" } }],
  [
    10091,
    { ...WOLF, template: 10091, model: 51100910, name: "hellWolf", percent: 20, tack: { shape: "wolf", cloth: 1, skin: "hellwolf" } },
  ],
  [10120, { ...TIGER, template: 10120, model: 51101200, name: "jungle", percent: 30, tack: { shape: "tiger", cloth: 2 } }],
  [10121, { ...TIGER, template: 10121, model: 51101210, name: "dark", percent: 40, tack: { shape: "tiger", cloth: 3 } }],
]);
