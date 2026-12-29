import { el } from "./dom.js";

export function switchRow(
  label: string | Node,
  get: () => boolean,
  set: (on: boolean) => void,
): { el: HTMLButtonElement; draw(): void } {
  const draw = (): void => row.setAttribute("aria-checked", String(get()));
  const row = el(
    "button",
    "cf-row cf-switch",
    {
      type: "button",
      attrs: { role: "switch" },
      onclick: () => {
        set(!get());
        draw();
      },
    },
    el("i"),
    typeof label === "string" ? el("span", "", {}, label) : label,
  );
  draw();
  return { el: row, draw };
}

let groups = 0;

export function settingsGroup(className: string, title: string, ...rows: (Node | null | false)[]): HTMLElement {
  const id = `st-group-${++groups}`;
  return el(
    "section",
    `${className} st-group st-rows is-wide`,
    { attrs: { "aria-labelledby": id } },
    el("h3", "is-wide", { id }, title),
    ...rows,
  );
}
