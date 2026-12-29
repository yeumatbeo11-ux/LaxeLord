import "../styles/play/tips-view.css";

import { el, setText } from "../ui/dom.js";

export interface TipAction {
  label: string;
  act: () => void;
}

export interface TipsView {
  readonly held: boolean;
  show(text: string): void;
  hide(): void;
}

const ADVISER_URL = "/ui/adviser.webp";
const BUBBLE_PICTURE =
  "data:image/webp;base64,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";
const HIDE_MS = 400;

export async function createView(root: HTMLElement, actions: { close: TipAction; off: TipAction }): Promise<TipsView> {
  await Promise.all(
    [ADVISER_URL, BUBBLE_PICTURE].map((url) => {
      const image = new Image();
      image.src = url;
      return image.decode();
    }),
  );
  const words = el("p", "tp-words", { attrs: { role: "status" } });
  const actionButton = (className: string, { act }: TipAction, ...children: (Node | string)[]): HTMLButtonElement =>
    el("button", className, { type: "button", onclick: act, onmousedown: (e: MouseEvent) => e.preventDefault() }, ...children);
  const close = actionButton("tp-close", actions.close, el("i"));
  const off = actionButton("tp-off", actions.off, actions.off.label);
  close.title = actions.close.label;
  close.setAttribute("aria-label", actions.close.label);
  const tip = el(
    "div",
    "tp-tip",
    {},
    el("div", "tp-said", {}, el("div", "tp-bubble", {}, words), el("div", "tp-foot", {}, close, off)),
    el("i", "tp-girl"),
  );
  const view = el("div", "tp", { hidden: true }, tip);
  (root.querySelector(".lx-ui") ?? root).prepend(view);
  let timer = 0;
  return {
    get held() {
      return (tip.matches(":hover") && matchMedia("(hover: hover)").matches) || tip.contains(document.activeElement);
    },
    show(text) {
      clearTimeout(timer);
      view.hidden = false;
      void view.offsetWidth;
      view.classList.add("is-in");
      setText(words, text);
    },
    hide() {
      if (tip.contains(document.activeElement)) (document.activeElement as HTMLElement).blur();
      view.classList.remove("is-in");
      clearTimeout(timer);
      timer = window.setTimeout(() => {
        view.hidden = true;
        setText(words, "");
      }, HIDE_MS);
    },
  };
}
