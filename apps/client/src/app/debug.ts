import type { App } from "./app.js";
import type { Quality } from "../assets/asset-store.js";

interface DebugWorld {
  renderer: { info(): { drawCalls: number; triangles: number; fps: number } };
  assets: { stats(): { textureBytes: number; geometryBytes: number; actorsLoaded: number } };
  sim: {
    self: { id: number } | null;
    entity(id: number): { pos: { x: number; y: number; z: number }; anim: unknown; animSeq: unknown } | undefined | null;
  };
}

export function debug(root: HTMLElement, game: App, quality: Quality): void {
  const pre = Object.assign(document.createElement("pre"), { className: "app-debug" });
  root.append(pre);
  const frames: number[] = [];
  let last = 0;
  requestAnimationFrame(function tick(t) {
    requestAnimationFrame(tick);
    if (last) frames.push(t - last);
    if (frames.length > 1200) frames.splice(0, 600);
    last = t;
  });
  const heap = (): number => (performance as Performance & { memory?: { usedJSHeapSize: number } }).memory?.usedJSHeapSize ?? 0;
  Object.assign(window, { laxe: { game, quality, frames, heap } });
  setInterval(() => {
    const world = (game as unknown as { world: DebugWorld | null | undefined }).world;
    if (!world) return;
    const { drawCalls, triangles, fps } = world.renderer.info();
    const { textureBytes, geometryBytes, actorsLoaded } = world.assets.stats();
    const self = world.sim.self && world.sim.entity(world.sim.self.id);
    const mb = (bytes: number): string => (bytes / 1048576).toFixed(0);
    pre.textContent = `${quality} ${fps.toFixed(0)} fps  ${drawCalls} calls  ${(triangles / 1e3).toFixed(0)}k tris  tex ${mb(textureBytes)} geo ${mb(geometryBytes)} heap ${mb(heap())} MB
${self ? `${(self.pos.x / 25).toFixed(1)}, ${(self.pos.y / 25).toFixed(1)}, z ${self.pos.z.toFixed(0)}  ${self.anim} ${self.animSeq}` : ""}  ${actorsLoaded} models`;
  }, 500);
}
