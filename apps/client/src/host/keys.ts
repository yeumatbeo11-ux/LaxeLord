import { namespace } from "../i18n/i18n.js";
import { button, el, setText } from "../ui/dom.js";
import { settingsGroup } from "../ui/settings-widgets.js";
import { QUICK_ROW_BINDINGS, quickRowKey } from "../panels/items/quick-bars.js";
import { allowsShift, keyBindings, keyCode } from "../input/bindings.js";
import { handledElsewhere } from "../input/keyboard.js";
import { hostText } from "../i18n/texts/host.js";
import { actionKeyLabel, keyLabel as codeLabel, quickBarText } from "../input/key-labels.js";

type Thumb = "attack" | "next" | "jump" | "use" | "bars" | "emotes";

const thumbLabels: Record<Thumb, () => string> = {
  attack: () => hostText("swords"),
  next: () => hostText("aimButton"),
  jump: () => hostText("arrowButton"),
  use: () => hostText("handButton"),
  bars: () => quickBarText("numberButton"),
  emotes: () => hostText("emoteButton"),
};

export const thumbIcon = (kind: string): HTMLSpanElement =>
  el(
    "span",
    `th is-${kind}`,
    { attrs: { role: "img", "aria-label": thumbLabels[kind as Thumb]() } },
    ...(kind === "emotes"
      ? []
      : [el("i", "lx-round-face", {}, ...(kind === "bars" ? [el("b", "", {}, "1")] : []))]),
  );

export const keyTexts = {
  forward: "Move forward",
  back: "Move back",
  turnLeft: "Turn left",
  turnRight: "Turn right",
  stepLeft: "Step left",
  stepRight: "Step right",
  quick: "Quick bar, place {n}",
  barPlace: "Bar {bar}, place {n}",
  none: "No key",
  howTo: "Click a key to change it.",
  turning: "While the right mouse button is held, the keys for turning step sideways.",
  always: "Arrow keys, Esc and the number pad always work.",
  moving: "Moving",
  fighting: "Fighting",
  quickBars: "Quick bars",
  camera: "Camera",
  mouse: "Mouse and fixed keys",
  change: "{action}: {key}. Change",
  press: "Press a key",
  pressFor: "Press the new key for: {action}. Esc: keep it.",
  notThis: "This key cannot be used. Choose another one.",
  notF11: "F11 is full screen in your browser. Choose another key.",
  taken: "{key} is already used for: {action}. Swap the two keys?",
  takenAlone: "{key} is already used for: {action}. That will have no key then. Go on?",
  swap: "Swap",
  take: "Use it here",
  cancel: "Cancel",
  saved: "{action}: {key}",
  defaults: "Default keys",
  defaultsBack: "All keys are the default keys again.",
  walk: "Walk",
  run: "Run",
  walking: "You are walking. Tap to run.",
  walkingKey: "You are walking. Press {key} to run.",
  walkingNow: "You walk now.",
  walkingNowKey: "You walk now. Press {key} to run again.",
  runningNow: "You run again.",
  notHere: "Walking is not available yet.",
};

export const looseActions: string[] = ["aim", ...QUICK_ROW_BINDINGS];

const hostKeys: Record<string, string> = {
  KeyU: "picture",
  KeyV: "bare",
  KeyT: "help",
  KeyI: "bag",
  KeyC: "character",
  KeyK: "skills",
  KeyO: "craft",
  KeyB: "stall",
  KeyL: "log",
  KeyM: "map",
  KeyN: "clearMap",
  KeyP: "party",
  KeyJ: "friends",
  KeyG: "guild",
  KeyH: "emotes",
  KeyX: "rest",
  KeyR: "pace",
  KeyY: "mark",
  Comma: "autoConfig",
  Backquote: "weapons",
  F1: "self",
  F2: "member1",
  F3: "member2",
  F4: "member3",
  F5: "member4",
  F6: "member5",
  F7: "member6",
  F8: "member7",
};

keyBindings.add(hostKeys);
keyBindings.addLoose(looseActions);

const hostActions = new Set([...Object.values(hostKeys), ...looseActions]);

export const keyLabel = (action: string): string => actionKeyLabel(action);

export function hostKeyAction(event: KeyboardEvent): string | undefined {
  const action =
    handledElsewhere(event) || event.repeat || event.isComposing || event.ctrlKey || event.altKey || event.metaKey
      ? undefined
      : keyBindings.at(keyCode(event));
  return action !== undefined && hostActions.has(action) ? action : undefined;
}

export const tKeys = namespace("keys", keyTexts);
export const walkLabel = (): string => tKeys("walk");

export const tKeysPanel = namespace("keys", keyTexts);
const turnActions = ["turnLeft", "turnRight", "stepLeft", "stepRight"];

export function actionName(action: string): string {
  const quick = /^quick(\d)$/.exec(action)?.[1];
  if (quick) return tKeysPanel("quick", { n: quick === "0" ? 10 : Number(quick) });
  const row = quickRowKey(action);
  if (row) return tKeysPanel("barPlace", { bar: row[0] + 1, n: row[1] + 1 });
  const member = /^member(\d)$/.exec(action)?.[1];
  return member
    ? hostText("member", { n: Number(member) })
    : action === "forward" || action === "back" || turnActions.includes(action) || /^step/.test(action)
      ? tKeysPanel(action as keyof typeof keyTexts)
      : hostText(action as never);
}

const movingActions = ["forward", "back", "turnLeft", "turnRight", "stepLeft", "stepRight", "jump", "autoRun", "autoAttack", "autoConfig", "pace"];
const chatActions = ["chat", "emotes"];
const fightingActions = [
  "nextTarget",
  "previousTarget",
  "mark",
  "use",
  "rest",
  "weapons",
  "aim",
  "self",
  ...Array.from({ length: 7 }, (_, i) => `member${i + 1}`),
];
const isPlace = (action: string): boolean => /^quick\d$/.test(action) || quickRowKey(action) !== undefined;

type Bindings = typeof keyBindings;

export function createKeysPanel(
  extra: string[] = [],
  bindings: Bindings = keyBindings,
  leftGroups: Node[] = [],
  rightGroups: Node[] = [],
): HTMLDivElement {
  const keys = new Map<string, HTMLButtonElement>();
  let waiting: { action: string; off: AbortController } | null = null;
  const how = el("p", "ks-how", {}, tKeysPanel("howTo"));
  const say = el("p", "ks-say", { attrs: { role: "status" } });
  const askTitle = el("h1", "lx-plate", { id: "kb-title" });
  const askText = el("p", "", { id: "kb-question" });
  const yes = button("", "", () => {
    const run = onYes;
    closeAsk();
    run?.();
  });
  const no = button(tKeysPanel("cancel"), "", () => closeAsk());
  const ask = el(
    "div",
    "lx-shade kb-ask",
    { hidden: true },
    el(
      "div",
      "lx-panel lx-dialog",
      {
        attrs: {
          role: "alertdialog",
          "aria-modal": "true",
          "aria-labelledby": askTitle.id,
          "aria-describedby": askText.id,
        },
      },
      askTitle,
      askText,
      el("div", "lx-row", {}, yes, no),
    ),
  );
  let onYes: (() => void) | null = null;
  let returnTo: HTMLElement | null = null;
  function closeAsk(): void {
    ask.hidden = true;
    onYes = null;
    returnTo?.focus();
    returnTo = null;
  }
  ask.addEventListener("keydown", (e) => {
    if (e.key === "Escape" || e.key === "Tab") {
      e.preventDefault();
      e.stopPropagation();
      if (e.key === "Escape") closeAsk();
      else (e.target === yes ? no : yes).focus();
    }
  });
  function stopWaiting(): void {
    const was = waiting;
    waiting = null;
    was?.off.abort();
    draw();
  }
  function wait(action: string, key: HTMLButtonElement): void {
    const same = waiting?.action === action;
    stopWaiting();
    ask.hidden = true;
    if (same) return;
    const off = new AbortController();
    const { signal } = off;
    const win = key.ownerDocument.defaultView!;
    waiting = { action, off };
    win.addEventListener(
      "keydown",
      (e) => {
        e.preventDefault();
        e.stopImmediatePropagation();
        if (e.repeat || e.isComposing || /^(Shift|Control|Alt|Meta|OS)/.test(e.code)) return;
        win.addEventListener(
          "keyup",
          (up) => {
            up.preventDefault();
            up.stopImmediatePropagation();
          },
          { capture: true, once: true },
        );
        stopWaiting();
        if (e.code === "Escape") setText(say, "");
        else choose(action, allowsShift(action) ? keyCode(e) : e.code, key);
      },
      { capture: true, signal },
    );
    const leave = (e: Event): void => {
      if (e.target !== win && e.target instanceof Node && key.contains(e.target)) return;
      stopWaiting();
      setText(say, "");
    };
    for (const type of ["pointerdown", "focusin", "blur"]) {
      win.addEventListener(
        type,
        (e) => {
          if (type !== "blur" || e.target === win) leave(e);
        },
        { capture: true, signal },
      );
    }
    draw();
    setText(say, tKeysPanel("pressFor", { action: actionName(action) }));
  }
  function choose(action: string, code: string, key: HTMLButtonElement): void {
    const label = codeLabel(code);
    const saved = (): void => setText(say, tKeysPanel("saved", { action: actionName(action), key: label }));
    const result = bindings.bind(action, code);
    if (result.t === "done") {
      saved();
      return;
    }
    if (result.t === "refused") {
      setText(say, tKeysPanel(code === "F11" ? "notF11" : "notThis"));
      return;
    }
    const alone = bindings.left(action, result.by) === "";
    setText(say, "");
    setText(askText, tKeysPanel(alone ? "takenAlone" : "taken", { key: label, action: actionName(result.by) }));
    for (const node of [askTitle, yes]) setText(node, tKeysPanel(alone ? "take" : "swap"));
    onYes = () => {
      bindings.swap(action, code);
      saved();
    };
    returnTo = key;
    ask.hidden = false;
    yes.focus();
  }
  const defaults = button(tKeysPanel("defaults"), "ks-defaults", () => {
    stopWaiting();
    closeAsk();
    bindings.reset();
    setText(say, tKeysPanel("defaultsBack"));
  });
  const rows = (className: string, actions: string[]): HTMLUListElement =>
    el(
      "ul",
      `${className} is-wide`,
      {},
      ...actions.map((action) => {
        const key = el("button", "ks-key", { type: "button", onclick: () => wait(action, key) });
        keys.set(action, key);
        return el(
          "li",
          "",
          {},
          el("span", "", { attrs: { "aria-hidden": "true" } }, isPlace(action) ? action.slice(-1) : actionName(action)),
          key,
        );
      }),
    );
  const all = [...new Set([...extra, ...bindings.actions])];
  const known = (list: string[]): string[] => list.filter((a) => all.includes(a));
  const windows = all.filter((a) => ![...movingActions, ...fightingActions, ...chatActions].includes(a) && !isPlace(a));
  function draw(): void {
    for (const [action, key] of keys) {
      const row = quickRowKey(action);
      const place = row && actionKeyLabel(`quick${(row[1] + 1) % 10}`);
      const combo = place ? `${quickBarText(row[0] === 1 ? "shift" : "alt")} + ${place}` : "";
      const isWaiting = waiting?.action === action;
      const label = actionKeyLabel(action) || combo || tKeysPanel("none");
      setText(key, isWaiting ? (isPlace(action) ? "..." : tKeysPanel("press")) : label);
      key.classList.toggle("is-waiting", isWaiting);
      key.classList.toggle("is-none", !isWaiting && bindings.codeOf(action) === "" && !combo);
      key.setAttribute(
        "aria-label",
        isWaiting ? tKeysPanel("press") : tKeysPanel("change", { action: actionName(action), key: label }),
      );
    }
    defaults.disabled = !bindings.changed;
  }
  bindings.onChange(draw);
  const page = el(
    "div",
    "kb-page",
    {},
    el("div", "kb-head only-mouse", {}, how, say, defaults),
    el(
      "div",
      "kb-columns",
      {},
      el(
        "div",
        "",
        {},
        settingsGroup("only-mouse", tKeysPanel("moving"), rows("ks-rows", known(movingActions))),
        ...leftGroups,
        settingsGroup("only-mouse", tKeysPanel("fighting"), rows("ks-rows", known(fightingActions))),
      ),
      el(
        "div",
        "",
        {},
        settingsGroup("only-mouse", hostText("windows"), rows("ks-rows", windows)),
        settingsGroup("only-mouse", hostText("chat"), rows("ks-rows", known(chatActions))),
        ...rightGroups,
      ),
    ),
    settingsGroup(
      "only-mouse",
      tKeysPanel("quickBars"),
      ...["quick", "second", "third"].flatMap((prefix, i) => {
        const places = bindings.actions.filter((a) => isPlace(a) && a.startsWith(prefix));
        return places.length
          ? [el("p", "kb-bar is-wide", {}, quickBarText("bar", { n: i + 1 })), rows("kb-places", places)]
          : [];
      }),
    ),
    ask,
  );
  draw();
  return page;
}
