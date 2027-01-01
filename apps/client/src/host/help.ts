import { namespace } from "../i18n/i18n.js";
import { closeButton, el } from "../ui/dom.js";
import { keyBindings } from "../input/bindings.js";
import { hostText } from "../i18n/texts/host.js";
import { itemTextDefaults } from "../panels/social/card/texts.js";
import { chatlogText } from "../panels/social/texts.js";
import { actionKeyLabel, quickBarText } from "../input/key-labels.js";
import { socialTexts } from "../hud/social-strings.js";
import { actionName, keyLabel, keyTexts, thumbIcon, walkLabel } from "./keys.js";
import { restLabel } from "./rest.js";
import { tPicture } from "./picture.js";
import { refusalsTitle } from "./social.js";

const tHelp = namespace("help", {
  title: "Help",
  basics: "Basics",
  aboutWindow: "Help about this window",
  moving: "Walking",
  fighting: "Fighting",
  loot: "Loot",
  screen: "The screen",
  allKeys: "All keys are in the settings, under Controls.",
  allGestures: "All gestures are in the settings, under Controls.",
  move1: "To follow another player, select them and choose {follow}. Any step of your own ends it.",
  move2M:
    "Right-click a skill on the quick bar to mark it, and again to unmark it. While auto attack is on, marked attack skills are used by themselves, from left to right. Marked healing and support skills are not.",
  fight1: "Select a monster and attack it. You go on fighting by yourself.",
  fight2: "Skills cost MP and need a moment before you can use them again. The quick bar shows when they are ready.",
  fight3: "Low on HP? Drink a potion, or find a safe place and rest.",
  fight4:
    "Defeated? Return to the camp, or rise on the spot with a charm. For the first seconds nobody can hurt you, unless you attack, pick up or gather.",
  bars1M:
    "You can show one, two or three bars at once, with the small buttons at the start of the bar. {second} is for the second bar, {third} for the third.",
  bars1T: "The round button with the number shows your next quick bar.",
  loot1: "The colour of its name shows how good an item is: green, blue and orange are better than white.",
  loot2: "When your inventory is full, you cannot pick up more. Sell what you do not need in a shop.",
  loot3: "What you drop on the ground, anybody can pick up.",
  loot4: "You walk up to loot, plants and firewood by yourself, and stand beside them to take them.",
  loot5M:
    "The round button at the end of the bar shows when you can pick up, talk or use a gate. Holding it takes all loot nearby.",
  quests1: "Talk to somebody with a glowing book above the head to take a quest.",
  quests2: "The quest list shows what is left to do. You can also abandon a quest there.",
  party1: "Up to {n} players make a party. Select a player and choose Invite, or invite somebody by name.",
  party2: "The leader decides who gets the loot: whoever is first, by chance, or in turn.",
  party3: "On the other tabs you see which friends and guild members are online.",
  party4:
    "Rather not be asked? Under {refuse} in the settings you turn off requests for party, trade, duel and guild, and whispers.",
  guild1: "Found a guild, or let somebody invite you. The guild master decides what each of the six ranks may do.",
  guild2:
    "Members can have a title, and there is room for three notices. The master can hand the guild over to another member.",
  guild3: "After leaving or disbanding a guild you have to wait before you can join or found another one.",
  guild4:
    "Once a day the master or a vice master can call the guild boss: type .gboss in the chat, also to join or leave the fight. Once it is slain, everyone who fought it gets 10% more exp and gold from kills until the end of the next day.",
  duel1:
    "Select a player and choose {duel}. You decide about the time, the kind of duel, and whether one win is enough or two of three.",
  duel2: "Nobody dies: the loser is left with 1 HP. Whoever stays outside the duel area loses.",
  duel3:
    "Practice does not count. A bet is held from the start: the winner gets it, and after a draw everybody has their own gold back.",
  duel4: "Winning gives points. With enough of them you carry a title over your head that everybody sees.",
  chat1: "The tabs show only the lines of your party, your guild, whispers and so on.",
  chat2: "To whisper, type /w, the name and your words.",
  chat3:
    "The {combat} tab lists the blows that you deal and take. With the wrench beside the tabs you choose what each tab shows.",
  screen1: "At the top left you see your HP and MP. The bar at the bottom fills with experience.",
  screen2: "In the settings you can empty the screen and save a picture. You find both under Interface.",
  screen3M: "The small arrow beside the buttons folds them away, and shows them again.",
  screen4M:
    "You can choose your own keys: open the settings, then {controls}, and click the key that you want to change.",
  character1: "Every level gives you points. The + beside an attribute spends one.",
  character2: "Below them you see what your attributes and equipment give you in battle.",
  character3:
    "The Skill Master of your class can give you your attribute points back, so that you can spend them anew.",
  bag1: "Everything you carry has weight. The bar shows how much more you can carry.",
  bag2: "You have two weapon sets and can change between them in a fight.",
  bag3:
    "Food and tea help you for 10 minutes. You sit down for it, so it does not work in a fight. If you get up too early, you keep the food.",
  skills1:
    "The Skill Master of your class, in Mioden, teaches you skills for skill points. Some need another skill or a higher level first.",
  skills2: "Put a skill on the quick bar to use it. Passive skills work by themselves.",
  skills3: "The Skill Master of your class can give you your skill points back, so that you can spend them anew.",
  shop1: "Buy here, and sell what you do not need. What you sold you can buy back until you leave the game.",
  shop2: "Worn equipment can be repaired here, one piece or all at once.",
  storage1: "Items and gold are safe here. Every storage has the same things of yours in it.",
  craft1:
    "Make items from recipes. You find the materials as loot, plants and ore. The Craftsman in Mioden teaches you new recipes.",
  craft2:
    "The Item Enhancer in Mioden makes a piece stronger, up to +11. Before you begin you see your chance and what is lost if it fails.",
  craft3:
    "What you make is never poor. With luck it is excellent and 20% stronger, and a weapon or shield can even be of a better kind.",
  craft4: "{craft} is a tab of the {skills} window.",
  trade1: "Both players put in items and gold, and lock their offer. Then both confirm.",
  trade2: "Check the offer before you confirm. A trade cannot be undone.",
  map1: "The map shows shops, people, your party and the places of your quests.",
});
type HelpKey = Parameters<typeof tHelp>[0];

const tItems = namespace("items", itemTextDefaults);
const tSocial = namespace("social", socialTexts as unknown as Record<string, string>);
const tKeys = namespace("keys", keyTexts);
const noKey = (): string => tKeys("none");
const keysOf = (...actions: string[]): string => actions.map(actionKeyLabel).filter(Boolean).join(" ");
const quickKeys = (): string => {
  const keys = keysOf(..."1234567890".split("").map((n) => `quick${n}`));
  return keys === "1 2 3 4 5 6 7 8 9 0" ? "1 - 0" : keys;
};
const helpValues = () => ({
  n: 8,
  follow: tSocial("follow"),
  duel: tSocial("duel"),
  refuse: refusalsTitle(),
  combat: chatlogText("combat"),
  controls: hostText("controls"),
  craft: hostText("craft"),
  skills: tItems("skills"),
  second: `${quickBarText("shift")} + 1 - 0`,
  third: `${quickBarText("alt")} + 1 - 0`,
});
const MOUSE_ICONS: Record<string, string> = {
  "@left": "is-left",
  "@right": "is-right",
  "@both": "is-both",
  "@wheel": "is-wheel",
};

type Pairs = [string, string][];
interface Topic {
  part: "basics" | "windows";
  title: () => string;
  lines: HelpKey[];
  mouse?: () => Pairs;
  touch?: () => Pairs;
}

const TOPICS: Record<string, Topic> = {
  move: {
    part: "basics",
    title: () => tHelp("moving"),
    lines: ["move1", "move2M"],
    mouse: () => [
      ["@left", hostText("clickDoes")],
      ["@right", hostText("turnCamera")],
      ["@both", hostText("bothDoes")],
      ["@wheel", hostText("zoom")],
      [keysOf("forward", "turnLeft", "back", "turnRight"), tHelp("moving")],
      [actionKeyLabel("jump"), hostText("jump")],
      [actionKeyLabel("autoRun"), hostText("autoRun")],
      [actionKeyLabel("autoAttack"), hostText("autoAttack")],
      [keyLabel("pace"), hostText("pace")],
    ],
    touch: () => [
      [hostText("leftThumb"), hostText("leftThumbDoes")],
      [hostText("dragRight"), hostText("turnCamera")],
      [hostText("twoFingers"), hostText("zoom")],
      ["@jump", hostText("jump")],
      [`@emotes ${walkLabel()}`, hostText("pace")],
    ],
  },
  fight: {
    part: "basics",
    title: () => tHelp("fighting"),
    lines: ["fight1", "fight2", "bars1M", "bars1T", "fight3", "fight4"],
    mouse: () => [
      [actionKeyLabel("nextTarget"), hostText("nextTarget")],
      [actionKeyLabel("previousTarget"), hostText("previousTarget")],
      [quickKeys(), hostText("quickBar")],
      [keyLabel("rest"), hostText("rest")],
    ],
    touch: () => [
      ["@attack", hostText("attack")],
      ["@next", hostText("nextTarget")],
      [`@emotes ${restLabel()}`, hostText("rest")],
    ],
  },
  loot: {
    part: "basics",
    title: () => tHelp("loot"),
    lines: ["loot4", "loot5M", "loot1", "loot2", "loot3"],
    mouse: () => [[actionKeyLabel("use"), hostText("use")]],
    touch: () => [["@use", hostText("handDoes")]],
  },
  quests: {
    part: "basics",
    title: () => hostText("log"),
    lines: ["quests1", "quests2"],
    mouse: () => [[keyLabel("log"), hostText("log")]],
  },
  party: {
    part: "basics",
    title: () => hostText("partyFriends"),
    lines: ["party1", "party2", "party3", "party4"],
    mouse: () => [
      [keyLabel("party"), hostText("party")],
      [keyLabel("friends"), hostText("friends")],
    ],
  },
  guild: {
    part: "basics",
    title: () => hostText("guild"),
    lines: ["guild1", "guild2", "guild3", "guild4"],
    mouse: () => [[keyLabel("guild"), hostText("guild")]],
  },
  duel: { part: "basics", title: () => tSocial("duel"), lines: ["duel1", "duel2", "duel3", "duel4"] },
  chat: {
    part: "basics",
    title: () => hostText("chat"),
    lines: ["chat1", "chat3", "chat2"],
    mouse: () => [[actionKeyLabel("chat"), hostText("chat")]],
  },
  screen: {
    part: "basics",
    title: () => tHelp("screen"),
    lines: ["screen1", "screen2", "screen3M", "screen4M"],
    mouse: () => [
      [keyLabel("picture"), tPicture("save")],
      [keyLabel("bare"), tPicture("empty")],
      [keyLabel("help"), tHelp("title")],
    ],
  },
  character: {
    part: "windows",
    title: () => hostText("character"),
    lines: ["character1", "character2", "character3"],
    mouse: () => [[keyLabel("character"), hostText("character")]],
  },
  bag: {
    part: "windows",
    title: () => hostText("bag"),
    lines: ["bag1", "bag2", "bag3"],
    mouse: () => [[keyLabel("bag"), hostText("bag")]],
  },
  skills: {
    part: "windows",
    title: () => hostText("skills"),
    lines: ["skills1", "skills2", "skills3"],
    mouse: () => [[keyLabel("skills"), hostText("skills")]],
  },
  craft: {
    part: "windows",
    title: () => hostText("craft"),
    lines: ["craft4", "craft1", "craft3", "craft2"],
    mouse: () => [[keyLabel("craft"), hostText("craft")]],
  },
  map: {
    part: "windows",
    title: () => hostText("map"),
    lines: ["map1"],
    mouse: () => [
      [keyLabel("map"), hostText("map")],
      [keyLabel("clearMap"), hostText("clearMap")],
    ],
  },
  shop: { part: "windows", title: () => tItems("shop"), lines: ["shop1", "shop2"] },
  storage: { part: "windows", title: () => tItems("storage"), lines: ["storage1"] },
  trade: { part: "windows", title: () => tSocial("trade"), lines: ["trade1", "trade2"] },
};
const TOPIC_NAMES = Object.keys(TOPICS);
const WINDOW_TOPICS: Record<string, string> = {
  bag: "bag",
  character: "character",
  skills: "skills",
  shop: "shop",
  storage: "storage",
  craft: "craft",
  community: "party",
  trade: "trade",
  log: "quests",
};

const term = (key: string): HTMLElement => {
  const [, thumb, rest] = MOUSE_ICONS[key] ? [] : (/^@(\w+) ?(.*)$/.exec(key) ?? []);
  return thumb
    ? el("dt", "hp-thumb", {}, thumbIcon(thumb), ...(rest ? [el("b", "", {}, rest)] : []))
    : MOUSE_ICONS[key]
      ? el(
          "dt",
          "hp-mouse",
          {},
          el("i", MOUSE_ICONS[key], {
            attrs: {
              role: "img",
              "aria-label": hostText(
                key === "@left" ? "click" : key === "@right" ? "rightDrag" : key === "@both" ? "bothButtons" : "wheel",
              ),
            },
          }),
        )
      : el("dt", "", {}, el("b", key ? "" : "is-none", {}, key || noKey()));
};
const pairList = (className: string, pairs: Pairs): HTMLDListElement =>
  el("dl", className, {}, ...pairs.flatMap(([key, does]) => [term(key), el("dd", "", {}, does)]));

export class HelpWindow {
  el: HTMLElement;
  #text = el("div", "hp-text", { tabIndex: 0, attrs: { role: "tabpanel", id: "hp-text" } });
  #tabs = new Map<string, HTMLButtonElement>();
  #shown = "move";
  #back: HTMLElement | null = null;
  constructor() {
    const close = closeButton("lw-close is-corner", hostText("close"), () => this.close());
    for (const name of TOPIC_NAMES)
      this.#tabs.set(
        name,
        el(
          "button",
          `hp-tab is-${name}`,
          {
            type: "button",
            onclick: () => this.#show(name),
            attrs: { role: "tab", "aria-controls": "hp-text", id: `hp-${name}` },
          },
          el("i", "", { attrs: { "aria-hidden": "true" } }),
          el("span", "", {}, TOPICS[name]!.title()),
        ),
      );
    const part = (which: string, title: string): HTMLElement[] => [
      el("h3", "", { attrs: { role: "presentation" } }, title),
      ...TOPIC_NAMES.filter((n) => TOPICS[n]!.part === which).map((n) => this.#tabs.get(n)!),
    ];
    const list = el(
      "div",
      "hp-list",
      { attrs: { role: "tablist", "aria-orientation": "vertical", "aria-label": tHelp("title") } },
      ...part("basics", tHelp("basics")),
      ...part("windows", hostText("windows")),
    );
    list.onkeydown = (e) => this.#key(e);
    this.el = el(
      "section",
      "lx-panel lw-window hp-window",
      { hidden: true, attrs: { role: "dialog", "aria-label": tHelp("title") } },
      el("h2", "lx-plate", {}, tHelp("title")),
      close,
      el("div", "hp-body", {}, list, this.#text),
    );
    this.#show("move");
    keyBindings.onChange(() => {
      const top = this.#text.scrollTop;
      this.#show(this.#shown);
      this.#text.scrollTop = top;
    });
  }
  get shown(): string {
    return this.#shown;
  }
  toggle(): void {
    this.el.hidden ? this.open() : this.close();
  }
  open(topic = this.#shown, back: HTMLElement | null = null): void {
    this.#back = back;
    this.#show(topic);
    this.el.hidden = false;
    const tab = this.#tabs.get(topic)!;
    tab.scrollIntoView({ block: "nearest" });
    if (back) tab.focus();
  }
  close(): void {
    const had = this.el.contains(document.activeElement);
    this.el.hidden = true;
    if (had) {
      if (this.#back?.isConnected) this.#back.focus();
      else (document.activeElement as HTMLElement | null)?.blur();
    }
    this.#back = null;
  }
  #show(topic: string): void {
    this.#shown = topic;
    for (const [name, tab] of this.#tabs) {
      tab.setAttribute("aria-selected", String(name === topic));
      tab.tabIndex = name === topic ? 0 : -1;
    }
    const { title, mouse, touch, lines = [] } = TOPICS[topic]!;
    const values = helpValues();
    this.#text.setAttribute("aria-labelledby", `hp-${topic}`);
    this.#text.replaceChildren(
      el("h3", "", {}, title()),
      ...(mouse ? [pairList("only-mouse", mouse())] : []),
      ...(touch ? [pairList("only-touch", touch())] : []),
      ...lines.map((line) =>
        el("p", line.endsWith("M") ? "only-mouse" : line.endsWith("T") ? "only-touch" : "", {}, tHelp(line, values)),
      ),
      ...(mouse ? [el("p", "hp-more only-mouse", {}, tHelp("allKeys"))] : []),
      ...(touch ? [el("p", "hp-more only-touch", {}, tHelp("allGestures"))] : []),
    );
    this.#text.scrollTop = 0;
  }
  #key(e: KeyboardEvent): void {
    const step = ({ ArrowDown: 1, ArrowUp: -1 } as Record<string, number>)[e.key];
    const at = TOPIC_NAMES.indexOf(this.#shown);
    const to =
      e.key === "Home"
        ? 0
        : e.key === "End"
          ? TOPIC_NAMES.length - 1
          : step === undefined
            ? -1
            : (at + step + TOPIC_NAMES.length) % TOPIC_NAMES.length;
    if (e.key === "Tab") e.stopPropagation();
    if (to < 0) return;
    e.preventDefault();
    e.stopPropagation();
    this.#show(TOPIC_NAMES[to]!);
    this.#tabs.get(TOPIC_NAMES[to]!)!.focus();
  }
}

export function addHelpButtons(
  windows: Record<string, HTMLElement>,
  open: (topic: string, from: HTMLElement) => void,
): void {
  for (const [name, win] of Object.entries(windows)) {
    const topic = Object.hasOwn(WINDOW_TOPICS, name) ? WINDOW_TOPICS[name] : undefined;
    if (!topic || win.querySelector(".hp-ask")) continue;
    const ask = el("button", "hp-ask", {
      type: "button",
      title: tHelp("aboutWindow"),
      attrs: { "aria-label": tHelp("aboutWindow") },
    });
    ask.onclick = () => open(topic, ask);
    const close = win.querySelector(":scope > .it-head > .it-close, :scope > .sx-head > .sx-close");
    if (close) close.before(ask);
    else {
      ask.classList.add("is-loose");
      win.append(ask);
    }
  }
}

type HintPair = [Node[] | string[] | (Node | string)[], string];

const keyChip = (text: string): HTMLElement => el("b", "lh-key", {}, text);
const keyPairs = (...actions: string[]): HintPair[] =>
  actions.map((action) => [actionKeyLabel(action) ? [keyChip(actionKeyLabel(action))] : [], actionName(action)]);
const mouseIcon = (kind: string, label: string): HTMLElement =>
  el("span", "hp-mouse lh-mouse", {}, el("i", `is-${kind}`, { attrs: { role: "img", "aria-label": label } }));
const roundButton = (kind: string, label: string): HTMLElement =>
  el("span", `lh-button is-${kind}`, { attrs: { role: "img", "aria-label": label } }, el("i", "lx-round-face"));

const MOUSE_HINTS: (() => HintPair[])[] = [
  () => keyPairs("map", "log", "party"),
  () => keyPairs("character", "bag", "skills"),
  () => keyPairs("clearMap", "jump", "help"),
  () => {
    const [first, last] = [actionKeyLabel("quick1"), actionKeyLabel("quick0")];
    return [[first && last ? [keyChip(first), "\u2013", keyChip(last)] : [], hostText("quickBar")], ...keyPairs("chat")];
  },
  () => keyPairs("use", "pace"),
  () => keyPairs("rest"),
  () => keyPairs("picture", "nextTarget"),
  () => keyPairs("forward", "back", "turnLeft", "turnRight"),
  () => [[[mouseIcon("left", hostText("click"))], hostText("clickDoes")]],
  () => [
    [[mouseIcon("wheel", hostText("wheel"))], hostText("zoom")],
    [[mouseIcon("right", hostText("rightDrag"))], hostText("turnCamera")],
  ],
];
const TOUCH_HINTS: (() => HintPair[])[] = [
  () => [[[el("b", "lh-word", {}, hostText("tap"))], hostText("clickDoes")]],
  () => [
    [[roundButton("attack", hostText("swords"))], hostText("attack")],
    [[roundButton("next", hostText("aimButton"))], hostText("nextTarget")],
    [[roundButton("jump", hostText("arrowButton"))], hostText("jump")],
  ],
  () => [[[roundButton("use", hostText("handButton"))], hostText("handDoes")]],
  () => [
    [
      [el("i", "lh-button em-open", { attrs: { role: "img", "aria-label": hostText("emoteButton") } })],
      hostText("emoteButtonDoes"),
    ],
  ],
];

export class LoadingHints {
  random: () => number;
  #seen = new Map<Element, { own: string | null; last: number }>();
  constructor(random: () => number = Math.random) {
    this.random = random;
  }
  mount(root: HTMLElement): void {
    const stage = root.querySelector(".lx-stage");
    if (!stage) return;
    this.#fill(stage);
    new MutationObserver(() => this.#fill(stage)).observe(stage, { childList: true });
  }
  #fill(stage: Element): void {
    for (const [only, hints] of [
      [".only-mouse", MOUSE_HINTS],
      [".only-touch", TOUCH_HINTS],
    ] as const) {
      const hint = stage.querySelector(`.lx-load-box > .lx-hint${only}`);
      if (hint) this.#swap(hint, hints);
    }
  }
  #swap(hint: Element, hints: readonly (() => HintPair[])[]): void {
    const seen = this.#seen.get(hint) ?? { own: hint.textContent, last: -1 };
    this.#seen.set(hint, seen);
    const choices = [[] as HintPair[], ...hints.map((h) => h().filter(([keys]) => keys.length > 0))]
      .map((pairs, i) => ({ pairs, i }))
      .filter(({ pairs, i }) => i !== seen.last && (i === 0 || pairs.length > 0));
    const { pairs, i } = choices[Math.min(choices.length - 1, Math.floor(this.random() * choices.length))]!;
    seen.last = i;
    hint.replaceChildren(
      ...(i === 0
        ? [seen.own as string]
        : pairs.map(([keys, does]) => el("span", "lh-pair", {}, ...keys, " ", el("span", "", {}, does)))),
    );
  }
}
