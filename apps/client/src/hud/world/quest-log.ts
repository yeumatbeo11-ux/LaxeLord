import { button, el } from "../../ui/dom.js";
import type { WorldContext, WorldTexts } from "./context.js";
import type { QuestDef } from "./data.js";
import { bookIcon, goalList, monsterLevels, monsterWarning, questLevelLabel, questLevelText, rewardsBox, richText } from "./rich-text.js";
import { worldText } from "./texts.js";
import type { QuestTracker } from "./tracker.js";
import { WorldWindow } from "./window.js";

type LogContext = Pick<WorldContext, "model" | "act" | "guiding" | "texts" | "monsterLevel" | "itemIcon">;

export const questState = (c: Pick<WorldContext, "model">, quest: QuestDef): "ready" | "progress" =>
  c.model.done(quest) ? "ready" : "progress";

export const activeQuests = (c: Pick<WorldContext, "model" | "monsterLevel">): QuestDef[] =>
  [...c.model.active.keys()]
    .flatMap((id) => c.model.data.quests.get(id) ?? [])
    .sort(
      (a, b) =>
        Number(c.model.done(b)) - Number(c.model.done(a)) ||
        (monsterLevels(c, a)?.need ?? a.level) - (monsterLevels(c, b)?.need ?? b.level),
    );

export class QuestLog {
  c: LogContext;
  tracker: QuestTracker;
  showOnMap: (quest: QuestDef) => void;
  window: WorldWindow;
  selected = 0;
  asking = false;
  texts: WorldTexts | null = null;

  constructor(c: LogContext, tracker: QuestTracker, onClose: () => void, showOnMap: (quest: QuestDef) => void) {
    this.c = c;
    this.tracker = tracker;
    this.showOnMap = showOnMap;
    this.window = new WorldWindow("lw-log", worldText("questLog"), onClose);
  }

  open(questId?: number): void {
    if (questId) this.selected = questId;
    this.asking = false;
    this.window.el.hidden = false;
    this.render();
    if (!this.texts) {
      this.c.texts().then(
        (texts) => {
          this.texts = texts;
          this.changed();
        },
        () => undefined,
      );
    }
  }

  close(): void {
    this.window.el.hidden = true;
  }

  changed(): void {
    if (this.window.isOpen) this.render();
  }

  render(): void {
    const { c } = this;
    const { body, foot } = this.window;
    const quests = activeQuests(c);
    const list = el("nav", "lw-log-list");
    const scroll = body.querySelector(".lw-log-list")?.scrollTop ?? 0;
    foot.replaceChildren();
    if (!quests.length) {
      body.replaceChildren(
        el("p", "lw-empty", {}, bookIcon("available"), worldText("noQuests")),
        el("p", "lw-count", {}, worldText("questsDone", { n: c.model.completed.size })),
      );
      return;
    }
    const quest = quests.find((q) => q.id === this.selected) ?? quests[0]!;
    this.selected = quest.id;
    list.append(
      el("p", "lw-count", {}, worldText("countOf", { n: quests.length, max: 25 }), ` \xB7 ${worldText("questsDone", { n: c.model.completed.size })}`),
    );
    for (const q of quests) {
      list.append(
        el(
          "button",
          "lw-choice",
          {
            type: "button",
            onclick: () => {
              this.selected = q.id;
              this.asking = false;
              this.render();
            },
            attrs: { "aria-current": String(q === quest) },
          },
          bookIcon(questState(c, q)),
          el("span", "", {}, q.title),
          el("small", "", {}, questLevelText(c, q)),
        ),
      );
    }
    const end = c.model.data.npc(quest.end);
    const endMap = c.model.npcMap(quest.end);
    const done = c.model.done(quest);
    const page = el(
      "article",
      "lw-log-page",
      {},
      el("h3", "lw-quest-title", {}, bookIcon(questState(c, quest)), el("span", "", {}, quest.title), el("small", "", {}, questLevelLabel(c, quest))),
      el("div", "lw-goal", {}, richText(c, quest.goal), monsterWarning(c, quest), goalList(c, quest)),
      end &&
        el(
          "p",
          done ? "lw-return is-done" : "lw-return",
          {},
          worldText(quest.start === quest.end ? (done ? "doneReturn" : "thenReturn") : done ? "doneGo" : "thenGo", {
            npc: endMap ? worldText("npcOnMap", { npc: end.name, map: c.model.mapName(endMap) }) : end.name,
          }),
        ),
    );
    const story = this.texts?.story[quest.id]?.[0];
    if (story) page.append(richText(c, story, "is-story"));
    page.append(rewardsBox(c, quest) ?? "");
    body.replaceChildren(list, page);
    list.scrollTop = scroll;
    if (this.asking) {
      foot.append(
        el("p", "lw-ask", {}, worldText("giveUpAsk", { quest: quest.title })),
        button(worldText("giveUp"), "is-danger", () => {
          this.asking = false;
          c.act.abandon(quest);
          this.render();
        }),
        button(worldText("keepIt"), "", () => {
          this.asking = false;
          this.render();
        }),
      );
      return;
    }
    const followed = c.guiding.quest === quest;
    foot.append(
      button(worldText(followed ? "stopFollowing" : "follow"), "", () => {
        if (!followed) this.tracker.show(quest.id);
        c.guiding.follow(followed ? 0 : quest.id);
      }),
      button(this.tracker.isTracked(quest.id) ? worldText("hideFromList") : worldText("showInList"), "", () => {
        this.tracker.toggle(quest.id);
        this.render();
      }),
    );
    if (c.guiding.of(quest)) {
      foot.append(
        button(worldText("showOnMap"), "", () => this.showOnMap(quest)),
        button(worldText(c.guiding.running === quest.id ? "runStop" : "run"), "", () => {
          this.close();
          c.guiding.run(quest.id);
        }),
      );
    }
    foot.append(
      button(worldText("abandon"), "is-danger", () => {
        this.asking = true;
        this.render();
      }),
    );
  }
}
