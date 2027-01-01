import { namespace } from "../i18n/i18n.js";
import { AUTO_ATTACK_EFFECT, SAFE_TEXT_EFFECT, virtualEffect } from "../app/server/effects.js";
import type { ShownEffect } from "../app/server/effects.js";
import { onInvites, resetInvites, togetherEffect } from "../app/server/invites.js";
import { setStaff } from "../ui/staff-list.js";
import { switchRow } from "../ui/settings-widgets.js";
import { quickBarLayout } from "../ui/quick-bar-layout.js";
import { pickupHint } from "../ui/pickup-hint.js";
import { autoConfig, saveAutoConfig, skillUse, toggleSkill, wantedLoot } from "../app/auto-config.js";
import type { AutoConfig, SkillUse } from "../app/auto-config.js";
import { isGaugeSkill } from "../game/gauge.js";
import {
  HP_OVER_TIME_EFFECT,
  MP_OVER_TIME_EFFECT,
  RESTORE_HP_EFFECT,
  RESTORE_MP_EFFECT,
  hasUseEffect,
  isQuestItem,
  unmetNeeds,
} from "../panels/social/card/item-rules.js";
import { isFood } from "../panels/social/card/item-tables.js";
import type { Item, ItemInfo } from "../panels/social/card/types.js";
import type { GroundItem } from "../panels/items/store.js";
import { TIP_WINDOWS, tipActionOf } from "../app/tips.js";
import { settingsText } from "../i18n/texts/settings.js";
import { viewportSize } from "../ui/size.js";
import { isTextField } from "../input/keyboard.js";
import { hostText } from "../i18n/texts/host.js";
import { EMOTES, emoteCode } from "../data/emotes.js";
import { joinFrame, splitFrame } from "@laxelore/protocol/frames.js";
import { GUILD_INVITE_PATTERN } from "@laxelore/protocol/guild.js";
import { isPickId, tapPickers } from "../game/pick.js";
import { rideState } from "../game/rides.js";
import { loadCraft } from "../panels/social/craft/craft.js";
import { BattleGauge } from "../panels/social/card/battle-gauge.js";
import { loadItems } from "../panels/items/items.js";
import { duelRecord } from "../panels/items/duels.js";
import { QuickBars } from "../panels/items/quick-bars.js";
import { plainLinkedText } from "../panels/social/link-text.js";
import { ItemLinkCard } from "../panels/social/item-link-card.js";
import { translateNotice } from "../panels/social/translation.js";
import { shownLinks, shownText } from "../panels/social/chat-lines.js";
import { enemies } from "../panels/social/enemies.js";
import { createSocial } from "../panels/social/social.js";
import type { CommunityTab } from "../panels/social/community-panel.js";
import type { Sound } from "../audio/sound.js";
import type { QuickSlotView } from "../ui/hud.js";
import { DuelClock } from "../panels/social/duel-clock.js";
import { labelQuickBarKeys, loadKeyboardLayout } from "../input/key-labels.js";
import { createCryptOrb } from "../props/crypt/orb-loader.js";
import { worldTexts } from "../hud/world/texts.js";
import { releaseTargetMessage, WorldOpcode } from "../hud/world/protocol.js";
import { guideText, questPrey } from "../hud/world/guide.js";
import { createWorld, loadWorldCore } from "../hud/world/world.js";
import { taming, tameInbox } from "../fx/taming-state.js";
import { UiSounds } from "../fx/ui-sounds.js";
import { WindowStack } from "../hud/windows.js";
import { buildActionBar, AttackSlot, createWindowButtons } from "./hud-bar.js";
import { tMark, TargetOfTargetButton, MarkButton, CombatLog, KillStreak, FollowTarget } from "./combat.js";
import { AutoRun } from "./auto-run.js";
import type { Leg, RunEnd, RunGuide, RunWay } from "./auto-run.js";
import { RunBar } from "./run-bar.js";
import { AutoWindow } from "./auto-window.js";
import type { AutoSkill } from "./auto-window.js";
import { EffectsBar, protectionEffect, HoldLimit } from "./effects.js";
import { Disguise } from "./disguise.js";
import { Crypt, cryptMoments, cryptThings, cryptChestNearby, cryptChests } from "./crypt.js";
import { Rest, EmoteWindow, PaceButton } from "./rest.js";
import { Signals, Revive } from "./signals.js";
import { Gates, GuideSign } from "./gates.js";
import { CastBar, ForgeStage } from "./craft.js";
import { Loot } from "./loot.js";
import { keyLabel, hostKeyAction } from "./keys.js";
import { SettingsWindow, controlsPage } from "./settings.js";
import { HelpWindow, addHelpButtons, LoadingHints } from "./help.js";
import { PictureNote, PictureTaker, BareMode, pictureMenu, foldButtons } from "./picture.js";
import { Translator, NpcSpeech } from "./chat.js";
import { Refusals, PartyTracker, FirstsBanner } from "./social.js";
import { createMarket } from "./market.js";
import { RESET_WINDOW, ResetWindow } from "./reset.js";
import { Post } from "./post.js";
import type { PostPlace } from "./post.js";
import { installQuestHints, Tips } from "./tips.js";
import { Taming } from "./tame.js";

export interface Point {
  x: number;
  y: number;
}

export interface RawFrame {
  id: number;
  body: Uint8Array;
}

export interface SimEvent {
  t: string;
  [key: string]: unknown;
}

export interface HostEntity {
  id: number;
  name: string;
  kind: string;
  pos: Point & { z?: number };
  facing: number;
  hp: number;
  maxHp: number;
  mp: number;
  maxMp: number;
  dead: boolean;
  isSelf: boolean;
  level: number;
  anim?: string;
  fights?: number | null;
  look?: unknown;
  sitting?: boolean;
  walks?: boolean;
  protected?: boolean;
  protectedUntilMs?: number;
  templateId?: number;
}

export interface HostSelf {
  id: number;
  name: string;
  targetId: number | null;
  held?: boolean;
  stands?: boolean;
  effects?: unknown;
  skillBook?: number[];
  cooldownEndsMs: Map<number, number>;
  blocks: { level: number; exp: number; statPoints: number; skillPoints: number; curMp: number };
}

export interface HostSim {
  timeMs: number;
  self: HostSelf | null | undefined;
  idle?: boolean;
  entity(id: number): HostEntity | undefined;
  entities(): Iterable<HostEntity>;
  apply(event: unknown): void;
}

export interface HostGame {
  sim(): HostSim | null | undefined;
  intent(intent: { t: string; [key: string]: unknown }): void;
  sound?(id: number): void;
  audio?: Sound;
  session: {
    sendRaw(bytes: Uint8Array): void;
    onRaw(listener: (bytes: Uint8Array) => void): void;
    playersFight?: boolean;
    openText?: boolean;
    chatChars?: number;
  };
  ui: {
    toast(text: string, kind?: unknown): void;
    cancel(): boolean;
    chatLine(kind: string, from: string, text: string): void;
  };
  data: {
    expForLevel(level: number): number;
    monster(id: number): { name: string; level: number } | undefined;
    mapName(id: number): string;
    skill(code: number): { code: number; name: string; baseId: number; costMp: number; cooldownMs: number; passive: boolean; target: string } | undefined;
  };
  assets: { hasMap(id: number): boolean; icon(kind: string, id: number): unknown };
  scene: any;
  project(id: number): { x: number; y: number; above?: number; gap?: number; scale?: number } | null | undefined;
  market?(): unknown;
  posts?(places: PostPlace[]): void;
  speech?: { settings(): { bubbles: boolean; npcs: boolean }; device: "phone" | "tablet" | "desktop" };
  prepare?(code: number): void;
  campfires?: {
    onChange(listener: () => void): void;
    warms(pos: Point): boolean;
    list(): Iterable<{ id: number; owner?: string; x: number; y: number }>;
  };
  menu?: { buttons?: Node[]; settings?: { controls?: Node[]; interface?: Node[]; [page: string]: Node[] | undefined } };
  cameraYaw?(): number;
  hour?(): number | null;
  walkable?(x: number, y: number): boolean;
  beside?(from: Point, to: Point, range: number, within: number): Point | null | undefined;
  /** The way on foot to within `near` tiles, however long: empty when already there, null when there is none. */
  way?(from: Point, to: Point, near: number): Point[] | null;
  face?(id: number, facing: number): void;
  leave(): void;
}

export interface HostThing {
  id: number;
  kind: string;
  x: number;
  y: number;
  [key: string]: unknown;
}

export type HostEvent =
  | { t: "things" }
  | { t: "cast"; id: number; seq: number; ms: number }
  | { t: "pose"; id: number; on: boolean; at?: Point }
  | { t: "promoted"; id: number }
  | { t: "autoRun" }
  | { t: "hunt"; on: boolean };

const BAR_SIZE = 30;
const WALK_SHORT = 0.75;
const WALK_GIVE_UP_MS = 3e4;
const STUCK_MS = 700;
const STRAIGHT_AFTER_MS = 200;
const TILE = 25;
const RUN_CORNER = 12;
const TRADE_FAR = 350;
const USE_REACH = 500;
const GATHER_NEAR = 300;
const PICK_WAIT_MS = 1200;
const PICK_NEAR = 75;
const HOLD_PICK_MS = 1500;
const POTION_EVERY_MS = 3000;
const HP_POTIONS = [RESTORE_HP_EFFECT, HP_OVER_TIME_EFFECT];
const MP_POTIONS = [RESTORE_MP_EFFECT, MP_OVER_TIME_EFFECT];
/** A potion the server did not take is left alone this long. */
const POTION_AGAIN_MS = 15_000;
const QUEST_DONE = /^Quest completed: /;
const KIND_NPC = 3;
const KIND_GROUND = 4;
const KIND_NODE = 7;
const POINTS_BOOK = 5141e3;
const tWorld = namespace("world", worldTexts as unknown as Record<string, string>);
const BETTER_SOUND = 17069;
const distance = (a: Point, b: Point): number => Math.hypot(a.x - b.x, a.y - b.y);
const SERVICE_WINDOWS: Record<string, string> = {
  shop: "shop",
  storage: "storage",
  skills: "skills",
  enhance: "craft",
  craft: "craft",
  market: "market",
};

export const createHost = async (game: HostGame): Promise<Host> => {
  const sounds = new UiSounds({ sound: (id: number) => game.sound?.(id), me: () => game.sim()?.self?.id });
  const heard = sounds.listen(game as never) as HostGame;
  return new Host(heard, ...(await prepareItems(heard)), sounds);
};

type PrepareResult = [Items, Craft, (frame: RawFrame) => void, () => Point | null, { id: () => number }];

async function prepareItems(game: HostGame): Promise<PrepareResult> {
  const send = (frame: RawFrame): void => game.session.sendRaw(joinFrame(frame as never));
  const position = (): Point | null => {
    const sim = game.sim();
    const id = sim?.self?.id;
    return id === undefined ? null : (sim!.entity(id)?.pos ?? null);
  };
  const party = { id: () => 0 };
  const [items] = await Promise.all([
    loadItems({ send, position, partyId: () => party.id(), keys: false, quickDrag: "always" } as never),
    loadWorldCore(),
  ]);
  return [items, await loadCraft({ items } as never), send, position, party];
}

const SELF_EMOTE = 13;

type Items = any;
type Craft = any;
type Social = any;
type World = any;
type Loose = { t: string } & Record<string, any>;

interface WalkGoal {
  id: number | undefined;
  within: number;
  at: Point;
  range: number;
  /** Auto-run walks: it finds out itself when it gets nowhere. */
  run: boolean;
  until: number;
  straight: boolean;
  stoodAt: Point | null;
  stoodSince: number;
  then: () => void;
}

export class Host {
  game: HostGame;
  items: Items;
  craft: Craft;
  send: (frame: RawFrame) => void;
  me: () => Point | null;
  sounds: UiSounds;
  #listeners = new Set<(event: HostEvent) => void>();
  #windows: WindowStack;
  #windowButtons = createWindowButtons((name) => {
    this.game.ui.cancel();
    this.#action(name);
  });
  #root: HTMLElement | null = null;
  #world: World | null = null;
  #social: Social | null = null;
  #worldChat = switchRow(
    settingsText("worldChat"),
    () => this.#social?.model.world?.on === true,
    (on) => this.#social?.model.readWorld(on),
  );
  #gates: Gates | null = null;
  #guideSign: GuideSign | null = null;
  #translator = new Translator(
    (frame) => this.send(frame),
    () => this.#social?.model ?? null,
  );
  #refusals = new Refusals();
  #follow = new FollowTarget({
    entity: (id) => this.game.sim()?.entity(id),
    intent: (intent) => this.game.intent(intent as never),
  });
  #shown = false;
  #dead = false;
  #poses = new Map<number, number>();
  #walk: WalkGoal | null = null;
  #picking: { id: number; since: number; lost?: boolean } | null = null;
  #keepPicking = false;
  #holdPick: { until: number; held: boolean } | null = null;
  #skipped = new Set<number>();
  #npcWindow: { npcId: number; window: string; seen: boolean } | null = null;
  #figure: { canvas: HTMLCanvasElement; wear(look: unknown): void; frame(now: number): void; dispose(): void } | "loading" | null =
    null;
  #killStreak: KillStreak;
  #duelClock: DuelClock;
  #forge: ForgeStage;
  #combatLog: CombatLog;
  #tips: Tips;
  #signals: Signals;
  #loadingHints = new LoadingHints();
  #firsts: FirstsBanner;
  #gauge = new BattleGauge();
  #help = new HelpWindow();
  #note = new PictureNote();
  #picture: PictureTaker;
  #bare: BareMode;
  #revive: Revive;
  #holdLimit = new HoldLimit({
    send: (frame) => this.send(frame),
    apply: (event) => this.game.sim()?.apply(event),
  });
  #market: ReturnType<typeof createMarket>;
  #post: Post;
  #speech: NpcSpeech;
  #emotes: EmoteWindow;
  #rest: Rest;
  #castBar: CastBar;
  #runBar = new RunBar(() => this.stopRun());
  #run = new AutoRun({
    guide: (questId) => {
      const guide = this.#world?.guide as RunGuide | null | undefined;
      return guide?.quest.id === questId ? guide : null;
    },
    mapId: () => this.#world?.model?.mapId ?? 0,
    me: () => {
      const me = this.me();
      return me && { x: me.x / TILE, y: me.y / TILE };
    },
    money: () => this.#world?.model?.self.money ?? 0,
    held: () => this.game.sim()?.self?.held === true,
    walkable: (x, y) => this.game.walkable?.(x * TILE, y * TILE) ?? true,
    path: (from, to, near) =>
      this.game
        .way?.({ x: from.x * TILE, y: from.y * TILE }, { x: to.x * TILE, y: to.y * TILE }, near)
        ?.map((p) => ({ x: p.x / TILE, y: p.y / TILE })) ?? null,
    walkTo: (at, then) => this.#walkTo({ x: at.x * TILE, y: at.y * TILE }, RUN_CORNER, then, undefined, undefined, true),
    walking: () => this.#walk !== null,
    halt: () => {
      this.#walk = null;
      this.game.intent({ t: "stop" });
    },
    offer: (way) => (way.kind === "ship" ? this.#world?.offerShip(way) === true : this.#gates?.offer(way.to) === true),
    offered: (way) => (way.kind === "ship" ? this.#world?.shipOffered === true : this.#gates?.offered === true),
    paying: (way) => (way.kind === "ship" ? this.#world?.travelling === true : this.#gates?.travelling === true),
    withdraw: () => {
      this.#world?.stopTalking();
      this.#gates?.view.close();
    },
    hunt: (on) => {
      if (on && !this.prey?.monsters.length) return false;
      // Auto attack leaves a chosen person alone, as the one who gave the quest may be; its last blow is not repeated.
      this.game.intent(on ? { t: "select", id: null } : { t: "endAttack" });
      this.#emit({ t: "hunt", on });
      return true;
    },
    idle: () => this.game.sim()?.idle === true && !this.busy && !this.#picking,
    prey: () => {
      const me = this.me();
      const kinds = this.prey?.monsters ?? [];
      if (!me) return [];
      return [...(this.game.sim()?.entities() ?? [])]
        .filter((e) => e.kind === "monster" && !e.dead && kinds.includes(e.templateId ?? 0))
        .sort((a, b) => distance(me, a.pos) - distance(me, b.pos))
        .map(({ pos }) => ({ x: pos.x / TILE, y: pos.y / TILE }));
    },
    ended: (why, guide, leg) => this.#runEnded(why, guide, leg),
  });
  #pace: PaceButton;
  #effects: EffectsBar;
  #autoWindow: AutoWindow;
  #reset: ResetWindow;
  #attackSlot: AttackSlot;
  #disguise: Disguise;
  #taming: Taming;
  #markButton: MarkButton;
  #aimButton: TargetOfTargetButton;
  #quickBars = new QuickBars();
  #crypt: Crypt;
  #linkCard: ItemLinkCard;
  #loot: Loot;
  constructor(
    game: HostGame,
    items: Items,
    craft: Craft,
    send: (frame: RawFrame) => void,
    me: () => Point | null,
    party: { id: () => number },
    sounds: UiSounds,
  ) {
    this.game = game;
    this.items = items;
    this.craft = craft;
    this.send = send;
    this.me = me;
    this.sounds = sounds;
    this.#autoWindow = new AutoWindow({
        config: () => this.auto,
        save: () => saveAutoConfig(this.items.store.charId),
        skills: (use) => this.#autoSkills(use),
        toggle: (use, baseId) => this.#toggleAuto(use, baseId),
    });
    sounds.bag = (slot: number) => items.store.bag[slot]?.id;
    this.#killStreak = new KillStreak({ serial: () => items.store.serial, sound: (id) => game.sound?.(id) });
    this.#duelClock = new DuelClock({
      me: () => game.sim()?.self?.id,
      send: (frame: RawFrame) => this.send(frame),
      say: (text: string) => {
        this.#systemLine(text);
        game.ui.toast(text);
      },
      sound: (id: number) => game.sound?.(id),
      cheer: (objectId: number) => game.sim()?.apply({ t: "emote", objectId, emote: SELF_EMOTE }),
    } as never);
    craft.store.stage = this.#forge = new ForgeStage({ scene: () => game.scene } as never);
    this.#combatLog = new CombatLog({
      me: () => game.sim()?.self?.id ?? null,
      name: (id) => game.sim()?.entity(id)?.name,
      skill: (code) => items.store.tables.skill(code)?.name,
      inParty: (id) => this.#social?.model.party?.members.some((m: { objectId: number }) => m.objectId === id) === true,
      line: (kind, text) => this.#social?.addLine(kind, text),
    });
    this.#signals = new Signals({ store: items.store, toast: (text: string) => game.ui.toast(text) } as never);
    this.#firsts = new FirstsBanner({
      send,
      say: (text: string) => this.#social?.addLine("notice", text),
      sound: (id: number) => game.sound?.(id),
    } as never);
    this.#revive = new Revive({
      store: items.store,
      rise: () => game.intent({ t: "revive", here: true }),
      shut: () => this.#crypt.inside,
    } as never);
    items.extend({
      actions: (slot: number) =>
        items.store.bag[slot]?.id === POINTS_BOOK
          ? [{ label: tWorld("tabPoints"), run: () => this.#world?.toggle("points") }]
          : [],
    });
    this.#market = createMarket({
      items,
      facing: () => {
        const sim = game.sim();
        const id = sim?.self?.id;
        return (id !== undefined && sim!.entity(id)?.facing) || 0;
      },
      walkTo: (at: Point, range: number, then: () => void) => this.#walkTo(at, range, then),
      mapId: () => this.#world?.model?.mapId ?? 0,
      figures: () => game.market?.(),
      npcName: (id: number) => this.#world?.model?.data.npc(id)?.name ?? "",
    } as never);
    this.#post = new Post({
      items,
      data: game.data,
      world: () => this.#world,
      map: () => this.#world?.model?.mapId ?? 0,
      mapName: (id: number) => this.#world?.model?.mapName(id),
      walkTo: (at: Point, range: number, within: number, then: () => void) =>
        this.#walkTo(at, range, then, undefined, within),
      tell: (text: string) => {
        this.#systemLine(text);
        game.ui.toast(text);
      },
      changed: () => this.#emit({ t: "things" }),
      draw: (places: PostPlace[]) => game.posts?.(places),
    } as never);
    this.#speech = new NpcSpeech(
      {
        entities: () => game.sim()?.entities() ?? [],
        entity: (id) => game.sim()?.entity(id),
        project: (id) => game.project(id),
        marked: () => this.#world?.markers() ?? [],
        settings: () => game.speech?.settings() ?? { bubbles: true, npcs: true },
        talkingTo: () => this.#world?.talkingTo ?? this.#npcWindow?.npcId ?? null,
      },
      game.speech?.device ?? "desktop",
    );
    this.#tips = new Tips(
      game,
      () => items.ui.touch,
      undefined,
      (did) => {
        const model = this.#world?.model;
        if (this.#root?.querySelector(".lx-shade:not([hidden]) .lx-menu")) did("menu");
        if (this.#world?.talkingTo != null) did("talk");
        if (model && model.active.size + model.completed.size > 0) did("accept");
        if (model && model.completed.size > 0) did("handIn");
        if (this.#social?.model.party) did("party");
        if (quickBarLayout.first > 0 || quickBarLayout.visible > 1) did("secondBar");
      },
      () => this.#reset.rule,
    );
    sounds.heard = (frame: { id: number; body: Uint8Array }) => {
      const action = tipActionOf(frame);
      if (action) this.#tips.did(action);
    };
    const small = (): boolean => {
      const { width, height } = viewportSize();
      return width < 1200 || height < 640;
    };
    this.#emotes = new EmoteWindow({
      play: (id) => this.#emote(id),
      rest: () => this.#toggleRest(),
      opened: () => game.prepare?.(emoteCode(EMOTES[0]!.id)),
      small,
    });
    this.#windows = new WindowStack({ small, changed: () => this.#windowsChanged() });
    this.#picture = new PictureTaker(this.#note, { scene: () => game.scene, touch: () => items.ui.touch });
    this.#bare = new BareMode(this.#note, {
      key: () => keyLabel("bare"),
      touch: () => items.ui.touch,
      labels: (on) => game.scene?.labels(on),
    });
    party.id = () => this.#social?.model.party?.id ?? 0;
    const { ui } = items;
    this.#rest = new Rest({
      toast: (text) => game.ui.toast(text),
      rest: (on) => this.#restNow(on),
      get key() {
        return keyLabel("rest") || "/rest";
      },
      touch: () => ui.touch,
    });
    this.#pace = new PaceButton({
      toast: (text) => game.ui.toast(text),
      ask: (walk) => game.intent({ t: "pace", walk }),
      key: () => keyLabel("pace"),
      touch: () => ui.touch,
    });
    this.#castBar = new CastBar({
      items,
      send,
      prepare: (code: number) => game.prepare?.(code),
      began: () => {
        if (ui.touch) ui.closeAll();
      },
      show: (id: number, seq: number, ms: number) => this.#emit({ t: "cast", id, seq, ms }),
    } as never);
    this.#linkCard = new ItemLinkCard(items.store);
    this.#loot = new Loot({
      send: (frame: RawFrame) => this.send(frame),
      me: () => game.sim()?.self?.id ?? null,
      store: items.store,
      card: this.#linkCard,
      monster: (id: number) => game.data.monster(id)?.name ?? "",
      sound: (id: number) => game.sound?.(id),
      line: (text: string, links: unknown) => {
        const model = this.#social?.model;
        model?.addLine(model.party ? "party" : "system", text, "", false, undefined, links);
      },
      toast: (text: string) => game.ui.toast(text),
      changed: () => this.#social?.itemsChanged(),
      waits: () => this.#crypt.waits,
    } as never);
    this.#effects = new EffectsBar({
      sim: () => game.sim(),
      text: ({ remainingMs, ...effect }) =>
        items.store.tables.effectText({ ...effect, durationMs: remainingMs ?? -1 }, false),
      more: (id) => this.#crypt.effects(id) as ShownEffect[],
      safe: (entity, nowMs, own) =>
        protectionEffect(entity, nowMs, own, () =>
          items.store.tables.effectText({ id: SAFE_TEXT_EFFECT, p0: 0, p1: 0, p2: 0, durationMs: -1 }, false),
        ),
      states: () =>
        [
          this.#rest.effect,
          this.#pace.effect,
          this.#autoAttacks ? virtualEffect(AUTO_ATTACK_EFFECT, this.#autoAttackText()) : null,
          togetherEffect(this.#social?.model.party?.members.length ?? 0),
        ].filter((e): e is ShownEffect => e !== null),
    });
    this.#disguise = new Disguise({
      send: (frame: RawFrame) => this.send(frame),
      toast: (text: string, kind: unknown) => game.ui.toast(text, kind),
      entity: (id: number) => game.sim()?.entity(id),
      monster: (id: number) => game.data.monster(id),
      small,
      self: () => {
        const id = game.sim()?.self?.id;
        const view = id === undefined ? undefined : game.sim()!.entity(id);
        return id !== undefined && view ? { id, view } : null;
      },
      count: (itemId: number) => items.store.countOf(itemId),
      skill: (code: number) => items.store.tables.skill(code * 10),
      before: () => this.walked(),
      page: {
        get open() {
          return skillPage.chosen && ui.isOpen("skills");
        },
        get around() {
          return ui.isOpen("skills");
        },
        offer: (el: HTMLElement) => skillPage.offer(el),
        close: () => ui.close("skills"),
      },
    } as never);
    this.#crypt = new Crypt({
      game,
      send: (frame: RawFrame) => this.send(frame),
      say: (text: string) => this.#systemLine(text),
      mapId: () => this.#world?.model?.mapId ?? 0,
      map: (id: number) => this.#world?.model?.data.map(id),
      itemName: (id: number) => items.store.tables.item(id)?.name ?? "",
      itemIcon: (id: number) => this.#itemIcon(id),
      itemModel: (id: number) => items.store.tables.item(id)?.dropModel ?? 0,
      party: () => {
        const model = this.#social?.model;
        return model?.party
          ? {
              leads: model.isLeader,
              members: model.party.members.filter((m: { state: string }) => m.state !== "offline"),
            }
          : null;
      },
      seek: (text: string) => this.#social?.prepare(text),
      invite: {
        word: () => this.#social?.model.text.invite ?? "",
        ask: (name: string) => this.#social?.model.act("invite", name) === true,
      },
      walkTo: (at: Point, range: number, then: () => void) =>
        this.#walkTo(at, range, () => {
          this.game.intent({ t: "stop" });
          then();
        }),
      busy: () =>
        this.#dead ||
        this.#modal ||
        this.#windows.any ||
        this.#social?.model.trade != null ||
        this.craft.store.gathering != null,
      makeWay: () => this.#makeWay(),
    } as never);
    const select = (id: number): void => this.#social?.take(id);
    this.#markButton = new MarkButton({
      sim: () => game.sim(),
      model: () => this.#social?.model,
      scene: () => game.scene,
      select,
      toast: (text) => game.ui.toast(text),
      key: () => (ui.touch ? "" : keyLabel("mark")),
    });
    this.#aimButton = new TargetOfTargetButton({ sim: () => game.sim(), select });
    const skillPage = ui.skillPage(this.#disguise.title, this.#disguise.el);
    items.extend({ cancel: () => this.#disguise.back() });
    this.#crypt.extras.push(cryptMoments);
    this.#attackSlot = ui.attack = new AttackSlot({
      store: items.store,
      bar: () => buildActionBar(items, game, BAR_SIZE),
      touch: () => ui.touch,
    });
    this.#crypt.extras.push(cryptThings);
    this.#crypt.extras.push(cryptChestNearby);
    this.#crypt.extras.push(cryptChests);
    this.#crypt.extras.push(createCryptOrb);
    this.#reset = new ResetWindow({
      items,
      send,
      say: (text: string) => this.#systemLine(text),
      toast: (text: string) => game.ui.toast(text),
    } as never);
    this.#taming = new Taming({
      game,
      items,
      craft,
      send: (frame: RawFrame) => this.send(frame),
      world: () => this.#world,
      tell: (text: string) => this.#tips.tell(text),
      taming: () => taming.active,
      before: () => this.walked(),
    } as never);
    this.#windows.add(
      ...Object.entries(ui.windows as Record<string, HTMLElement>).map(([name, el]) => ({
        name,
        feature: "items",
        el,
        close: () => ui.close(name),
        back: () => ui.unchoose(),
      })),
    );
    items.on((event: Loose) => {
      switch (event.t) {
        case "message":
          if (event.kind === "toast") {
            game.ui.toast(event.text);
            sounds.refused();
          } else this.#systemLine(event.text);
          break;
        case "ground":
          this.#emit({ t: "things" });
          break;
        case "eats":
          this.#eats();
          break;
        case "approach": {
          const e = event as unknown as { position: Point; range: number; objectId: number; within: number };
          this.#walkTo(
            e.position,
            e.range,
            () => items.store.from(e.objectId, e.within, () => this.#interactWith(e.objectId)),
            e.objectId,
            e.within,
          );
          break;
        }
        case "change":
          this.#signals.changed();
          if (this.#dead) this.#revive.draw();
          this.#social?.itemsChanged();
          this.#news();
          break;
        case "trade": {
          const e = event as unknown as { trade?: { npc: { objectId: number }; kind: string } };
          if (e.trade) this.#openNpcWindow(e.trade.npc.objectId, e.trade.kind);
        }
      }
    });
    craft.on((event: { t: string; charId: number; objectId: number | null }) => {
      if (event.t === "better") game.sound?.(BETTER_SOUND);
      if (event.t === "nodes") this.#emit({ t: "things" });
      if (event.t !== "pose") return;
      if (event.objectId === null) this.#poses.delete(event.charId);
      else this.#poses.set(event.charId, event.objectId);
      const at = [...craft.store.nodes()].find((n: { objectId: number }) => n.objectId === event.objectId)?.position;
      this.#emit({ t: "pose", id: event.charId, on: event.objectId !== null, ...(at && { at }) });
      this.#emit({ t: "things" });
    });
    items.extend({
      actions: (slot: number) => {
        const id = items.store.bag[slot]?.id;
        return this.#disguise.on && (id === 5123004 || id === 5161002)
          ? [
              {
                label: this.#disguise.title,
                run: () => {
                  skillPage.choose();
                  ui.open("skills");
                },
              },
            ]
          : [];
      },
    });
    items.extend({
      actions: (slot: number) =>
        this.#social?.model.trade ? [{ label: hostText("offer"), run: () => void this.#social?.offerItem(slot) }] : [],
    });
    game.session.onRaw((bytes) => this.#raw(bytes));
    void import("../panels/items/ride/index.js").then(
      (ride) => ride.start(game as never),
      (error: unknown) => console.warn("no riding", error),
    );
    void import("../panels/items/tame/index.js").then(
      (tame) =>
        tame.start(game as never, {
          close: () => {
            for (let i = 0; i < 12 && this.cancel(); i++);
          },
        }),
      (error: unknown) => console.warn("no taming", error),
    );
    game.campfires?.onChange(() => this.#emit({ t: "things" }));
    onInvites((news) => {
      if (news) {
        this.#systemLine(news);
        game.ui.toast(news);
      }
    });
  }
  mount(root: HTMLElement): void {
    this.#root = root;
    root.classList.add("has-host");
    (root.querySelector(":scope > .lx-ui") ?? root.lastElementChild)?.before(this.#speech.el);
    this.items.ui.mount(root);
    this.items.ui.el.hidden = true;
    const { buttons = [], settings = {} } = this.game.menu ?? {};
    const menu = root.querySelector<HTMLElement>(".lx-menu");
    const pictures = pictureMenu({
      save: (bare) => {
        this.#cancelAll();
        this.#picture.take(bare);
      },
      empty: () => {
        this.#cancelAll();
        this.#toggleBare();
      },
    });
    const settingsWindow = new SettingsWindow({
      ...settings,
      controls: controlsPage(settings.controls),
      interface: [...(settings.interface ?? []), this.#signals.choice.el, this.#tips.line.el, pictures],
      social: [this.#worldChat.el, this.#translator.page, this.#refusals.page],
    });
    menu?.querySelector(".lx-menu-windows")?.replaceChildren(this.#windowButtons.el);
    menu?.querySelector(".lx-menu-more")?.replaceChildren(settingsWindow.button, ...buttons);
    if (menu) settingsWindow.mount(menu);
    const win = root.ownerDocument.defaultView!;
    this.#windows.mount(win as never);
    this.#killStreak.mount(root);
    this.#duelClock.mount(root);
    this.#forge.mount(root);
    this.sounds.mount(root);
    this.#tips.mount(root);
    this.#signals.mount(root);
    this.#post.mount(root);
    this.#loadingHints.mount(root);
    this.#firsts.mount(root);
    this.#rest.mount(root);
    this.#pace.mount(this.#emotes.el);
    this.#pace.chosen = () => {
      const { width, height } = viewportSize();
      if (width < 1200 || height < 640) this.#emotes.close();
    };
    labelQuickBarKeys(root);
    void loadKeyboardLayout();
    root.querySelector(".lx-target")?.after(this.#disguise.remember);
    this.#markButton.mount(root);
    this.#aimButton.mount(root);
    this.#effects.mount(root, this.#autoWindow.button);
    this.#quickBars.mount(root, () => !this.#shown || this.#modal);
    this.#linkCard.mount(root);
    this.#loot.mount(root);
    this.#gauge.mount(root);
    this.#picture.mount(root);
    this.#crypt.mount(root);
    this.#bare.mount(root);
    root.querySelector(".lx-menu-toggle")?.after(foldButtons(root));
    addHelpButtons(this.items.ui.windows, this.#openHelp);
    win.addEventListener("keyup", (e) => {
      if (e.code === "PrintScreen" && this.#shown) this.#picture.take(false);
    });
    this.#revive.mount(root);
    win.addEventListener("keydown", (e) => this.#keydown(e));
  }
  begin(): void {
    this.end();
    rideState.trip?.("new");
    installQuestHints(this.game.session.playersFight !== true);
    resetInvites();
    setStaff([]);
    this.#speech.begin();
    this.#firsts.clear();
    this.#rest.begin();
    this.#pace.begin();
    this.#disguise.begin();
    this.#effects.begin();
    quickBarLayout.begin();
    this.#gauge.begin();
    this.#loot.begin();
    this.#crypt.begin();
    duelRecord.begin();
    enemies.begin({
      send: (frame: RawFrame) => this.send(frame),
      say: (text: string) => this.#systemLine(text),
      toast: (text: string) => this.game.ui.toast(text),
    } as never);
    this.#holdLimit.begin();
    const social = (this.#social = createSocial({
      send: (frame: RawFrame) => this.send(frame),
      keys: false,
      ignore: QUEST_DONE,
      openText: () => this.game.session.openText === true,
      chatChars: () => this.game.session.chatChars,
      on: (event: Loose) => {
        if (event.t === "toast") this.game.ui.toast(event.text);
        if (event.t === "emote") this.#emote(event.id);
        if (event.t === "world") this.#worldChanged();
        if (event.t === "rest") this.#toggleRest();
        if (event.t === "said") this.#speech.said(event.objectId, event.text);
        if (event.t === "wording") this.#wording(event.line);
        if (event.t === "selectTarget") this.game.intent({ t: "select", id: event.objectId });
        if (event.t === "follow") {
          this.walked();
          this.#lootFrom = null;
          this.#follow.start(event.objectId);
        }
      },
      refuses: this.#refusals.refuses,
      items: {
        bag: () =>
          this.items.store.bag.flatMap((item: { id: number; count: number; intensify: number } | null, slot: number) =>
            item
              ? [{ slot, itemId: item.id, count: item.count, intensify: item.intensify, item: { ...item, kind: false } }]
              : [],
          ),
        describe: (id: number) => {
          const info = this.items.store.tables.item(id);
          return info && { name: info.name, icon: this.#itemIcon(id) };
        },
        linked: (id: number) => ({ name: this.items.store.nameOf(id), grade: this.items.store.info(id)?.grade ?? 0 }),
        show: (item: unknown, anchor: HTMLElement, focus: boolean, actions: unknown) =>
          this.#linkCard.toggle(item as never, anchor, focus, actions as never),
        hover: (item: unknown, anchor: unknown) => this.#linkCard.hover(item as never, anchor as never),
        redrawn: (root: unknown) => this.#linkCard.redrawn(root as never),
      },
      mapName: (id: number) => world.model?.mapName(id),
      duel: { limit: () => this.#duelClock.limit, clock: this.#duelClock.el, soon: () => this.#duelClock.prepare() },
      translation: { agreed: () => this.#translator.choice.agreed, ask: (id: number) => this.#translator.ask(id) },
    } as never));
    this.items.ui.chat = social;
    addHelpButtons(social.windows, this.#openHelp);
    this.#windows.add(
      {
        name: "community",
        feature: "social",
        el: social.windows.community,
        close: () => social.toggle(activeCommunityTab(social)),
      },
      { name: "trade", feature: "social", el: social.windows.trade, close: () => social.model.cancelTrade(), keep: true },
    );
    const tracker = new PartyTracker();
    const world = (this.#world = createWorld({
      send: (id: number, body: Uint8Array) => this.send({ id, body }),
      keys: false,
      entities: () => this.game.sim()?.entities() ?? [],
      hasMap: (id: number) => this.game.assets.hasMap(id),
      monsterLevel: (id: number) => this.game.data.monster(id)?.level,
      monsterName: (id: number) => this.game.data.monster(id)?.name,
      itemIcon: (id: number) => this.#itemIcon(id),
      project: (id: number) => this.game.project(id),
      marks: () => [...this.#market.marks(), ...this.#post.marks(), ...(this.#gates?.marks() ?? []), ...this.#crypt.marks()],
      marketArea: () => this.#market.area(),
      marketKeeper: () => this.#market.keeper(),
      party: () => this.#partyList(social, tracker),
      resets: () => this.#reset.choices(),
      gates: () => this.#gates?.model,
      stays: () => this.#duelClock.refuses("noTravel"),
      cameraYaw: () => this.game.cameraYaw?.() ?? Math.PI / 2,
      hour: () => this.game.hour?.() ?? null,
      walkable: (x: number, y: number) => this.game.walkable?.(x, y) ?? true,
      running: () => this.#run.questId,
      run: (questId: number) => (questId ? this.#startRun(questId) : this.stopRun()),
    } as never));
    const gates = (this.#gates = new Gates({
      game: this.game,
      world,
      send: (frame: RawFrame) => this.send(frame),
      say: (text: string) => this.#systemLine(text),
      itemName: (id: number) => this.items.store.tables.item(id)?.name,
      walkTo: (at: Point, range: number, then: () => void) => this.#walkTo(at, range, then),
      makeWay: () => this.#makeWay(),
      refused: () => this.#run.refused(),
    } as never));
    world.on((event: Loose) => {
      switch (event.t) {
        case "walkTo":
          this.#walkTo(event as unknown as Point, 100, () => undefined);
          break;
        case "text":
          this.#systemLine(event.text);
          if (event.toast) this.game.ui.toast(event.text);
          break;
        case "service":
          if (event.service === "mount") this.#taming.askBack();
          else if (event.service === "post") this.#post.open();
          else this.#service(event.service, event.npcId);
          break;
        case "reset":
          this.#openNpcWindow(event.npcId, RESET_WINDOW);
          this.#reset.open(event.kind);
          break;
        case "promoted":
          this.#emit({ t: "promoted", id: world.model.self.charId });
          break;
        case "travelRefused":
          this.#run.refused();
          break;
        case "leave":
          this.game.leave();
      }
    });
    world.ready.then(() => {
      if (world !== this.#world || !this.#root) return;
      world.mount(this.#root);
      world.el.hidden = !this.#shown;
      this.#windows.add(
        ...Object.entries(world.windows as Record<string, HTMLElement>).map(([name, el]) => ({
          name,
          feature: "world",
          el,
          close: () => void world.cancel(),
          back: () => world.cancel(),
        })),
      );
      addHelpButtons(world.windows, this.#openHelp);
      world.el.append(this.#help.el);
      this.#windows.add({ name: "help", feature: "help", el: this.#help.el, close: () => this.#help.close(), over: true });
      if (this.game.scene)
        world.el.append(
          (this.#guideSign = new GuideSign(this.game.scene, (id: number) => this.game.data.mapName(id))).el,
        );
      world.el.append(gates.view.sign, gates.view.bar, gates.view.window);
      world.el.append(this.#emotes.button, this.#emotes.el);
      world.el.append(this.#autoWindow.el, this.#runBar.el);
      this.#windows.add({ name: "auto", feature: "auto", el: this.#autoWindow.el, close: () => this.#autoWindow.close() });
      world.el.append(this.#crypt.window);
      this.#windows.add({ name: "crypt", feature: "dungeon", el: this.#crypt.window, close: () => this.#crypt.close() });
      this.#windows.add({ name: "emotes", feature: "emotes", el: this.#emotes.el, close: () => this.#emotes.close() });
      this.#windows.add({ name: "gates", feature: "gates", el: gates.view.window, close: () => gates.view.close() });
    });
    if (this.#root) social.mount(this.#root);
  }
  #worldChanged(): void {
    this.#worldChat.el.hidden = !this.#social?.model.world;
    this.#worldChat.draw();
  }
  #wording(line: {
    tr?: { text: string | null; lines: unknown[]; original?: boolean; from: string };
    speaker?: number;
    text: string;
    kind?: string;
    links?: unknown;
  }): void {
    const { tr, speaker, text } = line;
    const model = this.#social?.model;
    if (!model || !tr || tr.text === null) return;
    if (speaker === undefined) {
      if (line.kind === "notice" && tr.lines[0] === line && !tr.original && this.#root)
        translateNotice(
          this.#root,
          (tr.lines as { text: string }[]).map((l) => l.text),
          tr.text,
          tr.from,
        );
    } else
      this.#speech.reword(
        speaker,
        plainLinkedText(text, line.links as never),
        plainLinkedText(shownText(line as never) ?? text, shownLinks(line as never)),
        tr.from,
        () => model.turn(line),
      );
  }
  end(): void {
    this.show(false);
    this.#run.stop();
    this.sounds.end();
    [this.#walk, this.#npcWindow] = [null, null];
    this.#help.close();
    this.#dead = false;
    this.#duelClock.leave();
    this.#emotes.close();
    this.#autoWindow.close();
    for (const feature of ["help", "world", "social", "gates", "emotes", "auto", "dungeon"]) this.#windows.drop(feature);
    this.#disguise.begin();
    this.#crypt.end();
    this.#taming.begin();
    this.#markButton.end();
    this.#translator.end();
    this.#worldChat.el.hidden = true;
    this.#gates?.dispose();
    this.#gates = null;
    this.#world?.unmount();
    this.#social?.unmount();
    [this.#world, this.#social, this.items.ui.chat] = [null, null, null];
    this.items.store.reset();
    this.#attackSlot.reset();
    this.craft.store.reset();
    this.#castBar.reset();
    this.#market.reset();
    this.#post.reset();
    this.#speech.end();
    this.#reset.end();
    this.items.ui.closeAll();
    if (this.#figure && this.#figure !== "loading") {
      this.#figure.dispose();
      this.#figure = null;
    }
    this.#news();
    this.#emit({ t: "things" });
  }
  show(on: boolean): void {
    this.#shown = on;
    this.sounds.show(on);
    if (on) {
      this.#reset.entered();
      this.#taming.entered();
    }
    if (on) this.items.store.entered();
    if (!on) this.#follow.stop();
    this.#signals.clear();
    this.#signals.changed();
    if (!on) {
      this.#firsts.pause();
      this.#forge.end();
    }
    if (!on) {
      this.#bare.end();
      this.#picture.forget();
    }
    this.#loot.show(on);
    if (!on) {
      this.#linkCard.close();
      this.#walk = null;
      this.#stopPicking();
      this.#poses.clear();
      this.#killStreak.clear();
      this.#duelClock.hide();
      this.#tips.leave();
    }
    this.items.ui.setEnabled(on && !this.#dead);
    this.items.ui.el.hidden = !on;
    this.#market.show(on);
    this.#post.show(on);
    this.#speech.show(on);
    if (!on) this.#gauge.hide();
    this.#social?.show(on);
    this.#gates?.show(on);
    this.#crypt.show(on);
    if (this.#world?.model) this.#world.el.hidden = !on;
    if (on) rideState.trip?.("arrives");
    // Taken to another place, maybe of the same map: the way it was walking is no longer the one.
    if (on && this.#run.questId) this.#run.start(this.#run.questId);
  }
  #raw(bytes: Uint8Array): void {
    if (!this.#social || !this.#world) return;
    const frame = splitFrame(bytes) as RawFrame;
    if (frame.id === 310090) {
      if (rideState.receive) (rideState.receive as (f: RawFrame) => void)(frame);
      else rideState.mail.push({ id: frame.id, body: frame.body.slice() });
      return;
    }
    if (frame.id === 310100) {
      if (tameInbox.receive) tameInbox.receive(frame as never);
      else tameInbox.waiting.push({ id: frame.id, body: frame.body.slice() } as never);
      return;
    }
    if (frame.id === WorldOpcode.warp) rideState.trip?.("leaves");
    this.items.store.overhear(frame);
    if (frame.id === 31e4) {
      this.#gates?.receive(frame);
      return;
    }
    if (frame.id === 48440) {
      if (!this.#crypt.receive(frame)) this.#world.receive({ id: frame.id, body: frame.body.slice() });
      return;
    }
    if (frame.id === 310002) {
      this.#rest.receive(frame);
      return;
    }
    if (frame.id === 48230) {
      this.#reset.receive(frame);
      return;
    }
    if (frame.id === 310004) {
      this.#killStreak.receive(frame);
      return;
    }
    if (frame.id === 310003 || frame.id === 304400 || frame.id === 304401) {
      this.#disguise.receive(frame);
      return;
    }
    if (frame.id === 48160) {
      this.#firsts.receive(frame);
      return;
    }
    if (frame.id === 310095) {
      this.#taming.receive(frame);
      return;
    }
    if (frame.id === 34051) {
      this.#gauge.receive(frame as never);
      return;
    }
    if (frame.id === 48450) {
      this.#loot.receive(frame);
      return;
    }
    if (frame.id === 48220) {
      this.#holdLimit.receive(frame);
      return;
    }
    this.#revive.receive(frame);
    if (frame.id === 48130) {
      this.#translator.receive(frame);
      return;
    }
    this.items.receive(frame);
    this.#social.receive(frame);
    const duel = duelRecord.receive(frame as never, () => this.#social?.model.me?.objectId ?? null);
    if (duel) this.#systemLine(duel);
    if (enemies.receive(frame as never)) this.#social.itemsChanged();
    this.#duelClock.receive(frame as never);
    this.#combatLog.receive(frame);
    if (!this.#dead) this.#killStreak.receive(frame);
    this.#world.receive(this.#world.model ? frame : { id: frame.id, body: frame.body.slice() });
  }
  #guideFrame(): void {
    const sim = this.game.sim();
    const self = sim?.self;
    this.#guideSign?.frame(this.#world?.model?.mapId ?? 0, self ? sim!.entity(self.id)?.pos : undefined);
  }
  frame(now: number): void {
    if (!this.#shown) return;
    this.#world?.update();
    this.#gates?.frame(now);
    this.#guideFrame();
    if (this.game.sim()?.self?.held) this.#walk = this.#picking = null;
    const sim = this.game.sim();
    const self = sim?.self;
    const me = self ? sim!.entity(self.id) : undefined;
    const pos = me?.pos;
    if (me && me.dead !== this.#dead) {
      this.#dead = me.dead;
      this.#revive.reset();
      if (me.dead) {
        this.walked();
        this.#killStreak.clear();
        this.#forge.end();
      }
      this.items.ui.setEnabled(!me.dead);
    }
    this.#duelClock.frame(now);
    this.#loot.frame(now, me?.hp);
    this.#crypt.frame(now, pos);
    this.#speech.frame(now, me);
    this.#pace.frame(me);
    this.#disguise.frame(now);
    this.#effects.frame(now);
    this.#markButton.frame(now);
    this.#aimButton.frame(now);
    this.#signals.frame(self?.effects as never, me);
    if (this.#dead) this.#revive.frame(now);
    this.#rest.frame(
      now,
      me,
      !this.#modal && !this.#windows.any && this.#tips.free,
      me !== undefined && this.game.campfires?.warms(me.pos) === true,
    );
    if (this.#social?.model.trade) this.#follow.end();
    this.#follow.frame(now, me);
    const walk = this.#walk;
    if (walk?.id !== undefined && !this.#stillThere(walk.id)) {
      this.#walk = null;
      if (this.#picking?.id === walk.id) this.#picking.lost = true;
      this.game.intent({ t: "stop" });
    } else if (walk && pos) {
      if (distance(pos, walk.at) <= walk.range) {
        this.#walk = null;
        if (walk.straight) this.game.intent({ t: "stop" });
        walk.then();
      } else if (self?.stands || !walk.stoodAt || distance(pos, walk.stoodAt) > 1)
        [walk.stoodAt, walk.stoodSince] = [{ x: pos.x, y: pos.y }, now];
      else if (!walk.straight && now - walk.stoodSince > STRAIGHT_AFTER_MS) {
        walk.straight = true;
        walk.stoodSince = now;
        this.game.intent({ t: "moveTo", x: walk.at.x, y: walk.at.y });
      } else if (now > walk.until || now - walk.stoodSince > STUCK_MS) {
        this.#walk = null;
        if (distance(pos, walk.at) <= walk.within) walk.then();
        else if (!walk.run) this.game.ui.toast(hostText("noWay"));
      }
    }
    this.#run.frame(now);
    this.#runBar.show(this.#runTo(), this.#world?.hint() ?? "");
    this.#pickFrame(now);
    this.#holdFrame(now);
    this.#killStreak.frame(now);
    this.#tips.frame(
      now,
      !this.#modal && !this.#windows.any && this.#world?.talkingTo == null && !this.#social?.model.trade,
      this.#rest.hint,
    );
    this.#taming.frame(now);
    this.#firsts.frame(
      now,
      () =>
        !this.#modal &&
        (!this.items.ui.touch || (!this.#windows.any && this.#root?.querySelector(".sx-top > :not([hidden])") == null)),
    );
    this.#bare.watch({ hp: me?.hp ?? 0, dead: this.#dead, asked: this.#asked, modal: this.#modal, windows: this.#windows.count });
    const { trade } = this.items.store;
    if (trade && pos && distance(pos, trade.npc.position) > TRADE_FAR) this.items.ui.close(trade.kind);
    if (this.#figure && this.#figure !== "loading" && this.items.ui.isOpen("bag")) {
      if (me?.look) this.#figure.wear(me.look);
      this.#figure.frame(now);
    }
    this.#picture.frame(this.#bare.on);
  }
  #partyList({ model }: Social, tracker: PartyTracker): unknown[] {
    const sim = this.game.sim();
    const { text } = model;
    return tracker
      .list(model.party, (id: number) => sim?.entity(id), this.#world?.model?.mapId ?? 0, performance.now())
      .map(({ state, ...rest }: { state: string }) => ({
        ...rest,
        dead: state === "dead",
        note: state === "dead" ? text.dead : state === "offline" ? text.offline : "",
      }));
  }
  message(kind: string, from: string, text: string): void {
    if (kind === "system") this.#social?.addLine("system", text, from || undefined);
    if (kind !== "notice" || QUEST_DONE.test(text) || (this.#refusals.refuses("guild") && GUILD_INVITE_PATTERN.test(text)))
      return;
    const prompt = this.#social?.model.prompt;
    if (!(prompt?.kind === "guild" && text.includes(prompt.guild))) this.game.ui.chatLine("notice", from, text);
  }
  #systemLine(text: string): void {
    this.#social?.addLine("system", text);
  }
  happened(event: SimEvent): void {
    if (event.t === "damage" && event.casterId === this.game.sim()?.self?.id) {
      this.#run.struck(performance.now());
      // A hunt crosses the whole area of its quest: there the place to loot moves on with the fights.
      if (this.#run.hunting) this.#lootFrom = null;
    }
    this.#effects.happened(event);
    if (event.t === "levelUp") queueMicrotask(() => this.#reset.level(event.level as number));
  }
  tap(id: number): boolean {
    if (!this.#shown || this.#dead || this.#castBar.running) return false;
    if (id < 0) return this.#post.tap(id) || this.#market.tap(-id);
    if (id === 4294000009) {
      this.#world?.stopTalking();
      this.#crypt.tap();
      return true;
    }
    if (isPickId(id)) {
      this.#world?.stopTalking();
      tapPickers(id);
      return true;
    }
    const kind = id % 10;
    if (kind !== KIND_NPC && kind !== KIND_GROUND && kind !== KIND_NODE) return false;
    if (!this.#autoPicks) this.#run.stop();
    this.#follow.stop();
    this.#walk = null;
    if (this.#rest.sitting) this.game.intent({ t: "rest", on: false });
    if (kind === KIND_NPC) return this.#world?.talkTo(id) === true || this.items.interact(id);
    this.#world?.stopTalking();
    return this.#interactWith(id);
  }
  #interactWith(id: number): boolean {
    if (id % 10 === KIND_GROUND) this.#tips.did("loot");
    if (id % 10 === KIND_NODE || (id % 10 === KIND_GROUND && !this.#pickWalks)) this.game.intent({ t: "stop" });
    if (id % 10 === KIND_GROUND && !this.#pickWalks) this.#faceLoot(id);
    return this.items.interact(id);
  }
  #stillThere(id: number): boolean {
    return id % 10 === KIND_GROUND ? this.items.store.groundHas(id) : id % 10 !== KIND_NODE || this.craft.store.nodeHas(id);
  }
  #faceLoot(id: number): void {
    const sim = this.game.sim();
    const me = sim?.self ? sim.entity(sim.self.id) : undefined;
    const at = this.items.store.ground().find((g: { objectId: number }) => g.objectId === id)?.position as Point | undefined;
    if (!me || !at || distance(me.pos, at) < 5 || distance(me.pos, at) > 175) return;
    const view = Math.atan2(at.y - me.pos.y, at.x - me.pos.x);
    const by = Math.atan2(Math.sin(view - me.facing), Math.cos(view - me.facing));
    if (Math.abs(by) > 0.05) this.game.intent({ t: "turn", by, view });
  }
  /** The player walks to, talks with, trades with or follows somebody, or gathers: auto attack waits. */
  get busy(): boolean {
    return (
      this.#walk !== null ||
      this.#follow.target !== null ||
      this.#world?.talkingTo != null ||
      this.items.store.trade !== null ||
      !!this.#social?.model.trade ||
      this.craft.store.gathering
    );
  }
  autoAttack(on: boolean, quiet: boolean): void {
    this.#autoAttacks = on;
    if (on !== this.#run.hunting) this.stopRun();
    if (!on && this.#lootFrom && this.#picking && this.#walk) {
      this.#walk = null;
      this.#stopPicking();
      this.game.intent({ t: "stop" });
    }
    const me = this.me();
    this.#lootFrom = on && me ? { x: me.x, y: me.y } : null;
    this.#toldFull = false;
    this.#skipped.clear();
    if (!quiet) this.game.ui.toast(on ? this.#autoAttackText() : hostText("autoAttackOff"));
  }
  #autoAttackText(): string {
    const key = this.items.ui.touch ? "" : keyLabel("autoAttack");
    return key ? hostText("autoAttackOnKey", { key }) : hostText("autoAttackOn");
  }
  /** The settings of the character in play. */
  get auto(): AutoConfig {
    const { charId } = this.items.store;
    return autoConfig(charId, (slots) => {
      if (this.game.sim()?.self?.id !== charId) return null;
      const bar = this.#bar();
      return slots.flatMap((at) => {
        const entry = bar[at];
        const skill = entry && this.#isSkill(entry, at) ? this.game.data.skill(entry.code) : undefined;
        return skill && skillUse(skill.target) === "actives" ? [skill.baseId] : [];
      });
    });
  }
  #autoSkills(use: SkillUse): AutoSkill[] {
    const { data } = this.game;
    const { actives, buffs } = this.auto;
    const chosen = use === "actives" ? actives : Object.keys(buffs).map(Number);
    const learned = (this.game.sim()?.self?.skillBook ?? []).flatMap((code) => {
      const skill = data.skill(code);
      return skill && !skill.passive && skillUse(skill.target) === use ? [skill.baseId] : [];
    });
    const kept = chosen.filter((id) => learned.includes(id) || isGaugeSkill(id * 10));
    // Buffs have no order, so they stay where they are when they are checked.
    const ids = use === "actives" ? [...kept, ...learned] : [...learned, ...kept];
    return [...new Set(ids)].map((baseId) => ({ baseId, name: data.skill(baseId * 10)?.name ?? "" }));
  }
  #toggleAuto(use: SkillUse, baseId: number): void {
    const { store } = this.items;
    const code = this.game.sim()?.self?.skillBook?.find((c) => Math.floor(c / 10) === baseId);
    const effects: { durationMs: number }[] = store.tables.skillLevel(code ?? baseId * 10)?.effects ?? [];
    toggleSkill(this.auto, use, baseId, Math.max(0, ...effects.map((e) => e.durationMs)) / 1e3);
    saveAutoConfig(store.charId);
    this.#autoWindow.draw();
  }
  /** What auto-run fights for and gathers now. */
  get prey(): ReturnType<typeof questPrey> {
    const model = this.#world?.model;
    const quest = this.#run.hunting && model?.data.quests.get(this.#run.questId);
    // Everything done and the way back not planned yet: nothing more to fight.
    return quest ? (questPrey(model, quest) ?? { monsters: [], items: [] }) : null;
  }
  /** Auto loot looks around the place where the last fight ended; null once the player walks somewhere. */
  #lootFrom: Point | null = null;
  /** Auto attack fetches something: no sign that the player ends auto-run. */
  #autoPicks = false;
  #toldFull = false;
  /** Goes for the next loot the player wants; true while auto attack has to wait for it. */
  autoLoot(): boolean {
    const { loot } = this.auto;
    const needed = this.prey?.items ?? [];
    const me = this.me();
    if (!(loot.on || needed.length) || !me || !this.#shown || this.#dead || this.#modal || this.busy || this.#castBar.running) return false;
    if (this.#picking) return true;
    const { store } = this.items;
    this.#lootFrom = { x: me.x, y: me.y };
    const ground = (store.ground() as GroundItem[])
      .filter((g) => !g.laid && !this.#skipped.has(g.objectId))
      .map((g) => {
        const info = store.tables.item(g.itemId);
        return { ...g, quest: info !== undefined && isQuestItem(info), needed: needed.includes(g.itemId) };
      });
    const wanted = wantedLoot(ground, loot, this.#lootFrom, me);
    const next = wanted.find((g) => store.fits(g.objectId));
    if (store.bag.includes(null)) this.#toldFull = false;
    if (next) {
      this.#autoPicks = true;
      this.#pick(next.objectId);
      this.#autoPicks = false;
      return true;
    }
    if (wanted.some((g) => g.needed)) {
      this.#run.full();
      return true;
    }
    if (wanted.length && !this.#toldFull) {
      this.#toldFull = true;
      this.game.ui.toast(hostText("bagFull"));
    }
    return false;
  }
  #drunk = new Map<number[], { at: number; id: number; count: number; ms: number }>();
  autoPotion(now: number): void {
    const { hp, mp } = this.auto.potions;
    const sim = this.game.sim();
    const me = sim?.self ? sim.entity(sim.self.id) : undefined;
    if (!me || !this.#shown || this.#dead || this.#rest.sitting || this.items.store.trade || this.#social?.model.trade) return;
    if (me.hp * 100 < me.maxHp * hp) this.#drink(HP_POTIONS, now);
    if (me.mp * 100 < me.maxMp * mp) this.#drink(MP_POTIONS, now);
  }
  /** The first potion in the bag that is ready and that the character may drink; one that works over time is given that time. */
  #drink(effects: number[], now: number): void {
    const { store } = this.items;
    const last = this.#drunk.get(effects);
    if (last && now < last.at + (store.countOf(last.id) === last.count ? POTION_AGAIN_MS : last.ms)) return;
    const slot = (store.bag as (Item | null)[]).findIndex((item) => {
      const info = store.info(item);
      return info && effects.some((id) => hasUseEffect(info, id)) && !isFood(info.id) && store.cooldownFraction(info.id) === 0 && !unmetNeeds(info, store.stats).length;
    });
    if (slot < 0) return;
    const info = store.info(store.bag[slot]) as ItemInfo;
    const ms = Math.max(POTION_EVERY_MS, ...info.effects.filter((e) => effects.includes(e.id)).map((e) => e.durationMs));
    this.#drunk.set(effects, { at: now, id: info.id, count: store.countOf(info.id), ms });
    store.use(slot);
  }
  stopWork(auto = false): void {
    if (!auto) this.stopRun();
    this.#follow.stop();
    this.#speech.fought();
    this.#rest.fought();
    this.craft.store.stopGathering();
  }
  stopRun(): void {
    if (!this.#run.questId) return;
    this.#run.stop();
    this.#walk = null;
    this.game.intent({ t: "stop" });
  }
  #startRun(questId: number): void {
    if (!this.#shown || this.#dead) return;
    this.walked();
    this.#emit({ t: "autoRun" });
    if (this.#rest.sitting) this.game.intent({ t: "rest", on: false });
    this.#run.start(questId);
  }
  /** Where auto-run goes, in words; nothing while it is off. */
  #runTo(guide = this.#run.questId ? (this.#world?.guide as RunGuide | null) : null): string {
    const model = this.#world?.model;
    if (!guide || !model) return "";
    const { place, quest, aims } = guide;
    const map: string = model.mapName(place.map);
    if (place.kind === "npc") return tWorld("npcOnMap", { npc: model.data.npc(quest.end)?.name ?? "", map });
    return (place.map === model.mapId && aims[0] && model.areaName(aims[0].x, aims[0].y)) || map;
  }
  #runEnded(why: RunEnd, guide: RunGuide, leg: Leg | null): void {
    const world = this.#world;
    if (why === "talk" && world?.talkToNpc(guide.quest.end)) return;
    const text = this.#runEndText(why, guide, leg?.way ?? null);
    this.#systemLine(text);
    this.game.ui.toast(text);
  }
  #runEndText(why: RunEnd, guide: RunGuide, way: RunWay | null): string {
    const to = this.#runTo(guide);
    const map = this.#world?.model?.mapName(way?.to ?? guide.place.map) ?? "";
    switch (why) {
      case "there":
        return guideText("rightPlace");
      case "noPrey":
        return tWorld("runNoPrey");
      case "bagFull":
        return hostText("bagFull");
      case "talk":
      case "nobody":
        return tWorld("nobodyThere");
      case "blocked": {
        const { x = 0, y = 0 } = this.me() ?? {};
        return tWorld("runBlocked", { to, x: Math.floor(x / TILE), y: Math.floor(y / TILE) });
      }
      case "noGold": {
        const line = guideText(way?.kind === "ship" ? "shipTo" : "gateTo", { map });
        return `${guideText("withPrice", { line, gold: way?.price ?? 0 })}: ${tWorld("notEnoughGold")}`;
      }
      case "gateShut":
        return tWorld("runGateShut", { map });
      case "declined":
        return tWorld("runDeclined");
      case "noWay":
        return (!way && this.#gates?.whyClosed(guide.place.map)) || tWorld("runNoWay", { to });
    }
  }
  walked(): void {
    this.#run.stop();
    this.#follow.stop();
    this.#walk = null;
    this.#stopPicking();
    this.#world?.stopTalking();
    this.craft.store.stopGathering();
  }
  #nearest(
    talk: boolean,
    reach = USE_REACH,
  ): { near: "loot" | "crypt" | "talk" | "gate" | "post"; id: number } | null {
    const sim = this.game.sim();
    const self = sim?.self;
    const me = self ? sim!.entity(self.id) : undefined;
    if (
      !me ||
      !this.#shown ||
      this.#dead ||
      this.#modal ||
      this.#social?.model.trade ||
      this.craft.store.gathering ||
      this.#castBar.running
    )
      return null;
    const { pos, facing } = me;
    const { store } = this.items;
    const closest = <T extends { position: Point }>(list: T[], max: number): T | null => {
      let best: T | null = null;
      for (const thing of list) {
        const d = distance(thing.position, pos);
        if (d <= max) [best, max] = [thing, d];
      }
      return best;
    };
    const golden = talk && reach === USE_REACH ? this.#crypt.gold : null;
    const loot = store
      .ground()
      .filter(
        (g: { mine: boolean; objectId: number; position: Point }) =>
          g.mine && !this.#skipped.has(g.objectId) && (!golden || golden(g.position)),
      );
    const lootReach = talk ? reach : PICK_NEAR;
    const pick =
      closest(loot.filter((g: { objectId: number }) => store.fits(g.objectId)), lootReach) ?? closest(loot, lootReach);
    if (pick) return { near: "loot", id: (pick as unknown as { objectId: number }).objectId };
    if (!talk) return null;
    const ahead = [...sim!.entities()].filter(
      (e) => e.kind === "npc" && (e.pos.x - pos.x) * Math.cos(facing) + (e.pos.y - pos.y) * Math.sin(facing) > 0,
    );
    const gate = this.#gates?.near ? this.#gates.distance : 1 / 0;
    const crypt = this.#crypt.distance;
    const npc = closest(
      ahead.map((e) => ({ objectId: e.id, position: e.pos })),
      Math.min(250, gate, crypt),
    );
    if (!npc && crypt < gate) return { near: "crypt", id: 0 };
    return !npc && gate < 1 / 0
      ? { near: "gate", id: 0 }
      : this.#post.ahead(me) < (npc ? distance(npc.position, pos) : 1 / 0)
        ? { near: "post", id: 0 }
        : npc && { near: "talk", id: npc.objectId };
  }
  get near(): "loot" | "crypt" | "talk" | "gate" | "post" | null {
    return this.#nearest(true)?.near ?? null;
  }
  interact(down: boolean, tap: boolean): void {
    this.#keepPicking = down && tap;
    if (!down && this.#holdPick) this.#holdPick.held = false;
    else this.#holdPick = down && !tap ? { until: performance.now() + HOLD_PICK_MS, held: true } : null;
    if (
      !down ||
      !this.#shown ||
      this.#dead ||
      this.#modal ||
      this.#social?.model.trade ||
      this.craft.store.gathering ||
      this.#castBar.running ||
      (this.#picking && this.#walk)
    )
      return;
    this.#skipped.clear();
    if (this.#picking) this.#skipped.add(this.#picking.id);
    const near = this.#nearest(tap);
    if (near && near.near === "loot") {
      if (this.#holdPick) this.#holdPick.until = 0;
      this.#pick(near.id, !tap);
    } else if (!this.#picking) {
      if (near && near.near === "gate") {
        this.#keepPicking = false;
        this.#gates?.use();
      } else if (near && near.near === "post") {
        this.#keepPicking = false;
        this.#post.toggle();
      } else if (near && near.near === "crypt") {
        this.#keepPicking = false;
        this.#crypt.use();
      } else if (near) {
        this.#keepPicking = false;
        this.tap(near.id);
      } else if (tap || this.#nearest(true, 175)?.near !== "loot") {
        const me = this.me();
        const gather =
          me && this.craft.store.nodes().some((n: { position: Point }) => distance(n.position, me) <= GATHER_NEAR);
        this.game.ui.toast(
          hostText(
            gather
              ? this.items.ui.touch
                ? "tapToGather"
                : "clickToGather"
              : tap
                ? "nothingNear"
                : "nothingInReach",
          ),
        );
      }
    }
  }
  #pick(id: number, walk = false): void {
    if (this.items.store.fits(id)) {
      this.#pickWalks = walk;
      if (walk) this.items.store.from(id, PICK_NEAR, () => this.tap(id));
      else this.tap(id);
      this.#pickWalks = false;
      this.#picking = { id, since: performance.now() };
    } else {
      this.#stopPicking();
      this.game.ui.toast(hostText("bagFull"));
    }
  }
  #pickFrame(now: number): void {
    const picking = this.#picking;
    if (!picking) return;
    if (this.#walk) {
      picking.since = now;
      return;
    }
    if (this.items.store.ground().some((g: { objectId: number }) => g.objectId === picking.id)) {
      if (now - picking.since < PICK_WAIT_MS) return;
      this.#skipped.add(picking.id);
    } else if (!picking.lost) pickupHint.done();
    this.#picking = null;
    const next = this.#keepPicking ? this.#nearest(true) : null;
    if (next && next.near === "loot") this.#pick(next.id);
  }
  #holdFrame(now: number): void {
    const hold = this.#holdPick;
    if (!hold || this.#picking) return;
    if (!hold.held && now > hold.until) {
      this.#holdPick = null;
      return;
    }
    const next = this.#nearest(false);
    if (next) {
      if (!hold.held) this.#holdPick = null;
      this.#pick(next.id, true);
    }
  }
  #pickWalks = false;
  #autoAttacks = false;
  #stopPicking(): void {
    this.#picking = this.#holdPick = null;
    this.#keepPicking = false;
  }
  targetChanged(id: number | null): void {
    this.#social?.selectPlayer(id);
    this.#social?.model.markTarget(id);
    this.#disguise.targetChanged(id);
    this.#taming.targetChanged(id);
  }
  #walkTo(at: Point, range: number, then: () => void, id?: number, within = range, run = false): void {
    if (!run && !this.#autoPicks) {
      this.#run.stop();
      this.#lootFrom = null;
    }
    this.#follow.stop();
    const me = this.me();
    const far = me ? distance(me, at) : 0;
    const beside = me && within > range ? this.game.beside?.(me, at, range, within) : undefined;
    if (beside) range = Math.max(range, distance(beside, at) + 1);
    else if (beside === null) range = within;
    this.#walk = {
      id,
      within,
      at: { x: at.x, y: at.y },
      range,
      run,
      until: performance.now() + WALK_GIVE_UP_MS,
      straight: false,
      stoodAt: null,
      stoodSince: performance.now(),
      then,
    };
    if (!me || far === 0) return;
    if (beside) {
      this.game.intent({ t: "moveTo", ...beside });
      return;
    }
    const k = (range * WALK_SHORT) / far;
    this.game.intent({ t: "moveTo", x: at.x + (me.x - at.x) * k, y: at.y + (me.y - at.y) * k });
  }
  get things(): HostThing[] {
    const sim = this.game.sim();
    const busy = new Set([...this.#poses].flatMap(([charId, objectId]) => (sim?.entity(charId) ? [objectId] : [])));
    return [
      ...this.items.store
        .ground()
        .map(
          (g: {
            objectId: number;
            money: boolean;
            name: string;
            dropModel: number;
            position: Point;
            mine: boolean;
            fresh: boolean;
          }) => ({
            id: g.objectId,
            kind: g.money ? "money" : "item",
            name: g.name,
            model: g.dropModel,
            ...g.position,
            mine: g.mine,
            fresh: g.fresh,
          }),
        ),
      ...[...(this.game.campfires?.list() ?? [])].map((fire) => ({
        id: fire.id,
        kind: "fire",
        name: fire.owner ? hostText("campfireOf", { name: fire.owner }) : hostText("campfire"),
        model: 0,
        x: fire.x,
        y: fire.y,
        z: 0,
        mine: true,
      })),
      ...this.#post.things,
      ...this.craft.store
        .nodes()
        .map((n: { objectId: number; name: string; model: number; position: Point; mine: boolean }) => ({
          id: n.objectId,
          kind: "node",
          name: n.name,
          model: n.model,
          ...n.position,
          mine: n.mine,
          busy: busy.has(n.objectId),
        })),
    ];
  }
  inParty(id: number): boolean {
    return this.#social?.model.party?.members.some((m: { objectId: number }) => m.objectId === id) === true;
  }
  mayLeave(): boolean {
    return !this.#duelClock.refuses("noQuit");
  }
  get duelOpponent(): number | null {
    return this.#duelClock.fighting ? (this.#social?.model.duel?.opponentId ?? null) : null;
  }
  #service(service: string, npcId: number): void {
    this.#openNpcWindow(npcId, SERVICE_WINDOWS[service]!);
    if (service === "shop" || service === "storage") this.items.store.openTrade(npcId);
    else if (service === "skills") this.items.ui.open("skills");
    else if (service === "market") this.#market.openSearch();
    else this.craft.open(service === "enhance" ? "enhance" : "recipes");
  }
  #openNpcWindow(npcId: number, window: string): void {
    if (this.#npcWindow?.npcId !== npcId || this.#npcWindow.window !== window) {
      this.#closeNpcWindow();
      this.#npcWindow = { npcId, window, seen: false };
    }
  }
  #closeNpcWindow(): void {
    if (this.#npcWindow) this.send(releaseTargetMessage(this.#npcWindow.npcId));
    this.#npcWindow = null;
  }
  quick(): (QuickSlotView | null)[] {
    const bar = this.#bar();
    this.#quickBars.things(bar as never);
    const { actives, buffs } = this.auto;
    const marked = (code: number): boolean => actives.includes(Math.floor(code / 10)) || Math.floor(code / 10) in buffs;
    const shown = bar.map((entry, at) => (entry && this.#isSkill(entry, at) && marked(entry.code) ? { ...entry, auto: true } : entry));
    return quickBarLayout.shown(shown) as (QuickSlotView | null)[];
  }
  #isSkill(entry: { attack?: boolean }, at: number): boolean {
    return !entry.attack && this.items.quickBar(BAR_SIZE)[at]?.type !== "item";
  }
  markSkill(slot: number): void {
    const entry = this.quick()[slot];
    const skill = entry && this.#isSkill(entry, quickBarLayout.first + slot) ? this.game.data.skill(entry.code as number) : undefined;
    const use = skill && skillUse(skill.target);
    if (skill && use) this.#toggleAuto(use, skill.baseId);
  }
  #bar(): ReturnType<typeof buildActionBar> {
    this.#attackSlot.settle();
    const bar = buildActionBar(this.items, this.game, BAR_SIZE, this.#attackSlot.wanted);
    this.#attackSlot.drawn(bar);
    return this.#gauge.onBar(bar as never) as unknown as ReturnType<typeof buildActionBar>;
  }
  useQuick(slot: number): number | "attack" | null {
    const entry = this.quick()[slot] as { attack?: boolean; code: number; name: string } | undefined;
    if (!entry) return null;
    this.#tips.did("fromBar");
    if (entry.attack) return "attack";
    const at = quickBarLayout.first + slot;
    if (this.items.quickBar(BAR_SIZE)[at]?.type === "item") {
      this.items.useQuick(at);
      return null;
    }
    if (this.#gauge.refuses(entry as never)) {
      this.game.ui.toast(entry.name);
      return null;
    }
    return entry.code;
  }
  #emote(id: number): void {
    if (!this.#shown || this.#dead) return;
    this.craft.store.stopGathering();
    this.stopRun();
    this.#follow.stop();
    this.game.intent({ t: "emote", id });
    this.#tips.did("emote");
  }
  #toggleRest(): void {
    if (this.#shown && !this.#dead) this.#rest.toggle();
  }
  #restNow(on: boolean): void {
    if (on) this.walked();
    this.game.intent({ t: "rest", on });
  }
  #eats(): void {
    if (this.#rest.sitting || this.#rest.mayFight()) return;
    this.walked();
    this.game.intent({ t: "stop" });
  }
  openChat(): void {
    this.#bare.end();
    if (this.#shown) this.#social?.openChat();
  }
  cancel(): boolean {
    if (this.game.ui.cancel()) return true;
    if (!this.#shown) return false;
    if (this.#bare.on) {
      this.#bare.end();
      return true;
    }
    if (this.#linkCard.close() || this.#crypt.cancel()) return true;
    const { ui } = this.items;
    const social = this.#social;
    const world = this.#world;
    if (social?.onTop) return social.cancel();
    if (ui.modal) return ui.cancel();
    if (world?.modal && world.cancel()) return true;
    // While auto-run waits at a fee, the key says no to that window first.
    const running = this.#run.questId !== 0 && !this.#run.asks;
    const walking = this.#walk !== null || running;
    if (running) this.stopRun();
    if (walking) {
      this.#walk = null;
      this.#stopPicking();
    }
    const following = this.#follow.target !== null;
    this.#follow.end();
    return (
      this.#windows.cancel() ||
      ui.cancel() ||
      social?.cancel() === true ||
      world?.cancel() === true ||
      ((walking || following) && this.game.sim()?.self?.targetId == null)
    );
  }
  #keydown(e: KeyboardEvent): void {
    const action = hostKeyAction(e);
    if (!action || !this.#shown || this.#modal || isTextField(e.target)) return;
    e.preventDefault();
    this.#action(action);
    this.sounds.key(action);
  }
  get #modal(): boolean {
    return (
      this.#social?.modal === true ||
      this.items.ui.modal ||
      this.#world?.modal === true ||
      this.#root?.querySelector(".lx-hud > .lx-shade:not([hidden])") != null
    );
  }
  get asks(): boolean {
    return this.#modal || taming.active || this.#crypt.asks;
  }
  #makeWay(): boolean {
    const social = this.#social;
    if (
      this.#dead ||
      social?.asks ||
      this.items.ui.modal ||
      this.#world?.modal ||
      this.#asked ||
      this.craft.store.gathering ||
      this.#castBar.running ||
      taming.active ||
      this.#loot.asks ||
      this.#crypt.asks ||
      this.#root?.querySelector(".kb-ask:not([hidden]), .lx-menu .is-waiting")
    )
      return false;
    social?.closeChat();
    this.#cancelAll();
    this.#windows.clear();
    return true;
  }
  #openHelp = (topic: string, from: HTMLElement): void => this.#help.open(topic, from);
  get #asked(): string {
    const model = this.#social?.model;
    const prompt = model?.prompt;
    const duel = model?.duel;
    return [prompt && `${prompt.kind} ${prompt.from} ${prompt.sinceMs}`, model?.trade && "trade", duel && `duel ${duel.opponentId}`]
      .filter(Boolean)
      .join();
  }
  #cancelAll(): void {
    while (this.game.ui.cancel());
  }
  #toggleBare(): void {
    if (!this.#shown || this.#dead) return;
    this.#root?.querySelector<HTMLElement>(".sx-chat.is-open .lx-chat-close")?.click();
    this.#bare.toggle();
  }
  #action(action: string): void {
    if (!this.#shown) return;
    if (action === "mark") {
      if (!this.#dead) this.#markButton.press();
      return;
    }
    if (action === "aim") {
      this.#aimButton.press();
      return;
    }
    if (action === "weapons") {
      if (!this.#dead) this.items.store.chooseWeapons(+(this.items.store.weaponSet === 0));
      return;
    }
    if (action === "self") {
      this.game.intent({ t: "select", id: null });
      return;
    }
    const member = /^member(\d)$/.exec(action)?.[1];
    if (member) this.#member(Number(member));
    else if (action === "picture") this.#picture.take(false);
    else if (action === "bare") this.#toggleBare();
    else {
      this.#bare.end();
      if (action === "log" || action === "map" || action === "clearMap") this.#world?.toggle(action);
      else if (action === "emotes") this.#emotes.toggle();
      else if (action === "help") this.#help.toggle();
      else if (action === "autoConfig") this.#autoWindow.toggle();
      else if (action === "rest") this.#toggleRest();
      else if (action === "pace") {
        if (!this.#dead) this.#pace.toggle();
      } else if (action === "stall") this.#market.toggleOwn();
      else if (action === "party" || action === "friends" || action === "guild") this.#social?.toggle(action);
      else this.items.ui.toggle(action);
    }
  }
  #member(n: number): void {
    const model = this.#social?.model;
    const member = model?.party?.members[n - 1];
    const sim = this.game.sim();
    if (!model?.party) {
      this.game.ui.toast(model?.text.noPartyYet ?? "");
      return;
    }
    if (!member) return;
    if (sim?.entity(member.objectId)) {
      if (sim.self?.targetId === member.objectId) this.game.intent({ t: "select", id: null });
      else this.#social?.take(member.objectId);
    } else this.game.ui.toast(tMark("notNear", { name: member.name }));
  }
  #windowsChanged(): void {
    this.sounds.windows((name: string) => this.#windows.isOpen(name));
    for (const name of TIP_WINDOWS) if (this.#windows.isOpen(name)) this.#tips.did(name);
    const npc = this.#npcWindow;
    if (npc) {
      if (this.#windows.isOpen(npc.window)) npc.seen = true;
      else if (npc.seen) this.#closeNpcWindow();
    }
    if (this.#windows.isOpen("bag")) void this.#loadFigure();
  }
  async #loadFigure(): Promise<void> {
    if (this.#figure) return;
    this.#figure = "loading";
    try {
      const { createFigure } = await import("../characters/figure-view.js");
      const figure = createFigure((matchMedia("(pointer: coarse)").matches ? "phone" : "desktop") as never);
      if (!this.#social) {
        figure.dispose();
        this.#figure = null;
        return;
      }
      this.#figure = figure;
      this.items.ui.windows.bag.querySelector(".it-figure")?.prepend(figure.canvas);
    } catch (error) {
      console.warn("no figure in the bag", error);
    }
  }
  #news(): void {
    const { news } = this.items.ui;
    this.#windowButtons.news(news);
    this.#root?.classList.toggle("has-news", news.character || news.skills);
  }
  #itemIcon(id: number): unknown {
    const { store } = this.items;
    const info = store.tables.item(id);
    return info ? store.tables.icon(store.iconOf(info)) : null;
  }
  on(listener: (event: HostEvent) => void): () => void {
    this.#listeners.add(listener);
    return () => void this.#listeners.delete(listener);
  }
  #emit(event: HostEvent): void {
    for (const listener of [...this.#listeners]) listener(event);
  }
}

const activeCommunityTab = (social: Social): CommunityTab =>
  (["party", "friends", "guild"] as const)[
    [...(social.windows.community as HTMLElement).querySelectorAll("[role=tab]")].findIndex(
      (tab) => tab.getAttribute("aria-selected") === "true",
    )
  ] ?? "party";
