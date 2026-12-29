const ART = import.meta.glob<string>("./art/*.png", { eager: true, import: "default" });

export type CursorKind = "attack" | "talk" | "gather" | "take" | "foreign";

export const cursorFrames = (kind: CursorKind): string[] =>
  Object.keys(ART)
    .filter((path) => path.startsWith(`./art/${kind}`))
    .sort()
    .map((path) => `url("${ART[path]}") 0 0, pointer`);

export const FRAME_MS = 1e3 / 6;
