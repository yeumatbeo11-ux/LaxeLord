import { el, setText } from "../../ui/dom.js";
import { formatArgs } from "../../i18n/i18n.js";
import { ListDrawer, nameForm } from "../../hud/parts.js";
import { enemies, enemyText } from "./enemies.js";
import type { Row, RowHelpers, SocialContext } from "./social-context.js";

export interface EnemiesLent extends RowHelpers {
  rows(rows: Row[]): Node[];
}

export class EnemiesPage {
  ctx: SocialContext;
  lent: EnemiesLent;
  #showEnemies = false;
  #choices: HTMLButtonElement[];
  #choice: HTMLDivElement;
  #friendsPart: HTMLDivElement;
  #enemiesPart: HTMLDivElement;
  #hint = el("p", "en-hint");
  #list = new ListDrawer(el("div", "sx-list"));

  constructor(ctx: SocialContext, lent: EnemiesLent, friendsParts: Node[]) {
    this.ctx = ctx;
    this.lent = lent;
    const { text } = ctx.model;
    this.#choices = [text.friends, enemyText("tab")].map((label, index) =>
      el(
        "button",
        "lx-choice",
        {
          type: "button",
          onclick: () => {
            this.#showEnemies = index === 1;
            ctx.redraw();
          },
          attrs: { role: "radio" },
        },
        label,
      ),
    );
    this.#choice = el("div", "en-choice", { hidden: true, attrs: { role: "radiogroup", "aria-label": text.friends } }, ...this.#choices);
    this.#friendsPart = el("div", "en-part", {}, ...friendsParts);
    this.#enemiesPart = el(
      "div",
      "en-part",
      { hidden: true },
      nameForm(text.name, text.add, 19, (name) => enemies.add(name)),
      this.#hint,
      this.#list.el,
    );
  }

  get parts(): HTMLElement[] {
    return [this.#choice, this.#friendsPart, this.#enemiesPart];
  }

  draw(): void {
    const { model } = this.ctx;
    const { text } = model;
    const on = enemies.on;
    const showing = on && this.#showEnemies;
    this.#choice.hidden = !on;
    this.#friendsPart.hidden = showing;
    this.#enemiesPart.hidden = !showing;
    this.#choices.forEach((button, index) => button.setAttribute("aria-checked", String((index === 1) === showing)));
    if (!showing) return;
    setText(this.#hint, enemyText(this.#hint.closest(".is-touch") ? "hintTouch" : "hint"));
    const rows: Row[] = [...enemies.list]
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((enemy) => {
        const found = model.find(enemy.name);
        const near = found?.objectId !== undefined;
        const off = enemy.mapId === 0 && !near;
        return {
          id: `e${enemy.key}`,
          name: enemy.name,
          classId: found?.classId ?? enemy.classId,
          off,
          meta: [
            formatArgs(text.level, found?.level ?? enemy.level),
            ...(off || enemy.mapId === 0 ? [] : [this.lent.place(enemy.mapId)]),
          ].join(" \xB7 "),
          actions: [
            this.lent.whisper(enemy.name),
            [text.invite, () => void model.act("invite", enemy.name)],
            [enemyText("remove"), () => enemies.remove(enemy), true],
          ],
        };
      });
    this.#list.draw(this.lent.key(rows), () =>
      rows.length > 0 ? this.lent.rows(rows) : [el("p", "sx-empty", {}, enemyText("empty"))],
    );
  }
}
