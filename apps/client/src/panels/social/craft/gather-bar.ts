import { el, setText, setVar, stopButton } from "../../../ui/dom.js";
import { fixed } from "../../../i18n/i18n.js";
import type { CraftStore } from "./store.js";
import { craftText } from "./texts.js";

export function gatherBar(store: CraftStore): { el: HTMLDivElement; draw(): void } {
  const title = el("strong");
  const left = el("span");
  const bar = el("div", "cr-bar", { attrs: { role: "progressbar", "aria-label": craftText("collecting") } }, el("i"));
  const root = el(
    "div",
    "cr-gather",
    { hidden: true },
    el("div", "cr-gather-words", {}, title, left),
    bar,
    stopButton(craftText("stop"), () => store.stopGathering()),
  );
  return {
    el: root,
    draw() {
      const { gathering } = store;
      root.hidden = !gathering;
      if (!gathering) return;
      const done = store.gatherFraction;
      setText(title, craftText("collectingItem", { name: gathering.name }));
      setText(left, done < 1 ? craftText("seconds", { n: fixed(((1 - done) * gathering.ms) / 1000, 1) }) : "");
      setVar(bar, "--f", done.toFixed(3));
      bar.setAttribute("aria-valuenow", String(Math.round(done * 100)));
    },
  };
}
