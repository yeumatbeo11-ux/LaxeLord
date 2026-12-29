import { pair } from "../../i18n/i18n.js";
import { el, setText } from "../../ui/dom.js";
import { attackIcon } from "../social/card/item-card.js";
import { ItemCell } from "../social/card/item-cell.js";
import { hasAdvancedSkill, nextSkillLevel, shownSkillLevel, skillGrid } from "../social/card/skill-rules.js";
import { itemText } from "../social/card/texts.js";
import { tagThing } from "../social/card/things.js";
import type { SkillInfo } from "../social/card/types.js";
import type { ItemStore } from "./store.js";
import { createItemWindow, createTabs, type ItemWindowControl } from "./window.js";

export interface SkillPage {
  choose(): void;
  offer(on: boolean): void;
  readonly chosen: boolean;
}

export interface SkillsWindow {
  el: HTMLElement;
  draw(): void;
  add(label: string | Node, page: HTMLElement): SkillPage;
}

export function skillsWindow(store: ItemStore, windows: ItemWindowControl, attackOn: () => boolean = () => false): SkillsWindow {
  const list = el("div", "it-skills");
  const points = el("b");
  const where = el("p", "it-where");
  let drawn = "";
  let rows: { skill: SkillInfo; cell: ItemCell; el: HTMLDivElement; level: HTMLSpanElement }[] = [];
  const tabs = createTabs([itemText("active"), itemText("passive")], () => {
    list.scrollTop = 0;
    draw();
  });
  const pointsLine = el("div", "it-points", {}, el("span", "", {}, itemText("skillPoints")), points);
  const { el: window } = createItemWindow(
    "skills",
    itemText("skills"),
    windows,
    el("div", "it-top", {}, tabs.el, pointsLine),
    list,
  );
  const pages: HTMLElement[] = [];
  function draw(): void {
    const { stats } = store;
    const page = pages[tabs.index - 2];
    list.hidden = pointsLine.hidden = page !== void 0;
    for (const other of pages) other.hidden = other !== page;
    if (!stats || page) return;
    const key = `${stats.classId} ${tabs.index} ${hasAdvancedSkill(store.skills)} ${attackOn()}`;
    if (key !== drawn) {
      drawn = key;
      rows = [];
      const beside = tabs.index === 0 && attackOn();
      where.classList.toggle("is-beside", beside);
      list.replaceChildren(
        ...(beside
          ? [
              (function () {
                const cell = tagThing(el("button", "it-cell", { type: "button" }, attackIcon()), { t: "attack" });
                cell.setAttribute("aria-label", itemText("defaultAttack"));
                return el(
                  "div",
                  "it-skill",
                  {},
                  cell,
                  el("span", "it-name", {}, itemText("defaultAttack")),
                  el("span", "it-level", {}, "\xA0"),
                );
              })(),
              where,
            ]
          : [where]),
        ...skillGrid(store.tables, stats.classId, tabs.index === 0 ? 2 : 1, store.skills)
          .flat()
          .map((skill) => {
            if (!skill) return el("span", "it-gap");
            const cell = new ItemCell({ t: "skill", skill });
            const level = el("span", "it-level");
            const row = el("div", "it-skill", {}, cell.el, el("span", "it-name", {}, skill.name), level);
            rows.push({ skill, cell, el: row, level });
            return row;
          }),
        ...(rows.some((row) => !row.skill.gauge) ? [] : [el("p", "it-none", {}, itemText("noActiveSkills"))]),
      );
    }
    const near = store.teachers.near("skills");
    where.hidden = near && !where.classList.contains("is-beside");
    setText(where, near ? "" : store.teachers.line("skills"));
    for (const { skill, cell, el: row, level } of rows) {
      const shown = shownSkillLevel(store.skills, skill);
      const { problems } = nextSkillLevel(skill, store.skills, stats);
      cell.skill(store, skill, shown);
      setText(level, skill.gauge ? itemText("gauge") : pair(String(shown), String(skill.levels.length)));
      row.classList.toggle("can-learn", near && problems.length === 0);
    }
    setText(points, String(stats.skillPoints));
    pointsLine.classList.toggle("has-points", stats.skillPoints > 0);
  }
  return {
    el: window,
    draw,
    add: function (label, page) {
      const tab = tabs.add(label);
      const index = pages.push(page) + 1;
      tab.hidden = page.hidden = true;
      window.lastElementChild!.append(page);
      return {
        choose: () => tabs.choose(index),
        offer(on) {
          tab.hidden = !on;
          if (!on && tabs.index === index) tabs.choose(0);
        },
        get chosen() {
          return tabs.index === index;
        },
      };
    },
  };
}
