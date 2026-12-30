import { pair } from "../../i18n/i18n.js";
import { el, setText } from "../../ui/dom.js";
import type { WorldContext } from "./context.js";
import type { QuestDef } from "./data.js";
import { ARROW_PICTURE } from "./minimap.js";
import { activeQuests } from "./quest-log.js";
import { doneLine, plainText } from "./rich-text.js";
import { worldText } from "./texts.js";

export class QuestTracker {
  c: Pick<WorldContext, "model" | "guiding" | "monsterLevel">;
  openLog: () => void;
  el = el("div", "lw-tracker", { attrs: { "aria-label": worldText("quests") } });
  hidden = new Set<number>();
  moved: number[] = [];
  way = el("em");
  arrow = el("i", "lw-way-arrow", { attrs: { "aria-hidden": "true" } });
  wayLine = el("span", "lw-way", {}, this.arrow, this.way);
  turned = NaN;

  constructor(c: QuestTracker["c"], openLog: () => void) {
    this.c = c;
    this.openLog = openLog;
    this.arrow.style.backgroundImage = `url("${ARROW_PICTURE}")`;
  }

  isTracked(questId: number): boolean {
    return !this.hidden.has(questId);
  }

  toggle(questId: number): void {
    if (!this.hidden.delete(questId)) this.hidden.add(questId);
    this.render();
  }

  show(questId: number): void {
    this.hidden.delete(questId);
  }

  progressed(questId: number): void {
    const at = this.moved.indexOf(questId);
    if (at >= 0) this.moved.splice(at, 1);
    this.moved.unshift(questId);
  }

  shown(): QuestDef[] {
    const recent = (quest: QuestDef): number => {
      const at = this.moved.indexOf(quest.id);
      return at < 0 ? 99 : at;
    };
    const { last } = this.c.guiding;
    return activeQuests(this.c)
      .filter((quest) => this.isTracked(quest.id))
      .sort(
        (a, b) =>
          Number(b.id === last) - Number(a.id === last) ||
          Number(this.c.model.done(b)) - Number(this.c.model.done(a)) ||
          recent(a) - recent(b),
      );
  }

  room(): { full: number; names: number } {
    const height = this.el.parentElement?.clientHeight || 1080;
    const low = height <= 480;
    if (this.el.closest(".is-touch")) return { full: low ? 1 : 2, names: 0 };
    return low ? { full: 1, names: 0 } : { full: 4, names: Math.max(0, Math.min(8, Math.floor((height - 640) / 26))) };
  }

  render(): void {
    const { c } = this;
    const count = c.model.active.size;
    const followed = c.guiding.quest;
    this.el.replaceChildren(
      el(
        "button",
        "lw-tracker-head",
        { type: "button", onclick: () => this.openLog(), title: worldText("questLogKey") },
        worldText("quests"),
        el("small", "", {}, count ? `${count}` : worldText("none")),
      ),
    );
    const { full, names } = this.room();
    const quests = this.shown();
    for (const quest of quests.slice(0, full)) {
      const done = c.model.done(quest);
      const goals = c.model.goals(quest);
      const endName = c.model.data.npc(quest.end)?.name;
      const isFollowed = quest === followed;
      const row = el(
        "button",
        `lw-track${done ? " is-done" : ""}${isFollowed ? " is-followed" : ""}`,
        {
          type: "button",
          title: worldText(isFollowed ? "stopFollowing" : "followThis"),
          onclick: () => c.guiding.follow(isFollowed ? 0 : quest.id),
          attrs: { "aria-pressed": String(isFollowed) },
        },
        el("strong", "", {}, quest.title),
      );
      if (done) row.append(el("span", "", {}, plainText(c, doneLine(quest, endName))));
      else {
        for (const goal of goals.filter((g) => g.have < g.need)) {
          row.append(el("span", "", {}, `${plainText(c, goal.label)} `, el("b", "", {}, pair(String(goal.have), String(goal.need), "/"))));
        }
      }
      if (!done && !goals.length) row.append(el("span", "", {}, plainText(c, quest.goal)));
      if (isFollowed) row.append(this.wayLine);
      this.el.append(row);
      if (isFollowed && c.guiding.guide) {
        const running = c.guiding.running === quest.id;
        this.el.append(
          el(
            "button",
            "lw-track is-short is-run",
            { type: "button", onclick: () => c.guiding.run(quest.id), attrs: { "aria-pressed": String(running) } },
            el("strong", "", {}, worldText(running ? "runStop" : "run")),
          ),
        );
      }
    }
    for (const quest of quests.slice(full, full + names)) {
      this.el.append(
        el(
          "button",
          `lw-track is-short${c.model.done(quest) ? " is-done" : ""}`,
          { type: "button", title: worldText("followThis"), onclick: () => c.guiding.follow(quest.id) },
          el("strong", "", {}, quest.title),
        ),
      );
    }
    const more = count - Math.min(quests.length, full + names);
    if (more > 0) {
      this.el.append(
        el("button", "lw-track is-more", { type: "button", onclick: () => this.openLog() }, el("strong", "", {}, `+${more} \xB7 ${worldText("questLog")}`)),
      );
    }
    this.wayText();
  }

  wayText(): void {
    const { guide } = this.c.guiding;
    const hint = guide ? this.c.guiding.hint() : "";
    setText(this.way, hint);
    this.wayLine.hidden = !hint;
  }

  turn(cameraYaw: number): void {
    const { bearing } = this.c.guiding;
    const hide = !bearing || bearing.there;
    if (this.arrow.hidden !== hide) this.arrow.hidden = hide;
    if (hide) return;
    const degrees = Math.round(((cameraYaw - bearing.angle) * 180) / Math.PI);
    if (degrees !== this.turned) {
      this.turned = degrees;
      this.arrow.style.rotate = `${degrees}deg`;
    }
  }
}
