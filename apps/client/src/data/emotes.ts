export interface Emote {
  id: number;
  command: string;
  ms: [number, number];
  voice?: number;
  loops?: boolean;
}

export const EMOTES: Emote[] = [
  { id: 1, command: "wave", ms: [1833, 1667], voice: 23108 },
  { id: 2, command: "yes", ms: [2e3, 1667], voice: 23104 },
  { id: 3, command: "no", ms: [2500, 2500] },
  { id: 4, command: "laugh", ms: [3667, 3e3], voice: 23120 },
  { id: 5, command: "cry", ms: [3333, 3333], voice: 23125 },
  { id: 6, command: "awkward", ms: [2167, 2e3], voice: 23116 },
  { id: 7, command: "cute", ms: [3333, 4100] },
  { id: 8, command: "surrender", ms: [5333, 5667], voice: 23124 },
  { id: 9, command: "shrug", ms: [2333, 2667] },
  { id: 10, command: "clap", ms: [2167, 2167] },
  { id: 11, command: "point", ms: [2333, 2e3], voice: 23111 },
  { id: 12, command: "propose", ms: [4667, 4e3] },
  { id: 13, command: "cheer", ms: [2167, 2167], voice: 23123 },
  { id: 14, command: "dance", ms: [2500, 2433], loops: true },
  { id: 15, command: "away", ms: [4733, 5333] },
  { id: 16, command: "yawn", ms: [4e3, 3667], voice: 23121 },
  { id: 18, command: "hey", ms: [3333, 2167], voice: 23113 },
  { id: 19, command: "dance2", ms: [3233, 1867], loops: true },
  { id: 20, command: "dance3", ms: [1367, 1867], loops: true },
  { id: 21, command: "bow", ms: [1900, 2e3] },
  { id: 22, command: "charge", ms: [1333, 1333], voice: 23115 },
  { id: 23, command: "victory", ms: [1333, 1267], voice: 23105 },
  { id: 24, command: "salute", ms: [1500, 1500] },
  { id: 25, command: "taunt", ms: [1667, 2e3] },
  { id: 26, command: "attention", ms: [1500, 1500] },
  { id: 27, command: "atease", ms: [1500, 1500] },
  { id: 28, command: "taunt2", ms: [2833, 2333] },
  { id: 29, command: "taunt3", ms: [2e3, 2333] },
  { id: 30, command: "knight", ms: [2600, 2600] },
  { id: 31, command: "spirit", ms: [2667, 2667] },
  { id: 32, command: "wait", ms: [2033, 2567] },
  { id: 33, command: "here", ms: [2233, 2500] },
];

const byId = new Map(EMOTES.map((e) => [e.id, e]));
const byCommand = new Map(EMOTES.map((e) => [e.command, e]));

export const emoteById = (id: number): Emote | undefined => byId.get(id);
export const emoteByCommand = (command: string): Emote | undefined => byCommand.get(command);
export const emoteCode = (id: number): number => 2e3 + id;
export const emoteByCode = (code: number): Emote | undefined => byId.get(code - 2e3);
