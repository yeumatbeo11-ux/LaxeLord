import { FixedStep } from "../engine/clock.js";
import { WorldMountError } from "../engine/world.js";
import { crossGate, type MapPoint } from "../game/shift.js";
import { closePens } from "./pens.js";
import { rememberNewAttack } from "./attack-memory.js";
import { translateServerText } from "./server/server-text.js";
import { unscale } from "../ui/size.js";
import { Controls, nearestNpcAngle } from "./controls.js";
import type { AutoConfig } from "./auto-config.js";
import { hudState } from "./hud-state.js";
import { appText, text, loadingLabel, riseText, loginMessage, createMessage, deleteMessage, systemMessage } from "./messages.js";
import type { World, WorldThing } from "../engine/world.js";
import type { LandMap, Onward } from "../game/onward.js";
import type { GridTerrain } from "../data/terrain.js";
import type { Intent, SimEvent } from "../game/sim/sim.js";
import type { Ui } from "../ui/ui.js";
import type { UiEvent } from "../ui/context.js";
import type { HudState, NearKind, QuickSlotView } from "../ui/hud.js";
import type { Input, InputEvent } from "../input/input.js";
import type { Session, Slot, ClosedReason, CreateRequest, LoginResult } from "../session/session.js";
import type { ServerMsg } from "@laxelore/protocol/messages.js";
import type { GameData } from "../data/game-data.js";
import type { Prompt } from "./prompt.js";
import type { Veil } from "./veil.js";
import type { HostGame } from "../host/host.js";

const HUD_EVERY_MS = 100;
const UNDRAWN_STEPS = 60;
const ARRIVE_MIN_MS = 600;
const ARRIVE_MIN_FRAMES = 4;
const SETTLE_MAX_MS = 4e3;
const OTHER_LOGIN = 2;
const CHAT_WHISPER = 1;
const COMMAND_ECHO_MS = 1500;
/** Only seen or heard for a moment: kept from a sleeping window, or it would all come at once on waking. */
const MOMENTARY = new Set(["damage", "resisted", "levelUp", "othersLevelUp", "itemUsed", "selfRevived"]);

export type GameWorld = Omit<World, "onward"> & { onward?: Onward };

type MapHandle = LandMap & {
  update(near: { x: number; y: number; z: number }): void;
  settled?(): Promise<unknown> | unknown;
};

type Terrain = GridTerrain;

export type HostEvent =
  | { t: "things" }
  | { t: "cast"; id: number; seq: number; ms: number }
  | { t: "pose"; id: number; on: boolean; at?: { x: number; y: number } }
  | { t: string; [key: string]: unknown };

export interface AppHost {
  on(listener: (e: HostEvent) => void): unknown;
  mount(root: HTMLElement): void;
  begin(): void;
  end(): void;
  show(on: boolean): void;
  message(kind: string, from: string, text: string): void;
  cancel(): boolean;
  openChat(): void;
  mayLeave(): boolean;
  readonly things: Iterable<WorldThing>;
  happened?(e: SimEvent): void;
  frame(now: number): void;
  quick(): (QuickSlotView | null)[];
  readonly near: NearKind | null | undefined;
  readonly asks?: boolean;
  readonly duelOpponent: number | null;
  readonly busy: boolean;
  autoAttack(on: boolean, quiet: boolean): void;
  readonly auto: AutoConfig;
  /** True while there is loot to fetch first. */
  autoLoot(): boolean;
  autoPotion(now: number): void;
  inParty?(id: number): boolean;
  targetChanged(id: number | null): void;
  /** `auto`: for auto attack, which goes on with auto-run to a quest. */
  stopWork(auto?: boolean): void;
  /** What auto-run fights for now. */
  readonly prey?: { monsters: number[] } | null;
  interact(held: boolean, standing: boolean): void;
  walked(): void;
  /** The player steers: auto-run to a quest ends. */
  stopRun(): void;
  tap(id: number): boolean;
  useQuick(index: number): number | string | null | undefined;
  markSkill(index: number): void;
}

export type AppHostGame = Omit<HostGame, "sound" | "audio" | "speech" | "menu">;

export interface AppParts {
  ui: Ui;
  session: Session;
  input: Input;
  prompt: Prompt;
  nextFrame: () => Promise<number>;
  veil?: Veil;
  isOld?: () => Promise<boolean>;
  reload?: () => void;
  music?: (track: string | number) => void;
  turn?: (dx: number, dy: number) => [number, number];
  edge?: (ms: number) => number;
  onward?: () => boolean;
  onwardEarly?: () => boolean;
  choose?: () => Promise<void>;
  arrived?: (account: string, chars: Slot[], still: () => boolean) => void;
  loadData: () => Promise<GameData>;
  loadHost?: (game: AppHostGame) => Promise<AppHost>;
  loadWorld: (data: GameData) => Promise<GameWorld>;
}

type Phase = "start" | "characters" | "loading" | "play" | "lost";

export class App {
  parts: AppParts;
  phase: Phase = "start";
  world: GameWorld | null = null;
  host: AppHost | null = null;
  resting = false;
  clock = new FixedStep();
  controls: Controls | null = null;
  data: GameData | null = null;
  dataLoading: Promise<GameData> | null = null;
  worldLoading: Promise<GameWorld> | null = null;
  chars: Slot[] = [];
  playing: Slot | null = null;

  get inside(): boolean {
    return this.playing !== null && (this.phase === "play" || this.phase === "loading");
  }

  riseAsked = false;
  map: MapHandle | null = null;

  get mapId(): number {
    return this.map?.mapId ?? 0;
  }

  terrain: Terrain | null = null;
  look: number | undefined;
  run = 0;
  moved = false;
  stood: MapPoint | null = null;
  inWorld = false;
  hudAtMs = 0;
  commandAtMs = -Infinity;

  constructor(parts: AppParts) {
    this.parts = parts;
  }

  start(): void {
    const { ui, session, input } = this.parts;
    ui.on((e) => this.onUi(e));
    input.on((e) => this.onInput(e));
    input.setEnabled(false);
    session.onMessage((e) => this.onMessage(e));
    session.onClosed((reason, code) => this.onClosed(reason, code));
    this.toLogin();
    this.getData().catch((e: unknown) => {
      console.error(e);
      if (this.phase === "start") ui.show("login", { error: text.dataMissing });
    });
  }

  getData(): Promise<GameData> {
    return (this.dataLoading ??= this.parts.loadData().then(
      (data) => (this.data = data),
      (e: unknown) => {
        this.dataLoading = null;
        throw e;
      },
    ));
  }

  getWorld(): Promise<GameWorld> {
    return (this.worldLoading ??= this.getData()
      .then((data) => this.parts.loadWorld(data))
      .then(
        async (world) => {
          this.world = world;
          this.parts.session.onRaw((bytes) => {
            world.auras?.receive(bytes);
            world.campfires?.receive(bytes);
            world.moments?.receive(bytes);
          });
          const { Onward } = await import("../game/onward.js");
          world.onward = new Onward({
            world,
            session: this.parts.session,
            wanted: () => this.phase === "play" && (this.parts.onward?.() ?? false),
            early: () => this.parts.onwardEarly?.() ?? false,
            flush: () => this.flush(),
            ground: (terrain) => {
              this.terrain = terrain;
            },
            changed: (mapId, map) => {
              this.map = map as MapHandle;
              this.parts.music?.(mapId);
              this.controls?.autoAttack(false);
            },
          });
          const host = await this.getHost(world);
          this.controls = new Controls({
            get sim() {
              return world.sim;
            },
            data: this.data!,
            camera: world.renderer,
            host,
            ...(this.parts.turn && { turn: this.parts.turn }),
            ...(this.parts.edge && { edge: this.parts.edge }),
            closeUi: () => (host ?? this.parts.ui).cancel(),
            openChat: () => (host ?? this.parts.ui).openChat(),
            openMenu: () => {
              if (!this.parts.prompt.open) this.parts.ui.openMenu();
            },
            nothingNear: () => this.parts.ui.toast(text.nothingNear),
            mark: {
              show: (x, y) => world.mark?.show(x, y, this.terrain?.walkable(x, y) ?? true),
              hide: () => world.mark?.hide(),
            },
            signs: { tap: (x, y) => world.signs?.tap(x, y) ?? false },
          });
          return world;
        },
        (e: unknown) => {
          this.worldLoading = null;
          throw e;
        },
      ));
  }

  async getHost(world: GameWorld): Promise<AppHost | null> {
    const { loadHost, session, ui } = this.parts;
    if (!loadHost || this.host) return this.host;
    try {
      (this.host = await loadHost({
        session,
        ui,
        data: this.data,
        assets: world.assets,
        sim: () => (this.inWorld ? world.view.sim(world.sim) : null),
        leave: () => void this.backToCharacters(),
        intent: (intent) => {
          if (this.phase !== "play") return;
          world.sim.intent(intent.t === "moveTo" ? world.view.toScene(intent) : intent);
          this.flush();
        },
        project: (id) => {
          const at = world.renderer.project(id);
          return at && { ...at, x: unscale(at.x), y: unscale(at.y), above: unscale(at.above), gap: unscale(at.gap) };
        },
        market: () => world.market,
        lamps: world.lamps ?? null,
        posts: (places) => {
          world.posts?.show(places as never);
          this.terrain?.occupy?.(places.flatMap((p) => p.closed ?? []));
        },
        ...(world.campfires && { campfires: world.campfires }),
        cameraYaw: () => world.renderer.cameraYaw() - world.view.angle,
        prepare: (code) => world.renderer.prepare?.(code),
        hour: () => world.day.hour(),
        walkable: (x, y) => {
          const at = world.view.toScene({ x, y });
          return this.terrain?.walkable(at.x, at.y) ?? true;
        },
        beside: (from, to, range, within) => {
          const { view } = world;
          const at = this.terrain?.beside?.(view.toScene(from), view.toScene(to), range, within);
          return at ? view.toLand(at) : null;
        },
        way: (from, to, near) => {
          const { view } = world;
          return this.terrain?.way?.(view.toScene(from), view.toScene(to), near, Infinity)?.map((p) => view.toLand(p)) ?? null;
        },
        ...(world.hook && { scene: world.view.hook(world.hook) }),
        face: (id, facing) => {
          const entity = world.sim.entity(id);
          if (entity) entity.facing = facing + world.view.angle;
          if (id === world.sim.self?.id) this.look = facing;
        },
      })).on((event) => {
        const e = event.t === "pose" && event.at ? { ...event, at: world.view.toScene(event.at as { x: number; y: number }) } : event;
        if (e.t === "things") this.layThings();
        else if (e.t === "pose") world.sim.gather(e.id, e.on, e.at);
        else if (e.t === "cast") world.sim.cast(e.id, e.seq, e.ms);
        else if (e.t === "autoRun") {
          this.controls?.autoAttack(false);
          this.controls?.stand();
        } else if (e.t === "hunt") this.controls?.autoAttack(e.on as boolean, !e.on);
      });
    } catch (e) {
      console.error(e);
      ui.toast(text.windowsFailed);
    }
    return this.host;
  }

  say(kind: string, from: string, said: string): void {
    if (this.host) this.host.message(kind, from, said);
    else this.parts.ui.chatLine(kind, from, said);
  }

  toLogin(error?: string): void {
    this.leave();
    this.phase = "start";
    this.parts.prompt.hide();
    this.parts.music?.("login");
    this.parts.ui.show("login", error ? { error } : {});
  }

  toCharacters(chars: Slot[], error?: string): void {
    this.leave();
    this.phase = "characters";
    this.chars = chars;
    this.parts.prompt.hide();
    this.parts.ui.show("charSelect", error ? { chars, error } : { chars });
    this.parts.music?.("login");
    this.getWorld().catch(() => undefined);
  }

  onUi(e: UiEvent): void {
    switch (e.t) {
      case "login":
        void this.login(e.account, e.password);
        break;
      case "back":
        if (this.parts.session.phase === "charSelect") {
          if (this.creating) this.showCharacters();
          else this.parts.session.quit();
        } else this.toLogin();
        break;
      case "openCreate":
        this.creating = true;
        this.parts.ui.show("charCreate", { base: this.classStats() });
        break;
      case "pickClass":
        this.parts.music?.(`class${e.classId}`);
        break;
      case "createChar":
        void this.create(e);
        break;
      case "deleteChar":
        void this.delete(e.charId, e.password);
        break;
      case "selectChar": {
        const slot = this.chars.find((c) => c.charId === e.charId);
        if (slot && this.phase === "characters") void this.enter(slot);
        break;
      }
      case "logout":
        if (this.phase === "play" && this.host?.mayLeave() === false) break;
        if (e.toCharSelect) void this.backToCharacters();
        else this.logOut();
        break;
      default:
        if (this.phase !== "play") break;
        if (e.t === "chat" && e.text.startsWith(".")) this.commandAtMs = performance.now();
        this.controls?.ui(e);
    }
  }

  creating = false;

  classStats(): number[] {
    return this.data?.classBase(7)?.stats ?? [];
  }

  showCharacters(error?: string): void {
    this.creating = false;
    this.parts.music?.("login");
    this.parts.ui.show("charSelect", error ? { chars: this.chars, error } : { chars: this.chars });
  }

  async login(account: string, password: string): Promise<void> {
    const run = ++this.run;
    try {
      await this.getData();
    } catch {
      if (run === this.run) this.parts.ui.show("login", { error: text.dataMissing });
      return;
    }
    if (await this.askToReload(run)) return;
    const result = await this.parts.session.login(account, password);
    if (run !== this.run) return;
    if (!result.ok) {
      this.parts.ui.show("login", { error: loginMessage(result.error) });
      return;
    }
    await this.parts.choose?.();
    if (run !== this.run) return;
    this.toCharacters(result.chars);
    const after = this.run;
    this.parts.arrived?.(account, result.chars, () => after === this.run && this.phase === "characters" && !this.creating);
  }

  async create(e: Extract<UiEvent, { t: "createChar" }>): Promise<void> {
    const { t: _t, ...request } = e;
    const run = this.run;
    try {
      const { result, slot } = await this.parts.session.createCharacter(request as CreateRequest);
      if (run !== this.run) return;
      if (slot) {
        this.chars = [...this.chars, slot];
        rememberNewAttack(slot.charId);
        this.showCharacters();
      } else this.parts.ui.show("charCreate", { base: this.classStats(), error: createMessage(result) });
    } catch (err) {
      this.connectionTrouble(run, err);
    }
  }

  async delete(charId: number, password: string): Promise<void> {
    const run = this.run;
    try {
      const result = await this.parts.session.deleteCharacter(charId, password);
      if (run !== this.run) return;
      if (result === 0) this.chars = this.chars.filter((c) => c.charId !== charId);
      this.showCharacters(result === 0 ? undefined : deleteMessage(result));
    } catch (err) {
      this.connectionTrouble(run, err);
    }
  }

  async enter(slot: Slot): Promise<void> {
    const run = ++this.run;
    const { ui, session, prompt } = this.parts;
    this.playing = slot;
    this.phase = "loading";
    this.inWorld = false;
    prompt.hide();
    ui.show("loading", { label: text.entering, mapId: slot.mapId });
    if (await this.askToReload(run)) return;
    try {
      const world = await this.getWorld();
      if (run !== this.run) return;
      this.host?.begin();
      const at = await session.enterWorld(slot);
      if (run !== this.run) return;
      if (at.mapId !== slot.mapId) ui.show("loading", { label: text.entering, mapId: at.mapId });
      if (!world.assets.hasMap(at.mapId)) {
        ui.show("unavailable", undefined);
        return;
      }
      world.sim = world.createSim({ eye: slot.eye, bodySize: slot.bodySize });
      world.effects?.preload(slot.classId);
      const own: Promise<{ release(): void } | null> = world.players
        .actor(
          {
            classId: slot.classId,
            sex: slot.gender === 2 ? 2 : 1,
            face: slot.face,
            hair: slot.hairStyle,
            colours: { hair: slot.hairColor, eyes: slot.eye },
            bodySize: slot.bodySize,
            equip: slot.equip,
          },
          { own: true },
        )
        .catch(() => null);
      try {
        await this.arrive(world, run, at.mapId, at.x, at.y, true, own);
      } finally {
        void own.then((actor) => actor?.release());
      }
    } catch (e) {
      this.loadFailed(run, e);
    }
  }

  async changeMap(mapId: number, x: number, y: number): Promise<void> {
    const run = ++this.run;
    const world = this.world!;
    const { ui, veil } = this.parts;
    const running = this.controls?.runs ?? false;
    world.onward?.dark(mapId);
    this.moved ||= world.onward?.away ?? false;
    world.onward?.end();
    const gate = this.stood && crossGate(this.stood, { map: mapId, x, y });
    this.phase = "loading";
    this.pauseControls();
    if (gate && veil) {
      await veil.close();
      if (run !== this.run) {
        veil.lift();
        return;
      }
    }
    this.host?.show(false);
    ui.show("loading", { label: loadingLabel(this.data!.mapName(mapId)), mapId });
    if (!world.assets.hasMap(mapId)) {
      ui.show("unavailable", undefined);
      return;
    }
    try {
      await this.arrive(world, run, mapId, x, y, false, undefined, gate ?? undefined);
      if (gate && running && run === this.run && !this.controls!.runs) this.controls!.input({ t: "autoRun" });
    } catch (e) {
      this.loadFailed(run, e);
    } finally {
      if (gate) veil?.lift();
    }
  }

  async arrive(
    world: GameWorld,
    run: number,
    mapId: number,
    x: number,
    y: number,
    entering: boolean,
    own?: Promise<unknown>,
    gate?: { turn: number; facing: number; on: { x: number; y: number } },
  ): Promise<void> {
    const { ui, session, nextFrame, music } = this.parts;
    const { renderer, sim } = world;
    this.pause();
    const yawBefore: number = renderer.cameraYaw();
    const startedAt = performance.now();
    const label = loadingLabel(this.data!.mapName(mapId));
    ui.loadingProgress(0.03, label);
    const progress = (f: number): void => {
      if (run === this.run) ui.loadingProgress(0.03 + 0.92 * f, label);
    };
    if (this.moved) this.dropMap();
    if (this.map?.mapId !== mapId) this.dropMap();
    const terrain: Terrain = this.terrain ?? closePens(mapId, await world.loadTerrain(mapId));
    if (run !== this.run) return;
    const near = { x, y, z: terrain.heightAt(x, y) };
    if (this.map?.mapId === mapId) {
      this.map.update(near);
      await this.map.settled?.();
      if (run !== this.run) return;
    } else {
      const map: MapHandle = await world.assets.loadMap(mapId, progress, near);
      if (run !== this.run) {
        map.release();
        return;
      }
      this.map = map;
      renderer.setMap(map, terrain);
      await world.showMapFx(mapId, map);
      if (run !== this.run) return;
    }
    this.terrain = terrain;
    world.effects?.clear();
    world.mark?.clear();
    sim.reset(terrain);
    this.look = undefined;
    renderer.frame(sim, 0, performance.now());
    ui.loadingProgress(0.96, text.arriving);
    await own;
    if (run !== this.run) return;
    for (await session.mapLoaded(); run === this.run && !this.standing(world); ) await nextFrame();
    const me = sim.entity(sim.self.id);
    const aim = (): void => {
      if (gate) renderer.resetCamera(false, yawBefore + gate.turn, true);
      else renderer.resetCamera(entering, this.look ?? nearestNpcAngle(sim));
    };
    if (gate && me) me.facing = gate.facing;
    if (gate) aim();
    else renderer.resetCamera(false, this.look ?? nearestNpcAngle(sim));
    const frame = async (): Promise<void> => {
      this.step(1);
      renderer.frame(sim, 0, await nextFrame());
    };
    await frame();
    let settled = false;
    const since = performance.now();
    for (void Promise.resolve(this.map?.settled?.()).then(() => (settled = true)); run === this.run && !settled && performance.now() - since < SETTLE_MAX_MS; )
      await frame();
    for (let i = 0; i < ARRIVE_MIN_FRAMES || performance.now() - startedAt < ARRIVE_MIN_MS; i++) {
      if (run !== this.run) return;
      await frame();
    }
    if (run !== this.run) return;
    aim();
    this.phase = "play";
    this.clock.restart();
    this.hudAtMs = 0;
    this.updateHud(0);
    ui.show("play", undefined);
    this.host?.show(true);
    if (this.map && this.terrain) world.onward?.begin(mapId, this.map, this.terrain);
    this.layThings();
    music?.(mapId);
    this.parts.input.setEnabled(true);
    this.controls!.arrived();
    if (gate && !matchMedia("(prefers-reduced-motion: reduce)").matches && this.parts.veil) sim.intent({ t: "moveTo", ...gate.on });
    world.moments?.arrived();
  }

  standing({ sim }: GameWorld): boolean {
    return this.inWorld && sim.self !== null && sim.entity(sim.self.id) !== undefined;
  }

  pauseControls(): void {
    this.parts.input.setEnabled(false);
    this.controls?.release();
  }

  leave(): void {
    this.run++;
    this.creating = false;
    this.playing = null;
    this.inWorld = false;
    this.pauseControls();
    this.world?.effects?.clear();
    this.world?.moments?.leave();
    this.host?.end();
    this.dropMap();
  }

  dropMap(): void {
    this.world?.onward?.end();
    this.moved = false;
    if (this.map) {
      const world = this.world!;
      world.renderer.setMap(null, null);
      world.mark?.clear();
      void world.showMapFx(null);
      world.setThings([]);
      this.map.release();
      this.terrain = null;
      this.map = null;
    }
  }

  logOut(): void {
    if (this.parts.session.phase === "closed" || this.parts.session.phase === "idle") this.toLogin();
    else this.parts.session.quit();
  }

  async backToCharacters(): Promise<void> {
    this.leave();
    const run = this.run;
    this.phase = "loading";
    this.parts.ui.show("loading", { label: text.leaving });
    this.listOr(run, await this.parts.session.toCharSelect());
  }

  listOr(run: number, result: LoginResult): void {
    if (run !== this.run) return;
    if (result.ok) this.toCharacters(result.chars);
    else this.toLogin(loginMessage(result.error));
  }

  onClosed(reason: ClosedReason, code?: number): void {
    if (reason === "logout") this.toLogin();
    else if (reason === "network") this.askToReconnect(text.lost);
    else {
      this.stop();
      this.parts.prompt.show(text.endedTitle, code === OTHER_LOGIN ? text.otherLogin : text.kicked, [
        { label: text.toLogin, main: true, act: () => this.toLogin() },
      ]);
    }
  }

  stop(): void {
    this.riseAsked = false;
    this.run++;
    this.phase = "lost";
    this.pauseControls();
    this.host?.end();
  }

  askToReconnect(message: string): void {
    this.stop();
    this.parts.prompt.show(text.lostTitle, message, [
      { label: text.toLogin, act: () => this.logOut() },
      { label: text.reconnect, main: true, act: () => void this.reconnect() },
    ]);
  }

  async reconnect(): Promise<void> {
    const run = ++this.run;
    const was = this.playing;
    this.parts.prompt.show(text.lostTitle, text.reconnecting, []);
    if (await this.askToReload(run)) return;
    const result = await this.parts.session.toCharSelect();
    if (run !== this.run) return;
    if (!result.ok) {
      this.askToReconnect(result.error === "network" || result.error === "timeout" ? text.stillLost : loginMessage(result.error));
      return;
    }
    this.toCharacters(result.chars);
    const again = was && result.chars.find((c) => c.charId === was.charId);
    if (again) void this.enter(again);
  }

  async askToReload(run: number): Promise<boolean> {
    const { isOld, reload, prompt } = this.parts;
    const old = isOld && reload ? await isOld() : false;
    if (run !== this.run) return true;
    if (old) prompt.show(text.updatedTitle, text.updated, [{ label: text.updatedLoad, main: true, act: () => reload!() }]);
    return old;
  }

  connectionTrouble(run: number, e: unknown): void {
    if (run !== this.run) return;
    console.warn(e);
    this.askToReconnect(text.lost);
  }

  loadFailed(run: number, e: unknown): void {
    if (run !== this.run) return;
    console.error(e);
    if (e instanceof WorldMountError) {
      this.stop();
      this.parts.prompt.show(text.no3dTitle, text.no3d, [{ label: text.toLogin, main: true, act: () => this.logOut() }]);
    } else this.askToReconnect(this.world ? text.enterFailed : text.worldFailed);
  }

  onInput(e: InputEvent): void {
    if (this.phase !== "play") return;
    this.controls!.input(e);
    this.flush();
  }

  onMessage(e: ServerMsg): void {
    const { world } = this;
    if (!world || this.phase === "lost") return;
    if (world.onward) world.onward.receive(e);
    else world.sim.apply(e);
    if (e.t === "initMChar") {
      this.inWorld = true;
      world.day.set(e.gameSecondOfDay);
    }
    if (e.t === "attack" && e.skill && e.error === 0) {
      if (!this.resting) world.effects?.castStarted(e.casterId, e.code, e.targets[0]?.targetId ?? null, e.targets.map((t) => t.targetId));
    } else if (e.t === "attack" && e.error === 0 && e.targets[0]) world.effects?.attackStarted(e.casterId, e.targets[0].targetId);
    if (e.t === "warp") this.route();
  }

  layThings(): void {
    const { world, host } = this;
    if (world && host) world.setThings(this.map ? [...host.things].map((t) => world.view.toScene(t)) : []);
  }

  flush(): void {
    const { sim, onward } = this.world!;
    for (const msg of sim.drainOutbox()) this.parts.session.send(onward ? onward.send(msg) : msg);
  }

  step(steps: number): void {
    const { sim } = this.world!;
    this.controls!.beforeSteps();
    for (let i = 0; i < steps; i++) sim.step();
    this.flush();
    this.route();
  }

  route(): void {
    const { renderer, effects, sim } = this.world!;
    for (const e of sim.drainEvents() as SimEvent[]) {
      if (!this.resting || !MOMENTARY.has(e.t)) {
        renderer.event(e);
        effects?.event(e);
        this.world!.moments?.event(e);
      }
      this.host?.happened?.(e);
      this.tell(e);
    }
  }

  offerRise(by: string): void {
    this.riseAsked = true;
    this.parts.prompt.show(text.riseTitle, riseText(by), [
      { label: text.riseNo, act: () => this.closeRise() },
      {
        label: text.riseYes,
        main: true,
        act: () => {
          this.closeRise();
          this.world?.sim.intent({ t: "acceptRise" } satisfies Intent);
        },
      },
    ]);
  }

  closeRise(): void {
    this.riseAsked = false;
    this.parts.prompt.hide();
  }

  tell(e: SimEvent): void {
    const { ui } = this.parts;
    switch (e.t) {
      case "mapChange":
        void this.changeMap(e.mapId, e.tileX * 25, e.tileY * 25);
        break;
      case "chat":
        this.say(e.type === CHAT_WHISPER ? "whisper" : "normal", e.sender, e.text);
        break;
      case "notice":
        this.say(performance.now() - this.commandAtMs < COMMAND_ECHO_MS ? "system" : "notice", "", translateServerText(e.text));
        break;
      case "expGain":
        if (e.amount > 0) this.say("system", "", appText("experience", { n: e.amount }));
        break;
      case "levelUp":
        this.say("system", "", appText("levelUp", { level: e.level }));
        break;
      case "selfDied":
        this.controls?.autoAttack(false);
        this.say("system", "", e.killerName ? appText("slain", { name: e.killerName }) : appText("fallen"));
        break;
      case "systemText": {
        if (this.controls?.autoAttackFailed(e.key)) break;
        const message = systemMessage(e.key, e.args);
        if (message) ui.toast(message);
        else console.info("server:", e.key, ...(e.args ?? []));
        break;
      }
      case "targetChanged":
        this.host?.targetChanged(e.id);
        if (e.id === null && this.controls) this.controls.lookAtMs = 0;
        this.hudAtMs = 0;
        break;
      case "riseOffered":
        this.offerRise(e.by);
        break;
      case "selfRevived":
        if (this.riseAsked) this.closeRise();
        this.hudAtMs = 0;
        break;
      case "selfVitals":
        this.hudAtMs = 0;
    }
  }

  rest(on: boolean): void {
    this.resting = on;
    this.pause();
  }

  /** While a map loads, a sleeping window in view still draws, or it would stay empty until it is used. */
  pause(): void {
    const { renderer } = this.world ?? {};
    const paused = this.resting && (document.hidden || this.phase !== "loading");
    if (renderer && renderer.paused !== paused) renderer.setPaused(paused);
  }

  /** A resized canvas is empty: a sleeping window in view draws its picture once more. */
  redraw(): void {
    if (!this.resting || document.hidden || this.phase !== "play" || !this.map) return;
    const { renderer, sim } = this.world!;
    renderer.setPaused(false);
    renderer.frame(sim, this.clock.alpha, performance.now());
    renderer.setPaused(true);
  }

  /** `undrawn`: everything but the picture. */
  frame(now: number, undrawn = false): void {
    if (!this.world || (this.phase !== "play" && this.phase !== "lost")) return;
    this.pause();
    if (this.phase === "play") {
      const { self } = this.world.sim;
      const me = self && this.world.sim.entity(self.id);
      if (me) {
        const at = this.world.onward?.home(me.pos) ?? me.pos;
        this.stood = { map: this.mapId, x: at.x, y: at.y };
      }
      this.world.onward?.frame(now);
      this.controls!.frame(now);
      this.world.sim.duelOpponent = this.host?.duelOpponent ?? null;
      this.step(this.clock.advance(now, undrawn ? UNDRAWN_STEPS : undefined));
      if (this.phase !== "play") return;
      this.updateHud(now);
    }
    if ((this.resting || !undrawn) && this.map) this.world.renderer.frame(this.world.sim, this.phase === "play" ? this.clock.alpha : 1, now);
    if (this.phase === "play") this.host?.frame(now);
  }

  updateHud(now: number): void {
    if (this.hudAtMs !== 0 && now - this.hudAtMs < HUD_EVERY_MS) return;
    this.hudAtMs = now;
    const state: HudState | null = hudState(this.world!.sim, this.data!, this.world!.assets);
    if (state) this.parts.ui.hud(this.host ? { ...state, quick: this.host.quick(), near: this.host.near } : state);
  }
}
