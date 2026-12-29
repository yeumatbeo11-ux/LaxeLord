import { classNames } from "../classes.js";
import { pair, formatArgs } from "../../i18n/i18n.js";
import { emblem, plate, errorLine } from "../widgets.js";
import { attributeTip, attributeLines } from "../attributes.js";
import { setText, el, button } from "../dom.js";
import { START_POINTS, classBase } from "../class-base.js";
import { lookOf } from "../figures.js";
import { fitsBytes } from "../text-fit.js";
import type { CharCreateState, Screen, UiContext } from "../context.js";

const LOOK_PARTS = { face: 10, hairStyle: 10, hairColor: 5, eye: 9, bodySize: 3 };
type LookPart = keyof typeof LOOK_PARTS;

const CLASS_IDS = [1, 2, 3, 4, 5, 6, 7, 8];
const FIRST_CLASS = 1;
const STAT_KEYS = ["strength", "condition", "agility", "intelligence", "wisdom"] as const;

export function characterCreateScreen({ text, fits, emit, figures, classInfo }: UiContext): Screen<CharCreateState> {
  let classId = FIRST_CLASS;
  let gender = 1;
  let points = [...START_POINTS[classId]!];
  const look: Record<LookPart, number> = { face: 1, hairStyle: 1, hairColor: 1, eye: 1, bodySize: 2 };
  const baseStats = (): number[] => classBase(classId, classInfo).stats;
  const left = (): number => 5 - points.reduce((sum, p) => sum + p, 0);
  const picks = CLASS_IDS.map((id) => ({
    id,
    el: el(
      "button",
      "lx-pick",
      { type: "button", title: classNames[id], onclick: () => pick(id), attrs: { role: "radio" } },
      emblem(id),
      el("span", "", {}, classNames[id]),
    ),
  }));
  const pick = (id: number): void => {
    emit({ t: "pickClass", classId: id });
    if (id === classId) return;
    classId = id;
    points = [...START_POINTS[id]!];
    draw();
  };
  const className = el("h2");
  const motto = el("p", "lx-motto", { attrs: { role: "status" } });
  const pickList = el("div", "lx-picks", { attrs: { role: "radiogroup", "aria-label": text.chooseClass } }, ...picks.map((p) => p.el));
  pickList.onkeydown = (e) => {
    const step = ({ ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 } as Record<string, number>)[e.key];
    if (!step) return;
    e.preventDefault();
    pick(((classId - 1 + step + CLASS_IDS.length) % CLASS_IDS.length) + 1);
    picks[classId - 1]!.el.focus();
  };
  const genders = (
    [
      [1, text.male],
      [2, text.female],
    ] as const
  ).map(([id, label]) => ({
    id,
    el: el(
      "button",
      "lx-choice",
      {
        type: "button",
        onclick: () => {
          gender = id;
          draw();
        },
        attrs: { role: "radio" },
      },
      label,
    ),
  }));
  const figure = figures.make(text.figure, true);
  const stepper = (label: string, less: string, more: string, change: (by: number) => void, isStat: boolean) => {
    const value = el("output");
    const stepButton = (className: string, title: string, by: number): HTMLButtonElement =>
      el("button", `lx-step ${className}`, { type: "button", title, onclick: () => change(by), attrs: { "aria-label": title } });
    const down = stepButton(isStat ? "is-minus" : "is-left", formatArgs(less, label), -1);
    const up = stepButton(isStat ? "is-plus" : "is-right", formatArgs(more, label), 1);
    return {
      value,
      down,
      up,
      row: el(
        "div",
        "lx-stepper",
        {},
        isStat ? el("button", "lx-about", { type: "button" }, label) : el("span", "", {}, label),
        down,
        value,
        up,
      ),
    };
  };
  const lookRows = (Object.keys(LOOK_PARTS) as LookPart[]).map((part) => {
    const max = LOOK_PARTS[part];
    return {
      part,
      max,
      ...stepper(
        text[part],
        text.previous,
        text.next,
        (by) => {
          look[part] = ((look[part] - 1 + by + max) % max) + 1;
          draw();
        },
        false,
      ),
    };
  });
  const statRows = STAT_KEYS.map((key, i) =>
    stepper(
      text[key],
      text.less,
      text.more,
      (by) => {
        if (by > 0 ? left() > 0 : points[i]! > 0) points[i]! += by;
        draw();
      },
      true,
    ),
  );
  const tip = attributeTip(
    statRows.map((r) => r.row),
    (i) => attributeLines(i, text[STAT_KEYS[i]!], classId),
  );
  const pointsLeft = el("output", "lx-points");
  const setup = el("section", "lx-panel lx-setup");
  const tabs = (
    [
      ["look", text.appearance],
      ["stats", text.stats],
    ] as const
  ).map(([name, label]) => ({ name, el: el("button", "lx-choice", { type: "button", onclick: () => showTab(name) }, label) }));
  const showTab = (name: string): void => {
    setup.dataset.tab = name;
    for (const tab of tabs) tab.el.setAttribute("aria-pressed", String(tab.name === name));
  };
  setup.append(
    el("div", "lx-choices lx-tabs", {}, ...tabs.map((t) => t.el)),
    el("div", "lx-look", {}, el("h2", "", {}, text.appearance), ...lookRows.map((r) => r.row)),
    el("div", "lx-stats", {}, el("h2", "", {}, text.stats, el("span", "lx-left", {}, `${text.pointsLeft} `, pointsLeft)), ...statRows.map((r) => r.row)),
  );
  showTab("look");
  const nameInput = el("input", "lx-input", {
    name: "character",
    maxLength: 17,
    autocomplete: "off",
    spellcheck: false,
    placeholder: text.nameHint,
    attrs: { autocapitalize: "none" },
  });
  const error = errorLine();
  const create = el("button", "lx-btn is-main", { type: "submit" }, text.create);
  let shown = "";

  function draw(): void {
    const stats = baseStats();
    for (const { id, el: b } of picks) {
      b.setAttribute("aria-checked", String(id === classId));
      b.tabIndex = id === classId ? 0 : -1;
    }
    for (const { id, el: b } of genders) b.setAttribute("aria-checked", String(id === gender));
    setText(className, classNames[classId]!);
    setText(motto, text[`class${classId}` as "class1"]);
    for (const { part, max, value } of lookRows) setText(value, pair(String(look[part]), String(max)));
    statRows.forEach(({ value, down, up }, i) => {
      setText(value, String((stats[i] ?? 0) + points[i]!));
      value.classList.toggle("is-raised", points[i]! > 0);
      down.disabled = points[i] === 0;
      up.disabled = left() === 0;
    });
    setText(pointsLeft, String(left()));
    tip.draw();
    const wanted = lookOf({ classId, gender, ...look, equip: classBase(classId, classInfo).startEquip });
    const key = JSON.stringify(wanted);
    if (key !== shown) figure.show(wanted);
    shown = key;
  }

  const form = el(
    "form",
    "lx-page lx-camp lx-create",
    { noValidate: true },
    plate(text.createTitle),
    el(
      "section",
      "lx-panel lx-class",
      {},
      pickList,
      el("div", "lx-about", {}, className, motto),
      el("div", "lx-choices", { attrs: { role: "radiogroup", "aria-label": text.gender } }, ...genders.map((g) => g.el)),
    ),
    figure.el,
    setup,
    error,
    el(
      "div",
      "lx-bar",
      {},
      button(text.back, "", () => emit({ t: "back" })),
      el("label", "lx-name", {}, el("span", "", {}, text.name), nameInput),
      create,
    ),
    tip.el,
  );

  const nameIssue = (name: string, fitsName: (text: string, max: number) => boolean): "nameMissing" | "nameTooLong" | "nameBadChar" | null =>
    name.length === 0
      ? "nameMissing"
      : name.length > 17 || !fitsBytes(name, 19)
        ? "nameTooLong"
        : !/^[\p{L}\p{Nd}]+$/u.test(name) || !fitsName(name, 19)
          ? "nameBadChar"
          : null;

  form.onsubmit = (e) => {
    e.preventDefault();
    if (create.disabled) return;
    const name = nameInput.value.trim();
    const issue = nameIssue(name, fits);
    setText(error, issue ? text[issue] : left() > 0 ? formatArgs(text.pointsRemain, left()) : "");
    if (issue) nameInput.focus();
    else if (left() > 0) showTab("stats");
    if (error.textContent) return;
    create.disabled = true;
    setText(create, text.creating);
    emit({ t: "createChar", name, classId, stats: baseStats().map((s, i) => s + points[i]!), gender, ...look });
  };

  return {
    el: el("main", "lx-layer", {}, form),
    update(state) {
      create.disabled = false;
      setText(create, text.create);
      setText(error, state.error ?? "");
      draw();
    },
    close() {
      figure.close();
      tip.close();
      shown = "";
    },
  };
}
