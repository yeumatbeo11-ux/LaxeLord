import { el, setText, setVar } from "../../../ui/dom.js";
import { namespace } from "../../../i18n/i18n.js";
import {
  decodeGauge,
  gaugeFraction,
  gaugeLevel,
  gaugeQuickSlots,
  isGaugeSkill,
  setGauge,
} from "../../../game/gauge.js";

export const gaugeText = namespace("gauge", {
  name: "Battle gauge",
  stage: "Stage {stage} of {stages}",
  next: "Next stage: {percent}%",
  full: "Full",
  fills: "It fills when you hit and when you are hit. Only gauge skills empty it.",
  skills:
    "You find gauge skills at the bottom of your active skills. They use all full stages: more stages, more effect.",
  needs: "Needs 1 full stage and uses all full stages",
  have: "Full stages now: {n}",
  notEnough: "{skill} needs 1 full stage of the battle gauge",
  reached: "Battle gauge: stage {stage}",
});

export const gaugeNeeds = (): { text: string; missing: boolean }[] => [
  { text: gaugeText("needs"), missing: gaugeLevel() === 0 },
  { text: gaugeText("have", { n: gaugeLevel() }), missing: gaugeLevel() === 0 },
];

export const GAUGE_ANGLES = [254, 278, 293, 308, 323, 342];
export const NOTE_MS = 10000;

export class BattleGauge {
  #number = el("i", "bg-number");
  #next = el("i", "bg-next");
  el = el(
    "button",
    "bg-gauge",
    { type: "button", attrs: { "aria-describedby": "bg-note", "aria-label": "" } },
    el("i", "bg-touch"),
    el("i", "bg-back"),
    el("i", "bg-done"),
    this.#next,
    this.#number,
  );
  #title = el("strong");
  #line = el("span");
  note = el("div", "bg-note", { id: "bg-note", hidden: true, attrs: { role: "tooltip" } });
  #said = el("span", "bg-said", { attrs: { role: "status" } });
  #timer: ReturnType<typeof setTimeout> | undefined;
  #stage = 0;

  constructor() {
    const { el: button, note } = this;
    button.addEventListener("mousedown", (event) => event.preventDefault());
    button.addEventListener("pointerenter", (event) => {
      if (event.pointerType === "mouse") this.#show(true);
    });
    button.addEventListener("pointerleave", (event) => {
      if (event.pointerType === "mouse") this.#show(false);
    });
    button.addEventListener("focus", () => {
      if (button.matches(":focus-visible")) this.#show(true);
    });
    button.addEventListener("blur", () => this.#show(false));
    button.addEventListener("click", (event) => {
      if ((event as PointerEvent).pointerType !== "mouse") this.#show(!!note.hidden, NOTE_MS);
    });
    button.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && !note.hidden) {
        event.preventDefault();
        event.stopPropagation();
        this.#show(false);
      }
    });
  }

  mount(root: HTMLElement): void {
    const face = root.querySelector(".lx-face");
    if (!face) return;
    face.classList.add("has-gauge");
    face.querySelector(".lx-face-frame")?.after(this.el);
    this.note.append(
      el("p", "", {}, this.#title, this.#line),
      el("p", "", {}, gaugeText("fills")),
      el("p", "", {}, gaugeText("skills")),
    );
    face.after(this.note, this.#said);
    root.addEventListener(
      "pointerdown",
      (event) => {
        if (!this.note.hidden && !this.el.contains(event.target as Node | null)) this.#show(false);
      },
      true,
    );
    this.#draw(true);
  }

  begin(): void {
    this.#show(false);
    setGauge(0);
    this.#draw(true);
  }

  hide(): void {
    this.#show(false);
  }

  receive(message: Parameters<typeof decodeGauge>[0]): void {
    const value = decodeGauge(message);
    if (value !== null) {
      setGauge(value);
      this.#draw();
    }
  }

  onBar(slots: Parameters<typeof gaugeQuickSlots>[0]): ReturnType<typeof gaugeQuickSlots> {
    return gaugeQuickSlots(slots, (skill: string) => gaugeText("notEnough", { skill }));
  }

  refuses({ code, usable }: { code: number; usable: boolean }): boolean {
    return !usable && isGaugeSkill(code);
  }

  #draw(quiet = false): void {
    const { el: button } = this;
    const stage = gaugeLevel();
    const part = gaugeFraction();
    const full = stage === 5;
    const from = GAUGE_ANGLES[stage]!;
    const to = GAUGE_ANGLES[stage + 1] ?? from;
    button.dataset.stage = String(stage);
    setVar(this.#next, "--to", `${(from + (to - from) * part).toFixed(1)}deg`);
    const stageText = gaugeText("stage", { stage, stages: 5 });
    const nextText = full ? gaugeText("full") : gaugeText("next", { percent: Math.floor(part * 100) });
    setText(this.#title, gaugeText("name"));
    setText(this.#line, `${stageText} \xB7 ${nextText}`);
    const label = `${gaugeText("name")}. ${stageText}. ${nextText}`;
    if (button.getAttribute("aria-label") !== label) button.setAttribute("aria-label", label);
    if (stage > this.#stage && !quiet) {
      setText(this.#said, gaugeText("reached", { stage }));
      button.classList.remove("is-up");
      void button.offsetWidth;
      button.classList.add("is-up");
    } else if (stage !== this.#stage) {
      setText(this.#said, "");
      button.classList.remove("is-up");
    }
    this.#stage = stage;
  }

  #show(shown: boolean, ms = 0): void {
    clearTimeout(this.#timer);
    this.note.hidden = !shown;
    if (shown && ms > 0) {
      this.#timer = setTimeout(() => {
        this.note.hidden = true;
      }, ms);
    }
  }
}
