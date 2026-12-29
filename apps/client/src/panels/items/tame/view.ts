import { MOUNTS } from "../../../data/mounts.js";
import { rideText, type RideTextKey } from "../../../fx/ride-texts.js";
import { keyHint } from "../../../input/key-labels.js";
import { StickView } from "../../../input/stick-view.js";
import { el, setText, setVar } from "../../../ui/dom.js";
import { unscale } from "../../../ui/size.js";
import { SWAY_FAR, SWAY_MAX } from "./sim.js";
import { tameText, type TameTextKey } from "./texts.js";

export const STICK_REACH = 26;

interface Press {
  side: number;
  middle: number | null;
  at: number;
}

export class TameView {
  band: (text: string) => void;
  el: HTMLDivElement;
  halves = [-1, 1].map((side) =>
    el(
      "div",
      `cr-bar tm-half ${side < 0 ? "is-left" : "is-right"}`,
      {},
      el("i"),
      keyHint(side < 0 ? "turnLeft" : "turnRight"),
    ),
  );
  knob = el("b", "tm-knob");
  name = el("strong");
  part = el("span");
  calm = el("div", "cr-bar", { attrs: { role: "progressbar" } }, el("i"));
  gauge: HTMLDivElement;
  stick: StickView;
  said = "";
  down = new Map<number, Press>();

  constructor(band: (text: string) => void) {
    this.band = band;
    this.gauge = el(
      "div",
      "cr-gather tm-gauge",
      { hidden: true },
      el("div", "tm-balance", { attrs: { dir: "ltr", "aria-hidden": "true" } }, ...this.halves, this.knob),
      el("div", "cr-gather-words", {}, this.name, this.part),
      this.calm,
    );
    this.el = el("div", "lx-shade tm", { hidden: true }, this.gauge);
    this.stick = new StickView(this.el);
    const { el: root } = this;
    const release = (event: PointerEvent): void => {
      if (this.down.delete(event.pointerId) && event.pointerType === "touch") this.stick.end();
    };
    root.addEventListener("pointerdown", (event) => {
      event.preventDefault();
      root.classList.remove("is-new");
      try {
        root.setPointerCapture(event.pointerId);
      } catch {}
      this.down.delete(event.pointerId);
      if (event.pointerType === "touch") {
        this.stick.touchSeen();
        this.stick.start(unscale(event.clientX), unscale(event.clientY));
        this.down.set(event.pointerId, { side: 0, middle: event.clientX, at: event.clientX });
      } else {
        const rect = root.getBoundingClientRect();
        this.down.set(event.pointerId, {
          side: event.clientX < rect.left + rect.width / 2 ? -1 : 1,
          middle: null,
          at: 0,
        });
      }
    });
    root.addEventListener("pointermove", (event) => {
      const press = this.down.get(event.pointerId);
      if (press?.middle == null) return;
      press.middle = Math.min(event.clientX + STICK_REACH, Math.max(event.clientX - STICK_REACH, press.middle));
      const dx = event.clientX - press.middle;
      press.side = Math.abs(dx) < 12 ? 0 : dx < 0 ? -1 : 1;
      this.stick.knob((dx / STICK_REACH) * 52, 0);
    });
    for (const type of ["pointerup", "pointercancel", "lostpointercapture"] as const)
      root.addEventListener(type, release);
    for (const type of ["contextmenu", "click", "wheel", "touchstart"])
      root.addEventListener(
        type,
        (event) => {
          event.preventDefault();
          event.stopPropagation();
        },
        { passive: false },
      );
  }

  get pressed(): number {
    return [...this.down.values()].at(-1)?.side ?? 0;
  }

  letGo(): void {
    this.down.clear();
    this.stick.end();
  }

  begin(mount: number): void {
    const info = MOUNTS.get(mount);
    this.letGo();
    setText(this.name, info ? rideText(info.name as RideTextKey) : "");
    this.show(0, 0, 0, 0, 1);
    this.gauge.hidden = false;
    this.el.hidden = false;
    this.el.classList.add("is-new");
    document.documentElement.classList.add("is-taming");
    this.wipe();
    this.band(tameText("hint"));
  }

  show(sway: number, leant: number, told: number, calm: number, grip: number): void {
    const far = Math.abs(sway) / SWAY_MAX;
    this.halves.forEach((half, i) => {
      const side = i * 2 - 1;
      setVar(half, "--f", (sway * side > 0 ? far : 0).toFixed(3));
      half.classList.toggle("is-leant", leant === side);
      half.classList.toggle("is-told", told === side);
      half.classList.toggle("is-far", sway * side > SWAY_FAR);
      half.classList.toggle("is-hanging", grip < 1 && sway * side >= 1e6);
    });
    this.knob.style.left = `${(50 + (50 * sway) / SWAY_MAX).toFixed(2)}%`;
    setVar(this.calm, "--f", calm.toFixed(3));
    const percent = Math.floor(100 * calm);
    setText(this.part, `${percent}%`);
    this.calm.setAttribute("aria-valuenow", String(percent));
  }

  over(): void {
    this.gauge.hidden = true;
    this.wipe();
    this.letGo();
  }

  say(...keys: TameTextKey[]): void {
    this.over();
    this.band((this.said = keys.map((key) => tameText(key)).join(" ")));
  }

  wipe(): void {
    for (const line of document.querySelectorAll(".lx-notices p"))
      if (line.textContent === tameText("hint") || line.textContent === this.said) line.remove();
  }

  hide(): void {
    this.letGo();
    this.gauge.hidden = this.el.hidden = true;
    document.documentElement.classList.remove("is-taming");
  }
}
