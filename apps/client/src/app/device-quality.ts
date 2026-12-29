import type { Device } from "../engine/graphics-settings.js";

const QUALITIES: Device[] = ["phone", "tablet", "desktop"];

export interface DeviceProbe {
  search: string;
  coarsePointer: boolean;
  screenWidth: number;
  screenHeight: number;
  multiDraw: boolean;
}

export function pickQuality({ search, coarsePointer, screenWidth, screenHeight, multiDraw }: DeviceProbe): Device {
  const asked = QUALITIES.find((q) => q === new URLSearchParams(search).get("quality"));
  if (asked) return asked;
  const level = coarsePointer ? (Math.min(screenWidth, screenHeight) < 600 ? 0 : 1) : 2;
  return QUALITIES[Math.max(0, multiDraw ? level : level - 1)]!;
}

export function probeDevice(): DeviceProbe {
  const gl = document.createElement("canvas").getContext("webgl2");
  const multiDraw = gl === null || gl.getExtension("WEBGL_multi_draw") !== null;
  gl?.getExtension("WEBGL_lose_context")?.loseContext();
  return {
    search: location.search,
    coarsePointer: matchMedia("(pointer: coarse)").matches,
    screenWidth: screen.width,
    screenHeight: screen.height,
    multiDraw,
  };
}
