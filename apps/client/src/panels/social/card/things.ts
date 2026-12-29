import type { Thing } from "./types.js";

export const sameThing = (a: Thing | null, b: Thing | null): boolean =>
  a === b ||
  (a !== null &&
    b !== null &&
    ((a.t === "attack" && b.t === "attack") ||
      (a.t === "about" && b.t === "about" && a.what === b.what) ||
      (a.t === "spot" && b.t === "spot" && a.spot.place === b.spot.place && a.spot.slot === b.spot.slot) ||
      (a.t === "goods" && b.t === "goods" && a.index === b.index) ||
      (a.t === "sold" && b.t === "sold" && a.index === b.index) ||
      (a.t === "item" && b.t === "item" && a.id === b.id) ||
      (a.t === "given" && b.t === "given" && a.item === b.item) ||
      (a.t === "skill" && b.t === "skill" && a.skill.baseId === b.skill.baseId)));

export const THINGS = new WeakMap<Element, Thing>();

export const tagThing = <E extends Element>(el: E, thing: Thing): E => {
  el.classList.add("it-thing");
  THINGS.set(el, thing);
  return el;
};

export function findThing(target: EventTarget | null): { el: Element; thing: Thing } | null {
  const el = target instanceof Element ? target.closest(".it-thing") : null;
  const thing = el && THINGS.get(el);
  return el && thing ? { el, thing } : null;
}
