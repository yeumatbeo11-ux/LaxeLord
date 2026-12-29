import { namespace } from "../i18n/i18n.js";
import { setText, el } from "../ui/dom.js";
import { GRAPHICS_TEXTS } from "../i18n/texts/graphics.js";
import type { switchRow } from "../ui/settings-widgets.js";

export const mountsText = namespace("mounts", {
  got: "{name} is yours from now on! You find it in your bag.",
  weakNow: "{name}: weak enough now. Use the {collar}.",
  targetFirst: "Choose a {name} first.",
  tooStrong: "It is still too strong. Weaken it to {n}% health or less.",
  atMaster: "You use this collar at the stable master in {place}.",
  haveIt: "You have this animal already.",
  knowIt: "You know this pattern already.",
  rLevel: "Your level is too low for that.",
  rQuest: "The stable master has a quest for you first.",
  rItems: "You need the collar for that.",
  rFar: "You are too far away.",
  rUnknown: "You have not tamed this animal.",
  rBusy: "Somebody is taming it already.",
  rFight: "Not in a fight.",
  rHealth: "It is still too strong.",
  rTaken: "Another player is fighting this animal.",
  rNone: "That animal is gone.",
  rPlace: "That is not possible here or now.",
  rBag: "Your bag is full.",
  rOther: "That does not work now.",
  collarBack: "You get the collar back: it lies in your bag as soon as there is room.",
  hint: "You are strong enough for an animal to ride! The stable master in {place} helps you tame your first wolf.",
  greetNew:
    "Easy now, <USERNAME>, no sudden moves. An animal lets nobody on its back that it does not trust. Bring me the time, a good collar and steady hands, and I will show you how it is done.",
  greetKnown: "There you are again, <USERNAME>! Your animal looks well. Is there another one that you have your eye on?",
  hideOthers: "Hide mounts of others in towns",
});

const graphicsText = namespace("graphics", GRAPHICS_TEXTS);
const STORAGE_KEY = "laxe.mounts";
const HIDE = "hide";
const storage = (): Storage | null => {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
};

class MountsSetting {
  #listeners = new Set<() => void>();
  #offered = false;
  #on = false;

  constructor() {
    try {
      this.#on = storage()?.getItem(STORAGE_KEY) === HIDE;
    } catch {
    }
  }

  get on(): boolean {
    return this.#on;
  }
  set on(on: boolean) {
    this.#on = on;
    try {
      storage()?.setItem(STORAGE_KEY, on ? HIDE : "show");
    } catch {
    }
    this.#tell();
  }

  get offered(): boolean {
    return this.#offered;
  }
  set offered(on: boolean) {
    if (on === this.#offered) return;
    this.#offered = on;
    this.#tell();
  }

  #tell(): void {
    for (const listener of this.#listeners) listener();
  }

  line(row?: typeof switchRow): HTMLElement {
    if (row) {
      const made = row(mountsText("hideOthers"), () => this.#on, (on) => {
        this.on = on;
      });
      const draw = (): void => {
        made.el.hidden = !this.#offered;
        made.draw();
      };
      this.#listeners.add(draw);
      draw();
      return made.el;
    }
    const state = el("b", "", { attrs: { "aria-hidden": "true" } });
    const button = el(
      "button",
      "cf-row cf-switch",
      {
        type: "button",
        attrs: { role: "switch" },
        onclick: () => {
          this.on = !this.on;
        },
      },
      el("span", "", {}, mountsText("hideOthers")),
      state,
    );
    const draw = (): void => {
      button.hidden = !this.#offered;
      button.setAttribute("aria-checked", String(this.#on));
      setText(state, graphicsText(this.#on ? "on" : "off"));
    };
    this.#listeners.add(draw);
    draw();
    return button;
  }
}

export const mountsSetting = new MountsSetting();
