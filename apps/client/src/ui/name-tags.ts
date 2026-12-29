import { namespace } from "../i18n/i18n.js";
import { el } from "./dom.js";
import { INVITE_TEXTS } from "../i18n/texts/invites.js";
import { MEDAL_EDGE, markOf, marksVersion, medalParts, onMarks } from "./invite-marks.js";
import { GM_TAG, isStaff, onStaff, staffVersion } from "./staff-list.js";
import { UI_TEXTS } from "./texts.js";

const inviteText = namespace("invites", INVITE_TEXTS);
const SVG = "http://www.w3.org/2000/svg";

export function medalSvg(step: number): SVGSVGElement {
  const svg = document.createElementNS(SVG, "svg");
  svg.setAttribute("viewBox", "0 0 32 32");
  svg.setAttribute("aria-hidden", "true");
  svg.classList.add("iv-medal");
  for (const { path, fill, edge } of medalParts(step)) {
    const shape = document.createElementNS(SVG, "path");
    shape.setAttribute("d", path);
    shape.setAttribute("fill", fill);
    if (edge) {
      shape.setAttribute("stroke", MEDAL_EDGE);
      shape.setAttribute("stroke-width", "1.8");
    }
    svg.append(shape);
  }
  return svg;
}

export const nameTagsVersion = (): number => staffVersion() + marksVersion();

export function onNameTags(listener: () => void): () => void {
  const offs = [onStaff(listener), onMarks(listener)];
  return () => {
    for (const off of offs) off();
  };
}

const uiText = namespace("ui", UI_TEXTS);

const gmTag = (name: string): HTMLSpanElement | null =>
  isStaff(name) ? el("span", "gm-tag", { title: uiText("gameMaster"), dir: "ltr" }, GM_TAG) : null;

function badge(name: string): HTMLSpanElement | null {
  const { step } = markOf(name);
  return step > 0
    ? el("span", "iv-badge", { title: inviteText("badge"), attrs: { role: "img", "aria-label": inviteText("badge") } }, medalSvg(step))
    : null;
}

export function nameParts(text: string, name: string): (string | HTMLElement)[] {
  const tags = [gmTag(name), badge(name)].filter((t) => t !== null);
  const at = tags.length > 0 ? text.lastIndexOf(name) : -1;
  return at >= 0 ? [text.slice(0, at), ...tags, text.slice(at)].filter((p) => p !== "") : [text];
}

const drawn = new WeakMap<Element, string>();

export function renderName<E extends Element>(el: E, text: string, name: string = text): E {
  const key = `${isStaff(name) || markOf(name).step > 0 ? nameTagsVersion() : ""}|${name}|${text}`;
  if (drawn.get(el) !== key) {
    drawn.set(el, key);
    el.replaceChildren(...nameParts(text, name));
  }
  return el;
}
