import { el, setText, setVar } from "../../../ui/dom.js";
import { signed } from "../../../i18n/i18n.js";
import { isEquipment, unmetNeeds } from "./item-rules.js";
import { itemText } from "./texts.js";
import { tagThing } from "./things.js";
import type { Icon, Item, ItemInfo, ItemView, SkillInfo, Thing } from "./types.js";

export function setIcon(node: HTMLElement, icon: Icon | null, name = ""): void {
  setText(node, icon ? "" : name.slice(0, 1));
  const cells = (px: number): number => px / (icon?.size ?? 1);
  const across = icon ? cells(icon.sheetWidth) : 1;
  const down = icon ? cells(icon.sheetHeight) : 1;
  const percent = (px: number, count: number): number => (count > 1 ? (cells(px) / (count - 1)) * 100 : 0);
  const background = icon
    ? `url("${icon.url}") ${percent(icon.x, across)}% ${percent(icon.y, down)}% / ${across * 100}% ${down * 100}%`
    : "";
  if (node.dataset.icon !== background) {
    node.dataset.icon = background;
    node.style.background = background;
  }
}

export class ItemCell {
  emptyLabel: string;
  el: HTMLButtonElement;
  #icon = el("span", "it-icon");
  #count = el("span", "it-count");
  #plus = el("span", "it-plus");
  #cooling = false;

  constructor(thing: Thing, emptyLabel = itemText("empty"), className = "") {
    this.emptyLabel = emptyLabel;
    this.el = tagThing(
      el("button", `it-cell ${className}`.trim(), { type: "button" }, this.#icon, this.#count, this.#plus, el("span", "it-cool")),
      thing,
    );
  }

  item(view: ItemView, item: Item | null, info: ItemInfo | undefined = view.info(item)): void {
    this.el.classList.toggle("is-empty", !item);
    this.el.setAttribute(
      "aria-label",
      item
        ? item.count > 1
          ? itemText("countedList", { name: view.nameOf(item), n: item.count })
          : view.nameOf(item)
        : this.emptyLabel,
    );
    setIcon(this.#icon, info ? view.tables.icon(view.iconOf(info)) : null, item ? (info?.name ?? "?") : "");
    setText(this.#count, item && item.count > 1 ? String(item.count) : "");
    setText(this.#plus, item && item.intensify > 0 ? signed(item.intensify) : "");
    this.el.dataset.grade = String(item ? (info?.grade ?? 0) : 0);
    this.el.classList.toggle(
      "is-broken",
      !!item && !!info && isEquipment(info) && info.durability > 0 && item.durability === 0,
    );
    this.el.classList.toggle("is-unfit", !!info && !!view.stats && isEquipment(info) && unmetNeeds(info, view.stats).length > 0);
    this.cooldown(item ? view.cooldownFraction(item.id) : 0);
  }

  skill(view: ItemView, skill: SkillInfo, level: number): void {
    setIcon(this.#icon, view.tables.icon(skill.icon), skill.name);
    this.el.classList.toggle("is-unlearned", level === 0);
    this.el.setAttribute(
      "aria-label",
      level > 0 ? itemText("skillLevel", { skill: skill.name, level }) : itemText("skillNot", { skill: skill.name }),
    );
  }

  cooldown(fraction: number): void {
    if (fraction !== 0 || this.#cooling) {
      this.#cooling = fraction > 0;
      setVar(this.el, "--cd", fraction.toFixed(3));
    }
  }
}
