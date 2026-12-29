import { el } from "./dom.js";

export const errorLine = (): HTMLParagraphElement => el("p", "lx-error", { attrs: { role: "alert" } });

export const plate = (text: string): HTMLHeadingElement => el("h1", "lx-plate", {}, text);

export function emblem(classId: number): HTMLSpanElement {
  const span = el("span", "lx-emblem", { attrs: { "aria-hidden": "true" } });
  span.style.setProperty("--class", String((classId - 1) % 8));
  return span;
}
