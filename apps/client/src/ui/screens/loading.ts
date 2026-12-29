import { setText, el, setVar, button } from "../dom.js";
import { plate } from "../widgets.js";
import { loadingArt } from "./loading-art.js";
import type { LoadingState, Screen, UiContext } from "../context.js";

export function loadingScreen({ text }: UiContext): Screen<LoadingState> & { progress(fraction: number, label: string): void } {
  const label = el("p", "lx-load-label", { attrs: { role: "status" } });
  const bar = el(
    "div",
    "lx-load",
    { attrs: { role: "progressbar", "aria-label": text.loadingTitle, "aria-valuemin": "0", "aria-valuemax": "100" } },
    el("div", "lx-load-full"),
  );
  const progress = (fraction: number, words: string): void => {
    const f = Math.min(1, Math.max(0, fraction || 0));
    setVar(bar, "--f", String(f));
    bar.setAttribute("aria-valuenow", String(Math.round(f * 100)));
    setText(label, words);
  };
  const painting = el("img", "lx-painting", { alt: "" });
  return {
    el: el(
      "main",
      "lx-page lx-loading",
      {},
      painting,
      el("div", "lx-logo", { attrs: { role: "img", "aria-label": "LaxeLore" } }),
      el(
        "div",
        "lx-load-box",
        {},
        label,
        bar,
        el("p", "lx-hint only-mouse", {}, text.hintMouse),
        el("p", "lx-hint only-touch", {}, text.hintTouch),
        el("p", "lx-hint only-upright", {}, text.rotate),
      ),
    ),
    update(state) {
      const src = loadingArt(state.mapId);
      if (painting.getAttribute("src") !== src) painting.src = src;
      progress(0, state.label);
    },
    progress,
  };
}

export function unavailableScreen({ text, emit }: UiContext): Screen<unknown> {
  return {
    el: el(
      "main",
      "lx-page lx-camp lx-unavailable",
      {},
      el(
        "div",
        "lx-panel lx-dialog",
        {},
        plate(text.unavailableTitle),
        el("p", "", {}, text.unavailable),
        el(
          "div",
          "lx-row",
          {},
          button(text.logout, "", () => emit({ t: "logout", toCharSelect: false })),
          button(text.toCharSelect, "is-main", () => emit({ t: "logout", toCharSelect: true })),
        ),
      ),
    ),
    update() {},
  };
}
