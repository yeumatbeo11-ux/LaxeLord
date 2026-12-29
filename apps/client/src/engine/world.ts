import { Vector3 } from "three";
import type { Object3D } from "three";
import { NO_SHIFT } from "../game/shift.js";
import type { Shift } from "../game/shift.js";
import { ShiftedView } from "./view.js";
import { pickPortal, PORTAL_ID } from "./rift-portal.js";
import { isPickId, pickNearest, pickPart } from "../game/pick.js";
import { rideState, withRides } from "../game/rides.js";
import { QUALITY_PROFILES } from "../app/quality.js";
import { DayClock, SimPacer } from "./clock.js";
import { lazyPostDesk } from "./post-desk.js";
import { GateDoors } from "./gate-doors.js";
import { followGraphics } from "./graphics-tune.js";
import type { Device, GraphicsSettings } from "./graphics-settings.js";
import type { PostPlace } from "./post-scene.js";
import type { Vec2, Vec3 } from "./types.js";
import type { GridTerrain } from "../data/terrain.js";

export class WorldMountError extends Error {}

/* eslint-disable @typescript-eslint/no-explicit-any */
type Loose = any;

export interface WorldThing {
  id: number;
  kind: string;
  x: number;
  y: number;
  [key: string]: unknown;
}

export interface Onward {
  shift: Shift;
  home(p: Vec2): Vec2;
  [key: string]: unknown;
}

export interface World {
  sim: Loose;
  createSim: (o: unknown) => Loose;
  assets: Loose;
  renderer: Loose;
  players: Loose;
  market: Loose;
  posts: { show(places: PostPlace[]): void; objectAt(x: number, y: number): Object3D | null };
  effects: Loose;
  day: DayClock;
  hook: Loose;
  view: ShiftedView;
  onward: Onward | undefined;
  loadTerrain(map: number | string, yieldTurn?: () => Promise<void> | undefined): Promise<GridTerrain>;
  setThings(things: Iterable<WorldThing>): void;
  fxBeside(map: { mapId: number; root: Object3D } | null, terrain?: { heightAt(x: number, y: number): number }): Promise<void>;
  fxCrossed(map: number | null): void;
  showMapFx(map: number | null, scene?: { root: Object3D } | null): Promise<void>;
  doors: GateDoors;
  auras: Loose;
  monsterFx: Loose;
  campfires: Loose;
  lamps: Loose;
  moments: Loose;
  mark: Loose;
  signs: Loose;
}

export interface WorldOptions {
  canvas: HTMLCanvasElement;
  quality: Device;
  settings: GraphicsSettings;
  data: Loose;
  sound: Loose;
  onContextLost: (restored: boolean) => void;
}

export async function createWorld({ canvas, quality, settings, data, sound, onContextLost }: WorldOptions): Promise<World> {
  const [
    { createAssetStore },
    { createRenderer },
    { createSim },
    { createFx },
    { loadTerrain },
    { createPlayers },
    { createSkillFx },
    { loadMapFx },
    { createDrops },
    { createMarketFigures },
    { defaultMode, TargetOutline },
    { createAuras },
    { ClickMark },
    { createMonsterFx },
    { createCampfires },
    { Ambient },
    { Crypt },
    { Signposts },
    { createMoments },
  ] = (await Promise.all([
    import("../assets/asset-store.js"),
    import("./render/renderer.js"),
    import("../game/sim/sim.js"),
    import("../fx/fx.js"),
    import("../data/game-data.js"),
    import("../characters/players.js"),
    import("../fx/skill-fx.js"),
    import("../fx/map-fx.js"),
    import("../props/drops.js"),
    import("../ui/market-figures.js"),
    import("../assets/outline/target-outline.js"),
    import("../fx/auras.js"),
    import("../fx/click-mark.js"),
    import("../fx/monster-fx.js"),
    import("../props/campfires.js"),
    import("./ambient.js"),
    import("../props/crypt/crypt.js"),
    import("../props/signposts.js"),
    import("../fx/moments.js"),
  ])) as Loose[];

  const atmo: Loose =
    settings.now.style === `reimagined`
      ? await import("./atmo/index.js").then(
          (module) => (module.supported() ? module : null),
          (error) => (console.warn(`no new light`, error), null),
        )
      : null;
  atmo?.start(quality === `phone`);

  const day = new DayClock();
  const store = createAssetStore({ quality, hour: () => day.hour() });
  const assets = store;
  const players = createPlayers({ quality });
  await assets.init();
  players.init().catch((error: unknown) => console.warn(`no figures of players`, error));

  const late: { drops?: Loose; market?: Loose } = {};
  const reduced = matchMedia(`(prefers-reduced-motion: reduce)`);
  const renderer: Loose = createRenderer({
    assets,
    data,
    players,
    thingModels: { has: (id: number) => late.drops?.has(id) ?? false, heightOf: (id: number) => late.drops?.heightOf(id) },
    still: () => reduced.matches,
    antialias: settings.look.smooth,
    ...(atmo && { light: { make: (gl: unknown, sun: unknown, sky: unknown) => new atmo.Atmosphere(gl, sun, sky), hour: () => day.hour() } }),
    extraPick: (ray: Loose, extra: unknown) => late.market?.pick(ray, extra) ?? pickPortal(ray) ?? pickNearest(ray, extra),
    onContextLost: (restored: boolean) => {
      if (!restored) assets.restore().catch((error: unknown) => console.warn(`pictures`, error));
      onContextLost(restored);
    },
  });
  try {
    renderer.mount(canvas, quality);
  } catch (error) {
    throw new WorldMountError(String(error), { cause: error });
  }

  const drops = (late.drops = createDrops({ hook: renderer.hook, base: `/assets/` }));
  const ahead: { onward?: Onward } = {};
  const view = new ShiftedView(() => ahead.onward?.shift ?? NO_SHIFT);
  const home = (p: Vec2): Vec2 => ahead.onward?.home(p) ?? p;
  const market = (late.market = createMarketFigures({ hook: view.hook(renderer.hook), players }));
  const { hook, atmosphere } = renderer as { hook: Loose; atmosphere: Loose };
  const desks = lazyPostDesk({ hook: view.hook(hook), model: (name: string) => store.prop(name) });
  const posts = {
    show: (places: PostPlace[]) => desks.show(places.map((p) => ({ ...p, turn: p.turn + (view.angle * 180) / Math.PI }))),
    objectAt: (x: number, y: number) => {
      const land = view.toLand({ x, y });
      return desks.objectAt(land.x, land.y);
    },
  };
  let mapFx: Loose = null;
  let besideFx: Loose = null;
  let mapFxAbort = new AbortController();
  let besideAbort = new AbortController();
  let fxTune: Loose = null;
  const loadFx = async (map: number, signal: AbortSignal, ground: (x: number, y: number) => number): Promise<Loose> => {
    const entry = assets.mapFx(map);
    if (!entry) return null;
    try {
      const fx = await loadMapFx(map, entry, {
        base: `/assets/`,
        quality,
        signal,
        ground: (x: number, z: number) => ground(x * hook.unitsPerSceneUnit, -z * hook.unitsPerSceneUnit) / hook.unitsPerSceneUnit,
      });
      if (signal.aborted) {
        fx.dispose();
        return null;
      }
      if (fxTune) fx.tune(fxTune);
      return fx;
    } catch (error) {
      if (!signal.aborted) console.warn(`map ${map}: nothing moves`, error);
      return null;
    }
  };
  const things = new Map<number, WorldThing>();

  const world = {
    sim: createSim(data),
    createSim: (o: unknown) => createSim(data, o),
    assets,
    renderer,
    players,
    market,
    posts,
    effects: null,
    day,
    hook,
    view,
    get onward() {
      return ahead.onward;
    },
    set onward(value: Onward | undefined) {
      ahead.onward = value;
    },
    loadTerrain: (map: number | string, yieldTurn?: () => Promise<void> | undefined) => loadTerrain(assets.terrainUrl(map) ?? map, undefined, yieldTurn),
    setThings(list: Iterable<WorldThing>) {
      const all = [...list];
      things.clear();
      for (const thing of all) things.set(thing.id, thing);
      renderer.setThings(all);
      drops.set(all.filter((t) => t.kind !== `fire` && t.kind !== `post` && t.kind !== `board`));
    },
    async fxBeside(map: { mapId: number; root: Object3D } | null, terrain?: { heightAt(x: number, y: number): number }) {
      besideAbort.abort();
      besideFx?.dispose();
      besideFx = null;
      if (!map) return;
      const { signal } = (besideAbort = new AbortController());
      const fx = await loadFx(map.mapId, signal, (x, y) => terrain!.heightAt(x, y));
      if (fx) {
        map.root.add((besideFx = fx).root);
        atmosphere?.setFx(fx, map);
      }
    },
    fxCrossed(map: number | null) {
      [mapFx, besideFx] = [besideFx, mapFx];
      [mapFxAbort, besideAbort] = [besideAbort, mapFxAbort];
      ambient.enter(map);
      signs.enter(map);
    },
    async showMapFx(map: number | null, scene?: { root: Object3D } | null) {
      mapFxAbort.abort();
      doors.show(map);
      auras.clear();
      campfires.clear();
      ambient.enter(map);
      crypt.enter(null, null);
      signs.enter(map);
      mapFx?.dispose();
      mapFx = null;
      const { signal } = (mapFxAbort = new AbortController());
      const fx = map === null ? null : await loadFx(map, signal, (x, y) => hook.groundHeight(x, y));
      if (fx) {
        mapFx = fx;
        if (scene) scene.root.add(fx.root);
        else hook.add(fx.root);
        atmosphere?.setFx(fx);
        crypt.enter(map, fx);
      }
    },
  } as unknown as World;

  const simView = {
    get timeMs() {
      return world.sim.timeMs;
    },
    entities: () => world.sim.entities(),
    entity: (id: number) => world.sim.entity(id),
  };
  const riding = withRides(simView);
  const skillFx: Loose = createSkillFx({ scene: hook, world: riding, base: createFx({ scene: hook, sound, world: riding }) });
  rideState.parts = { assets, kinds: skillFx.kinds, still: () => reduced.matches };
  skillFx.ready.catch((error: unknown) => console.error(`no effects`, error));

  const doors = (world.doors = new GateDoors({
    scene: hook,
    model: assets.model,
    warm: (mesh) => renderer.warm(mesh),
    people: () => world.sim.entities(),
    home,
    calm: () => reduced.matches,
  }));
  const auras: Loose = (world.auras = createAuras({ scene: hook, world: simView, calm: () => reduced.matches }));
  const monsterFx: Loose = (world.monsterFx = createMonsterFx({ scene: hook, world: simView, kinds: skillFx.kinds, sound, calm: () => reduced.matches }));
  const campfires: Loose = (world.campfires = createCampfires({
    scene: hook,
    world: simView,
    sound,
    lights: atmosphere?.fires ?? null,
    place: (p: Vec2) => view.toScene({ x: p.x, y: p.y }),
    calm: () => reduced.matches,
  }));
  world.lamps = atmosphere?.fires ?? null;
  const crypt: Loose = new Crypt({
    hook,
    sound,
    lamps: world.lamps,
    self: () => (world.sim.self ? world.sim.entity(world.sim.self.id)?.pos : undefined),
    calm: () => reduced.matches,
  });
  const moments: Loose = (world.moments = createMoments({
    scene: hook,
    world: simView,
    kinds: skillFx.kinds,
    sound,
    figure: (id: number) => renderer.figure(id),
    target: () => {
      const id = world.sim.self?.targetId ?? null;
      const target = id === null ? undefined : world.sim.entity(id);
      return target ? { id: target.id, kind: target.id === world.sim.duelOpponent ? `monster` : target.kind, radius: renderer.radius(target.id) } : null;
    },
    marked: () => {
      renderer.rings(false);
    },
    calm: () => reduced.matches,
  }));
  const ambient: Loose = new Ambient(sound, () => {
    const pos = world.sim.self ? world.sim.entity(world.sim.self.id)?.pos : undefined;
    return pos && home(pos);
  });
  auras.ready.catch((error: unknown) => console.warn(`no auras`, error));
  world.mark = new ClickMark({ scene: hook, self: () => (world.sim.self ? world.sim.entity(world.sim.self.id) : undefined) });
  const signs: Loose = (world.signs = new Signposts({ canvas, scene: view.still(hook), pick: (x: number, y: number) => view.picked(renderer.pick(x, y)) }));
  const pacer = new SimPacer();
  const selfAt: Vec3 = { x: 0, y: 0, z: 0 };
  const local = new Vector3();
  hook.onFrame((dt: number, nowMs: number) => {
    const step = pacer.advance(dt, world.sim);
    skillFx.frame(step);
    auras.frame(step);
    monsterFx.frame(step);
    moments.frame(step);
    campfires.frame(step);
    ambient.frame(nowMs);
    crypt.frame(dt, nowMs);
    const self = world.sim.self && world.sim.entity(world.sim.self.id);
    if (self) {
      selfAt.x = self.pos.x / hook.unitsPerSceneUnit;
      selfAt.y = self.pos.z / hook.unitsPerSceneUnit;
      selfAt.z = -self.pos.y / hook.unitsPerSceneUnit;
    }
    const eye = atmosphere ? hook.camera.position : selfAt;
    for (const fx of [mapFx, besideFx]) {
      if (fx) fx.update(nowMs / 1000, fx.root.parent ? fx.root.parent.worldToLocal(local.copy(eye)) : eye, day.hour(), hook.camera);
    }
  });
  world.effects = skillFx;

  const outline: Loose = new TargetOutline({
    quality,
    canvas,
    mode: `off`,
    pick: (x: number, y: number) => renderer.pick(x, y),
    source: (id: number) =>
      things.get(id)?.kind === `post`
        ? posts.objectAt(things.get(id)!.x, things.get(id)!.y)
        : isPickId(id)
          ? pickPart(id)
          : id === PORTAL_ID
            ? null
            : id < 0
              ? market.object(id)
              : things.has(id)
                ? drops.part(id)
                : renderer.figure(id),
  });
  for (const edge of outline.edges) hook.add(edge);
  const outlineWorld = {
    entity: (id: number) => world.sim.entity(id),
    thing: (id: number) => things.get(id),
    get duelOpponent() {
      return world.sim.duelOpponent;
    },
    isShop: (id: number) => market.isShop(id),
    isWay: (id: number) => id === PORTAL_ID || isPickId(id),
  };
  renderer.prelude = (frame: Record<string, unknown>) => outline.render({ ...frame, world: outlineWorld });

  const finePointer = matchMedia(`(hover: hover) and (pointer: fine)`);
  const applyOutline = () => {
    const mode = settings.now.outline;
    outline.mode = mode === `auto` ? defaultMode(finePointer.matches) : mode;
  };
  const applyRoles = () => renderer.tune({ roles: settings.now.roles ? QUALITY_PROFILES[quality]!.roles : 0 });
  applyRoles();
  settings.onChange(applyRoles);
  applyOutline();
  finePointer.addEventListener(`change`, applyOutline);
  settings.onChange(applyOutline);
  followGraphics(settings, {
    assets: store,
    renderer,
    players,
    effects: {
      tune(level: string) {
        skillFx.tune(level);
        auras.tune(level);
        monsterFx.tune(level);
        campfires.tune(level);
        moments.tune(level);
      },
    },
    mapFx: (o) => {
      fxTune = o;
      mapFx?.tune(o);
      besideFx?.tune(o);
    },
    shops: (count) => {
      market.detail = count;
    },
    ...(atmosphere && { light: atmosphere.tune.bind(atmosphere) }),
  });
  return world;
}
