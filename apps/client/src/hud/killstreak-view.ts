import "../styles/play/killstreak-view.css";

import { el, setText } from "../ui/dom.js";
import { namespace } from "../i18n/i18n.js";

export interface KillstreakView {
  count(n: number, now: number): void;
  message(n: number, name: string | null, now: number): void;
  bonus(exp: number, now: number): void;
  frame(now: number): void;
  clear(): void;
}

const killstreakTexts = {
  own: "You defeated {n} monsters in a row!",
  other: "{name} defeated {n} monsters in a row!",
  bonus: "+{n} experience",
  weak: "No bonus: these monsters are too weak",
};

const SHEET_URL = "/ui/killstreak.webp";
const KillstreakSound = { units: 17067, tens: 17068, over: 17070, message: 17069 } as const;
const MAX_COUNT = 99999;
const REST_ALPHA = 160 / 255;

const digitsOf = (n: number): number[] => [...String(Math.min(MAX_COUNT, Math.max(0, Math.floor(n))))].reverse().map(Number);

const styleOf = (n: number): number => (n < 100 ? 0 : n < 1e3 ? 1 : 2);

function digitPulse(seconds: number): { grow: number; alpha: number } {
  if (seconds < 0.3) {
    const grow = (0.3 - Math.max(0, seconds)) ** 2 / 0.09;
    return { grow, alpha: 1 - grow };
  }
  return { grow: 0, alpha: seconds > 2 ? REST_ALPHA : 1 - ((seconds - 0.3) / 1.7) * (95 / 255) };
}

const killstreakText = namespace("killstreak", killstreakTexts);

const DIGIT_W = 69;
const DIGIT_H = 74;
const REDUCED_MOTION = "(prefers-reduced-motion: reduce)";

export async function createView(root: HTMLElement, window: () => number, sound: (id: number) => void): Promise<KillstreakView> {
  const sheet = new Image();
  sheet.src = SHEET_URL;
  await sheet.decode();
  const digits = Array.from({ length: 5 }, () => el("i", "ks-digit"));
  digits.forEach((digit, i) => {
    digit.style.left = `${240 - 50 * i}px`;
  });
  const left = el("i", "ks-left");
  const spark = el("i", "ks-spark");
  const white = el("i", "ks-white");
  const bar = el("div", "ks-bar", {}, left, spark);
  const none = el("i", "ks-none");
  const counter = el(
    "div",
    "ks-counter",
    { hidden: true, attrs: { "aria-hidden": "true" } },
    el("div", "ks-stage", {}, el("i", "ks-back"), ...digits, none, bar, white),
  );
  const who = el("b", "ks-who");
  const what = el("span", "ks-what");
  const messageBox = el("div", "ks-message", { hidden: true, attrs: { role: "status" } }, who, what);
  const bonusBox = el("div", "ks-bonus", { hidden: true, attrs: { role: "status" } });
  const view = el("div", "ks", {}, el("div", "ks-place", {}, messageBox, bonusBox, counter));
  (root.querySelector(".lx-ui") ?? root).prepend(view);

  const reduced = matchMedia(REDUCED_MOTION);
  let shown: number[] = new Array<number>(5).fill(0);
  let countedAt = 0;
  let messageAt = 0;
  let bonusAt = 0;
  let flashing = false;
  let weakShown = false;
  const changedAt: number[] = new Array<number>(5).fill(0);
  const pulsing = new Set<number>();

  const reset = (): void => {
    counter.hidden = true;
    shown = shown.map(() => 0);
    pulsing.clear();
    flashing = weakShown = false;
  };

  const animate = (now: number): void => {
    for (const i of pulsing) {
      const { grow, alpha } = digitPulse((now - changedAt[i]!) / 1e3);
      const { style } = digits[i]!;
      style.opacity = alpha.toFixed(3);
      style.transform = grow > 0 && !reduced.matches ? `scale(${(1 + 2 * grow).toFixed(3)})` : "";
      if (now - changedAt[i]! > 2e3) pulsing.delete(i);
    }
    const since = now - countedAt;
    if (flashing) {
      const { white: isWhite, alpha } = ((seconds: number) => ({
        white: seconds <= 0.1,
        alpha: seconds > 0.4 ? REST_ALPHA : 1 - ((0.16 - (0.4 - Math.max(0, seconds)) ** 2) / 0.16) * (128 / 255),
      }))(since / 1e3);
      white.hidden = !isWhite || reduced.matches;
      for (const part of [left, spark, none]) part.style.opacity = alpha.toFixed(3);
      flashing = since <= 400;
    }
    const rest = Math.max(0, 1 - since / window());
    left.style.clipPath = `inset(0 ${((1 - rest) * 100).toFixed(2)}% 0 0)`;
    spark.style.transform = `translateX(${(rest * 287 - 17).toFixed(1)}px)`;
  };

  return {
    count(n, now) {
      const next = digitsOf(n);
      let unitsOnly = true;
      counter.dataset.style = String(styleOf(n));
      digits.forEach((digit, i) => {
        const d = next[i];
        digit.hidden = d === undefined;
        if (d === undefined) return;
        digit.style.backgroundPosition = `${-(d % 5) * DIGIT_W}px ${-(styleOf(n) * 2 + Math.floor(d / 5)) * DIGIT_H}px`;
        if (d !== shown[i]) {
          if (i > 0) unitsOnly = false;
          shown[i] = d;
          changedAt[i] = now;
          pulsing.add(i);
        }
      });
      countedAt = now;
      flashing = true;
      counter.hidden = false;
      sound(unitsOnly ? KillstreakSound.units : KillstreakSound.tens);
      animate(now);
    },
    message(n, name, now) {
      who.hidden = name === null;
      setText(who, name ?? "");
      const text = killstreakText(name === null ? "own" : "other", { n });
      setText(what, text.replace("{name}", "").trim());
      messageBox.hidden = false;
      messageAt = now;
      sound(KillstreakSound.message);
    },
    bonus(exp, now) {
      if (exp === 0 && weakShown) return;
      weakShown ||= exp === 0;
      setText(bonusBox, exp ? killstreakText("bonus", { n: exp }) : killstreakText("weak"));
      bonusBox.classList.toggle("is-weak", !exp);
      bonusBox.hidden = false;
      bonusAt = now;
    },
    frame(now) {
      if (!bonusBox.hidden && now - bonusAt > 4e3) bonusBox.hidden = true;
      if (!messageBox.hidden && now - messageAt > 5e3) messageBox.hidden = true;
      if (counter.hidden) return;
      if (now - countedAt > window()) {
        sound(KillstreakSound.over);
        reset();
      } else animate(now);
    },
    clear() {
      reset();
      messageBox.hidden = bonusBox.hidden = true;
    },
  };
}
