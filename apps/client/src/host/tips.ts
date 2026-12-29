import { namespace, setDataHook } from "../i18n/i18n.js";
import { switchRow } from "../ui/settings-widgets.js";
import { TIP_SHOW_MS, TIP_SOUND, TIP_STEPS, TipMemory, tipFor } from "../app/tips.js";
import type { TipStep } from "../app/tips.js";
import { settingsText } from "../i18n/texts/settings.js";
import { NO_EXTRA_POINTS, pointsAtLevel } from "./reset.js";
import { keyLabel } from "./keys.js";
import type { HostSim } from "./host.js";

const tCalm = namespace("calm", {
  warning: "Ghost Island is dangerous: its monsters are strong. It is best to go with a party.",
  hint: "(Hint: the monsters on Ghost Island are strong. It is best to go with a party.)",
  watch: "So watch your back, haha!",
  shopTitle: "The Shop at the Secret Outpost",
  shopWhere: "There's an odd shop at the <C0xfffcaae8>Secret Outpost</C>, and strange people hang around there.",
  shopFear: "But don't worry, they leave travelers alone!",
  shopNew: "And who are you? New faces are rare out here.",
  shopDelivery: "Oh, you're here with the delivery!",
  duelTitle: "About Duels...",
  duelOffer: "Do you want to test your strength against other people? You can do that in a <C0xfffcaae8>duel</C>.",
  duelAsk: "If you want to know how that works, go and ask <C0xfffcaae8>Truk</C>, next to the campfire.",
  duelWho: "Who are you? You want to know how duels work?",
  duelHow: "Select another player and choose <C0xfffcaae8>Duel</C>. If they accept, the fight begins.",
  duelEnd: "Whoever loses is left with 1 HP. Nobody dies in a duel!",
  guts: "You've got guts coming here! The monsters are strong...",
  slimeOffer: "In the south of Poison Mushroom Valley, close to the sea, strange things have been going on ever since Ghost Island appeared, and that is not a good sign. Go there and deal with the Dark Slime for me. They're sticky, so take care you don't get stuck!",
  slimeFail: "Too much for you? If you can't beat them, run!",
  slimeDone: "You're back in one piece! But you'd better be careful from now on! Nobody knows what else is hiding down there by the sea...",
  sealed: "An item like this must never be used. The influence of the Demon World is in it. I'm no warrior on the front lines, so I won't lecture you. In short: choose your own path wisely!",
  scholar: "Who are you? Well, it's all the same to me. All that matters to me is research material...",
  ghostGate: "The monsters on Ghost Island are extremely strong...",
  danger: "This is a dangerous place.",
  forest: "A new area called \"Storm Forest\" was discovered recently!",
  lena: "\"Lena\" in the jungle is a black market dealer.",
  visitor: "What brings someone like you out here..?",
  food: "I sell food, and I ask no questions!",
  foodMany: "More and more customers these days. Ohoho!",
  foodHere: "Customers! Over here!",
  shopTalk: "There are a lot of strange people about lately.",
  shopLook: "Take a look at the shop!",
  shopStare: "What are you looking at?",
  orb: "A mysterious orb that holds the power of souls",
});
type CalmKey = Parameters<typeof tCalm>[0];
type Swap = CalmKey | "the hint" | Record<number, CalmKey | null>;

const greetings = (npc: number, lines: number[], swap: Record<number, CalmKey | null>): [string, Swap][] =>
  lines.map((line) => [`greet.${npc}.${line}`, swap]);
const ALL_LINES = [0, 1, 2, 3, 4, 5];
const SWAPS = new Map<string, Swap>([
  ["gate.50001.warning", "warning"],
  ...[20010, 20030, 20050, 20070, 20090, 12410, 12430, 12450].map((id): [string, Swap] => [`quest.${id}.offer`, "the hint"]),
  ["quest.10410.complete", { 3: "watch", 4: null }],
  ["quest.10420.complete", { 3: "hint", 4: null }],
  ["quest.10590.title", "shopTitle"],
  ["quest.10590.offer", { 0: "shopWhere", 1: "shopFear", 4: null, 5: null }],
  ["quest.10590.complete", { 0: "shopNew", 1: "shopDelivery" }],
  ["quest.10600.title", "duelTitle"],
  ["quest.10600.offer", { 0: "duelOffer", 1: null, 2: "duelAsk" }],
  ["quest.10600.complete", { 0: "duelWho", 2: "duelHow", 3: "duelEnd", 4: null }],
  ["quest.10730.offer", { 0: "guts" }],
  ["quest.10820.offer", "slimeOffer"],
  ["quest.10820.notdone", "slimeFail"],
  ["quest.10820.complete", "slimeDone"],
  ["quest.10870.offer", "sealed"],
  ["quest.10890.offer", { 0: "scholar", 1: null }],
  ...greetings(41230, [1, 2, 4, 5], { 1: "ghostGate" }),
  ...greetings(41234, ALL_LINES, { 0: "lena" }),
  ...greetings(41235, ALL_LINES, { 0: "danger" }),
  ...greetings(41239, ALL_LINES, { 1: "forest" }),
  ...greetings(41141, ALL_LINES, { 0: "visitor", 1: null }),
  ...greetings(41144, ALL_LINES, { 0: "visitor", 1: null }),
  ["talk.41141.0", "food"],
  ["talk.41141.1", "foodMany"],
  ["talk.41141.2", "foodHere"],
  ["talk.41327.0", "shopTalk"],
  ["talk.41327.1", "shopLook"],
  ["talk.41327.2", "shopStare"],
  ["item.5199301.desc", "orb"],
]);
const HINT_PATTERN = /(<C0xffedc8a0>)[^<]*(<\/C>)/;

function calmText(key: string, text: string): string {
  const swap = SWAPS.get(key);
  return !swap || !text
    ? text
    : swap === "the hint"
      ? text.replace(HINT_PATTERN, (_, open: string, close: string) => open + tCalm("hint") + close)
      : typeof swap == "string"
        ? tCalm(swap)
        : text
            .split("<BR>")
            .flatMap((line, i) => {
              const to = swap[i];
              return to === undefined ? [line] : to === null ? [] : [(i ? " " : "") + tCalm(to)];
            })
            .join("<BR>");
}

export const installQuestHints = (on: boolean): void => setDataHook(on ? calmText : null);

const TIP_TEXTS = {
  close: "Close this tip",
  off: "No more tips",
  offSaid: "Tips are off. You can turn them on again in the settings, under Interface.",
  t100: "New here? The gear opens the menu. In the settings, under Controls, you find all you can do.",
  t120m: "Click somebody in town to talk, or press F when you stand near.",
  t120t: "Tap somebody in town to talk, or use the hand button when you stand near.",
  t160: "A glowing book above somebody's head? Talk to them about a quest.",
  t180m: "Press {key} to see your attributes and your equipment.",
  t180t: "The gear, then Character: there you see your attributes and your equipment.",
  t200: "With a new level you can raise your attributes. You do that in the Character window.",
  t220m: "Your Skill Master in Mioden teaches you skills for skill points. {key} shows them all.",
  t220t: "Your Skill Master in Mioden teaches you skills for skill points. See them all: the gear, then Skills.",
  t260: "Finish quests: they give experience, and often items too.",
  t280m: "Right-click an item in your inventory to use it.",
  t280t: "Tap an item in your inventory, then Use.",
  t300m: "Drag potions and skills to the quick bar.",
  t300t: "Tap a potion or a skill, then Quick bar: so you have it at hand.",
  t320m: "The keys 1 to 0 use what is on the quick bar.",
  t320t: "The round buttons at your right thumb are the quick bar. Tap one to use it.",
  t360: "Quest done? A golden mark on the minimap shows who is waiting for you.",
  t380m: "Press {key} for all your quests. The list on the screen shows only some of them.",
  t380t: "The gear, then Quests: there are all your quests. The list on the screen shows only some of them.",
  t400m: "Click a monster to select it, and once more to attack. You go on fighting by yourself.",
  t400t: "Tap a monster to select it, then tap the swords. You go on fighting by yourself.",
  t420m: "Press F to pick up loot. Hold it down for all loot.",
  t420t: "The hand button picks up loot. Hold it down for all loot.",
  t460m: "Esc opens the menu. Under Settings you find graphics, sound and controls.",
  t460t: "The gear opens the menu. Under Settings you find graphics, sound and controls.",
  t500m: "Press {key} to open the map.",
  t500t: "Tap the minimap to open the map.",
  t520: "Looking for a shop? You find them on the minimap and on the map.",
  t560: "Select another player and choose Invite: then you are in a party together.",
  t580: "In a party you get extra experience.",
  t600: "Enough tips? Turn them off here, or in the settings.",
  t620m: "Point at an item to see what it does.",
  t620t: "Tap an item to see what it does.",
  t660: "Defeated? Return to the camp, or rise on the spot if you have the item for it.",
  t700m: "Esc ends a conversation.",
  t720: "Every level gives you {n, plural, one {# skill point} other {# skill points}}. Your Skill Master is in Mioden.",
  fifth: "Every level gives you 1 skill point, and every fifth level gives you 2. Your Skill Master is in Mioden.",
  t730: "Every level gives you {n, plural, one {# attribute point} other {# attribute points}}.",
  t760: "You decide which attributes you raise. That makes your character your own.",
  t780m: "Press {key} to open your inventory.",
  t780t: "The gear, then Inventory: there are all your items.",
  t800: "Orange or red monsters in the quest log are stronger than you. Do that quest later, or together.",
  t820: "You can have {n, plural, one {# quest} other {# quests}} at the same time.",
  t830: "Say hello: type /wave in the chat.",
  t880m: "The arrows at the quick bar take you to a second bar, with ten more places.",
  t880t: "The round button with the number takes you to a second quick bar, with ten more places.",
  t900: "Your equipment wears out. A shop repairs it.",
  t920m: "Press Tab to select the next monster.",
  t920t: "The aim button selects the next monster.",
  t930m: "A friend far away? Press {key} and invite them to your party by name.",
  t930t: "A friend far away? The gear, then Party & friends: there you invite them by name.",
  t960: "Red text on an item means: you cannot use it yet.",
  t970: "A quest with (Party) behind its name is easier together.",
};
const tTips = namespace("tips", TIP_TEXTS);
const TOLD: TipStep = { id: -1 } as TipStep;
const CHECK_MS = 250;
const storage = (): Storage | null => {
  try {
    return localStorage;
  } catch {
    return null;
  }
};

type PointRule = typeof NO_EXTRA_POINTS;

function tipText(step: TipStep, touch: boolean, rule: PointRule = NO_EXTRA_POINTS): string {
  if (step.id === 720 && rule.every > 0) return tTips("fifth");
  const key = `t${step.id}${touch ? "t" : "m"}`;
  return tTips((Object.hasOwn(TIP_TEXTS, key) ? key : `t${step.id}`) as keyof typeof TIP_TEXTS, {
    ...(step.command && { key: keyLabel(step.command) }),
    ...(step.n !== undefined && { n: step.n }),
  });
}

const gathering = (): boolean =>
  [...document.querySelectorAll(".cr-gather:not([hidden])")].some((el) => !el.closest("[hidden]"));

interface TipsView {
  readonly held: boolean;
  show(text: string): void;
  hide(): void;
}

export interface TipsGame {
  sim(): HostSim | null | undefined;
  data: { expForLevel(level: number): number };
  sound?(id: number): void;
  ui: { toast(text: string): void };
}

export class Tips {
  game: TipsGame;
  touch: () => boolean;
  doing: ((did: (action: string) => void) => void) | undefined;
  rule: () => PointRule;
  memory: TipMemory;
  line = switchRow(
    settingsText("tips"),
    () => this.memory?.on !== false,
    (on) => {
      this.memory.on = on;
    },
  );
  #root: HTMLElement | null = null;
  #view: TipsView | null = null;
  #loading = false;
  #step: TipStep | null = null;
  #told: string | null = null;
  #toldBefore: string | null = null;
  #since = 0;
  #until = 0;
  #calmSince = 0;
  #hp = 0;
  #say: string | null = null;
  #checked = 0;
  #shownMs = new Map<number, number>();
  constructor(
    game: TipsGame,
    touch: () => boolean,
    store: Storage | null = storage(),
    doing?: (did: (action: string) => void) => void,
    rule: () => PointRule = () => NO_EXTRA_POINTS,
  ) {
    this.game = game;
    this.touch = touch;
    this.doing = doing;
    this.rule = rule;
    this.memory = new TipMemory(store);
    const changed = (): void => {
      this.line.draw();
      if (!this.memory.on) this.hide();
    };
    this.memory.onChange(changed);
    changed();
  }
  mount(root: HTMLElement): void {
    this.#root = root;
  }
  tell(text: string): boolean {
    this.#say = this.memory.on ? text : null;
    return this.memory.on;
  }
  get free(): boolean {
    return this.memory.on && !this.#step && this.#clear();
  }
  did = (action: string): void => {
    const self = this.game.sim()?.self;
    if (!self || self.blocks.level * 100 >= 980) return;
    this.memory.character(self.name);
    for (const step of TIP_STEPS) if (step.done === action && !this.memory.seen(step.id)) this.memory.see(step.id);
    if (this.#step && (this.#step.done === action || this.#step.now === action)) this.hide(undefined, true);
  };
  #points(level: number, { statPoints, skillPoints }: { statPoints: number; skillPoints: number }): void {
    if (skillPoints < pointsAtLevel(this.rule(), level)) this.did("learn");
    if (statPoints < level - 1) this.did("stat");
    this.doing?.(this.did);
  }
  frame(now: number, free: boolean, text: string | null = null): void {
    const sim = this.game.sim();
    const self = sim?.self;
    const me = self ? sim!.entity(self.id) : undefined;
    if (!self || !me) return;
    const { level, exp } = self.blocks;
    const target = self.targetId === null ? undefined : sim!.entity(self.targetId);
    this.memory.character(self.name);
    if (level * 100 < 980) {
      if (now - this.#checked >= CHECK_MS) {
        this.#checked = now;
        this.#points(level, self.blocks);
      }
      if (me.anim === "attack") this.did("attack");
      if (target?.kind === "monster" && !target.dead) this.did("select");
    }
    if (me.hp < this.#hp || me.dead || (target?.kind === "monster" && !target.dead) || !this.#calmSince) {
      this.#calmSince = now;
      this.hide(now);
    }
    this.#hp = me.hp;
    if (text === null) this.#toldBefore = null;
    this.#showTold(free && this.free && text !== this.#toldBefore ? text : null);
    if (!free || this.#told !== null) {
      this.hide(now);
      return;
    }
    if (this.#step) {
      if (this.#view!.held) this.#until = Math.max(this.#until, now + 2e3);
      if (now >= this.#until || !this.#clear()) this.hide(now);
      return;
    }
    if (!this.memory.on || now - this.#calmSince < 6e3) return;
    const from = this.game.data.expForLevel(level);
    const to = this.game.data.expForLevel(level + 1);
    const step =
      this.#say === null ? tipFor(level, to > from ? Math.max(0, (exp - from) / (to - from)) : 0, this.touch()) : TOLD;
    if (!step || (step !== TOLD && this.memory.seen(step.id)) || !this.#clear() || gathering()) return;
    if (this.#view) {
      this.#step = step;
      this.#since = now;
      this.#until = now + TIP_SHOW_MS;
      this.#view.show(this.#say ?? tipText(step, this.touch(), this.rule()));
      this.game.sound?.(TIP_SOUND);
    } else this.#load();
  }
  #showTold(text: string | null): void {
    if (text === this.#told) return;
    if (text !== null && !this.#view) this.#load();
    else {
      this.#told = text;
      if (text === null) this.#view!.hide();
      else {
        this.#view!.show(text);
        this.game.sound?.(TIP_SOUND);
      }
    }
  }
  #clear(): boolean {
    return !this.#root?.querySelector(this.touch() ? ".sx-bars > button" : ".ks-message:not([hidden])");
  }
  hide(now = performance.now(), done = false): void {
    if (!this.#step) return;
    const { id } = this.#step;
    const shown = (this.#shownMs.get(id) ?? 0) + now - this.#since;
    if (!done && shown < 4e3) this.#shownMs.set(id, shown);
    else if (this.#step === TOLD) {
      this.#say = null;
      this.#shownMs.delete(id);
    } else this.memory.see(id);
    this.#step = null;
    this.#view?.hide();
  }
  #close(): void {
    this.#toldBefore = this.#told;
    this.#showTold(null);
    this.hide(undefined, true);
  }
  leave(): void {
    this.#showTold(null);
    this.hide();
    this.#calmSince = 0;
    this.#hp = 0;
  }
  #load(): void {
    if (this.#loading || !this.#root) return;
    this.#loading = true;
    const root = this.#root;
    import("../hud/tips-view.js")
      .then(({ createView }) =>
        createView(root, {
          close: { label: tTips("close"), act: () => this.#close() },
          off: {
            label: tTips("off"),
            act: () => {
              this.#close();
              this.memory.on = false;
              this.game.ui.toast(tTips("offSaid"));
            },
          },
        }),
      )
      .then((view: TipsView) => {
        this.#view = view;
      })
      .catch((error: unknown) => {
        console.warn("no tips", error);
      });
  }
}
