import { keyBindings, keyCode } from "../../input/bindings.js";
import { actionKeyLabel, quickBarText } from "../../input/key-labels.js";
import { handledElsewhere, isTextField } from "../../input/keyboard.js";
import { setText, el } from "../../ui/dom.js";
import { swallowGhostClick } from "../../ui/ghost-click.js";
import { quickBarLayout, type QuickBarLayout } from "../../ui/quick-bar-layout.js";
import { settingsGroup } from "../../ui/settings-widgets.js";
import { viewportSize } from "../../ui/size.js";
import type { Icon } from "../social/card/types.js";

export type QuickPages = QuickBarLayout;

export const QUICK_ROW_BINDINGS: readonly string[] = ["second", "third"].flatMap((row) =>
  [1, 2, 3, 4, 5, 6, 7, 8, 9, 0].map((digit) => `${row}${digit}`),
);

export function quickRowKey(binding: string | undefined): [row: number, slot: number] | undefined {
  const i = QUICK_ROW_BINDINGS.indexOf(binding as string);
  return i < 0 ? void 0 : [1 + Math.floor(i / 10), i % 10];
}

export function quickDigitOf(code: string): number | undefined {
  const digit = code.startsWith("Numpad") ? void 0 : /^quick(\d)$/.exec(keyBindings.at(code) ?? "")?.[1];
  return digit === void 0 ? void 0 : (Number(digit) + 9) % 10;
}

export function pressButton(className: string, press: () => void, ...children: Node[]): HTMLButtonElement {
  const button = el("button", className, { type: "button" }, ...children);
  button.addEventListener("pointerdown", (event) => {
    if (event.button === 0) {
      event.preventDefault();
      button.classList.add("is-pressed");
      swallowGhostClick(button, event);
      press();
    }
  });
  for (const type of ["pointerup", "pointercancel", "pointerleave"])
    button.addEventListener(type, () => button.classList.remove("is-pressed"));
  button.addEventListener("mousedown", (event) => event.preventDefault());
  button.addEventListener("click", (event) => {
    if (event.detail === 0) press();
  });
  return button;
}

export const setLabel = (node: HTMLElement, label: string): void => {
  if (node.title !== label) {
    node.title = label;
    node.setAttribute("aria-label", label);
  }
};

export const pageButton = (which: "previous" | "next", press: () => void): HTMLButtonElement => {
  const button = pressButton(`qb-${which}`, press, el("i"));
  setLabel(button, quickBarText(which));
  return button;
};

export const rowsForWindow = (width: number, height: number): number =>
  width < 900 || height < 500 ? 1 : height < 600 ? 2 : 3;

export interface QuickBarEntry {
  type: string;
  code: number;
  name: string;
  icon: Icon | null;
  count: number;
  cooldownFraction: number;
  usable: boolean;
}

export class QuickBars {
  pages: QuickPages;
  #number = el("span", "qb-number", { attrs: { "aria-live": "polite" } });
  #turn = pressButton("qb-turn", () => this.pages.rotate(), el("i"));
  #rows = pressButton("qb-rows", () => this.pages.setRows((this.pages.rows % 3) + 1), el("i"), el("i"), el("i"));
  #thumbNumber = el("b");
  #thumb = pressButton(
    "lx-round only-touch qb-thumb",
    () => this.pages.turn(1),
    el("span", "lx-round-face", {}, this.#thumbNumber),
  );
  #head = el(
    "div",
    "qb-head only-mouse",
    {},
    this.#turn,
    this.#rows,
    pageButton("previous", () => this.pages.turn(-1)),
    this.#number,
    pageButton("next", () => this.pages.turn(1)),
  );
  #root: HTMLElement | null = null;
  #ui: HTMLElement | null = null;

  constructor(pages: QuickPages = quickBarLayout) {
    this.pages = pages;
    pages.onChange(() => this.#draw());
  }

  mount(root: HTMLElement, blocked: () => boolean = () => false): void {
    const quick = root.querySelector<HTMLElement>(".lx-quick");
    if (!quick) return;
    this.#ui = quick.closest<HTMLElement>(".lx-ui");
    quick.append(this.#head);
    quick.after(this.#thumb);
    root.classList.add("has-bars");
    this.#root = root;
    this.#draw();
    root.ownerDocument.defaultView!.addEventListener(
      "keydown",
      (event) => {
        const row = event.ctrlKey || event.metaKey || event.altKey ? void 0 : quickRowKey(keyBindings.at(keyCode(event)));
        const held = event.ctrlKey || event.metaKey || event.shiftKey === event.altKey ? 0 : event.shiftKey ? 1 : 2;
        const [bar, slot] = row ?? [held, held ? quickDigitOf(event.code) : void 0];
        if (
          slot === void 0 ||
          bar >= this.pages.visible ||
          handledElsewhere(event) ||
          event.isComposing ||
          isTextField(event.target) ||
          blocked()
        )
          return;
        event.preventDefault();
        event.stopPropagation();
        if (!event.repeat)
          quick.querySelector(`[data-row="${bar}"]`)?.querySelectorAll<HTMLElement>(".lx-quick-slot")[slot]?.click();
      },
      { capture: true },
    );
  }

  things(quick: (QuickBarEntry | null)[]): void {
    const win = this.#ui?.ownerDocument.defaultView;
    if (!win) return;
    const ui = this.#ui!;
    const { width, height } = viewportSize(win);
    this.pages.told(
      ui.classList.contains("is-touch") ? 1 : rowsForWindow(width, height),
      quick.slice(20).some((entry) => entry !== null),
    );
    ui.classList.toggle(
      "has-outer-bar",
      quick.some((entry, i) => entry !== null && i % 10 >= 4),
    );
    if (this.pages.visible === 1) return;
    const first = ui.querySelectorAll<HTMLElement>(".lx-quick > .lx-quick-slot > kbd");
    ui.querySelectorAll<HTMLElement>(".qb-row kbd").forEach((kbd, i) => {
      const same = first[i % 10]!;
      const label = actionKeyLabel(QUICK_ROW_BINDINGS[i]!);
      setText(kbd, label || (same.textContent ?? ""));
      kbd.hidden = !label && same.hidden;
    });
  }

  #draw(): void {
    const { page, standing, stands, rows, visible } = this.pages;
    const n = String(page + 1);
    const root = this.#root;
    setText(this.#number, n);
    this.#number.setAttribute("aria-label", quickBarText("bar", { n }));
    setText(this.#thumbNumber, n);
    setLabel(this.#thumb, `${quickBarText("bar", { n })}. ${quickBarText("next")}`);
    setLabel(this.#turn, quickBarText(standing ? "lie" : "stand"));
    setLabel(this.#rows, quickBarText("rowsNow", { n: String(visible) }));
    [...this.#rows.children].forEach((bar, i) => bar.classList.toggle("is-on", i < rows));
    root?.classList.toggle("has-standing-bar", stands);
    root?.classList.toggle("has-rows", visible > 1);
    root?.style.setProperty("--qb-rows", String(visible));
  }
}

export function quickBarSettings(pages: QuickPages = quickBarLayout): HTMLElement {
  const counts = Array.from({ length: 3 }, (_, i) =>
    el("button", "", { type: "button", onclick: () => pages.setRows(i + 1) }, String(i + 1)),
  );
  const ways = (
    [
      ["lie", false],
      ["stand", true],
    ] as const
  ).map(([label, standing]) => ({
    standing,
    el: el(
      "button",
      "",
      {
        type: "button",
        onclick: () => {
          if (pages.standing !== standing) pages.rotate();
        },
      },
      quickBarText(label),
    ),
  }));
  const low = el("p", "qb-low", { attrs: { role: "status" } });
  const draw = (): void => {
    const mark = (button: HTMLElement, on: boolean): void => {
      button.classList.toggle("is-chosen", on);
      button.setAttribute("aria-pressed", String(on));
    };
    counts.forEach((button, i) => mark(button, i + 1 === pages.rows));
    for (const way of ways) mark(way.el, way.standing === pages.standing);
    setText(low, pages.visible < pages.rows ? quickBarText("lowWindow") : "");
  };
  pages.onChange(draw);
  draw();
  return settingsGroup(
    "only-mouse",
    quickBarText("rows"),
    el(
      "div",
      "qb-settings is-wide",
      {},
      el("div", "qb-choice", {}, ...counts),
      el("div", "qb-choice is-ways", {}, ...ways.map((way) => way.el)),
      el(
        "p",
        "",
        {},
        quickBarText("rowKeys", {
          second: `${quickBarText("shift")} + 1 - 0`,
          third: `${quickBarText("alt")} + 1 - 0`,
        }),
      ),
      low,
    ),
  );
}

export function barChoice(chosen: number, choose: (page: number) => void): HTMLDivElement {
  return el(
    "div",
    "qb-choice",
    {},
    ...Array.from({ length: 3 }, (_, i) => {
      const button = el(
        "button",
        i === chosen ? "is-chosen" : "",
        {
          type: "button",
          onclick: () => {
            if (i !== chosen) choose(i);
          },
        },
        String(i + 1),
      );
      button.setAttribute("aria-label", quickBarText("bar", { n: String(i + 1) }));
      button.setAttribute("aria-pressed", String(i === chosen));
      return button;
    }),
  );
}
