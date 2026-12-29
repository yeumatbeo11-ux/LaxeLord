import { button, el } from "../../ui/dom.js";
import type { WorldContext, WorldTexts } from "./context.js";
import type { QuestDef } from "./data.js";
import type { MarkerState, QuestRow, WorldNpc } from "./model.js";
import { bookIcon, goalList, monsterLevels, monsterWarning, questLevelLabel, rewardsBox, richText } from "./rich-text.js";
import { worldText } from "./texts.js";
import { WorldWindow } from "./window.js";

type TextKey = Parameters<typeof worldText>[0];

export const SERVICE_LABEL: Record<string, TextKey> = {
  shop: "trade",
  travel: "travel",
  skills: "learnSkills",
  storage: "openStorage",
  enhance: "enhance",
  craft: "craft",
  market: "searchMarket",
  mount: "lostMount",
  post: "letters",
};

export const STATE_LABEL: Record<MarkerState, TextKey> = { ready: "complete", available: "stateNew", progress: "inProgress", soon: "soon" };

const REPLY_TIMEOUT_MS = 4e3;

export class Dialogue {
  c: Pick<WorldContext, "model" | "act" | "texts" | "resets" | "monsterLevel" | "itemIcon">;
  onClose: () => void;
  window: WorldWindow;
  npc: WorldNpc | null = null;
  page: { quest: QuestDef } | null = null;
  texts: WorldTexts | null = null;
  choice: number | undefined;
  following = 0;
  waiting = 0;

  constructor(c: Dialogue["c"], onClose: () => void) {
    this.c = c;
    this.onClose = onClose;
    this.window = new WorldWindow("lw-dialogue", "", () => this.onClose());
  }

  get isOpen(): boolean {
    return this.window.isOpen;
  }

  open(npc: WorldNpc): void {
    this.npc = npc;
    this.page = null;
    this.following = 0;
    const info = this.c.model.data.npc(npc.templateId);
    this.window.setTitle(info?.name ?? worldText("villager"));
    this.window.el.hidden = false;
    const ready = this.rows().filter((row) => row.state === "ready");
    if (ready.length === 1) this.page = { quest: ready[0]!.quest };
    this.render();
    if (!this.texts) {
      this.c.texts().then(
        (texts) => {
          this.texts = texts;
          if (this.isOpen) this.render();
        },
        () => {
          this.texts = { story: {}, greet: {} };
          if (this.isOpen) this.render();
        },
      );
    }
  }

  close(): void {
    this.window.el.hidden = true;
    this.npc = null;
    this.page = null;
    this.stopWaiting();
  }

  back(): boolean {
    if (!this.page || !this.isOpen) return false;
    this.page = null;
    this.render();
    return true;
  }

  handedIn(quest: QuestDef): void {
    this.stopWaiting();
    this.page = null;
    this.following = quest.next ?? 0;
  }

  accepted(): void {
    this.stopWaiting();
    this.page = null;
    this.changed();
  }

  failed(): void {
    this.stopWaiting();
    if (this.isOpen) this.render();
  }

  changed(): void {
    if (!this.isOpen || !this.npc) return;
    if (this.following) {
      const next = this.rows().find((row) => row.quest.id === this.following && row.state === "available");
      if (next) {
        this.page = { quest: next.quest };
        this.following = 0;
      }
    }
    this.render();
  }

  rows(): QuestRow[] {
    return this.npc ? this.c.model.questsOf(this.npc.templateId) : [];
  }

  render(): void {
    const { body, foot, el: root } = this.window;
    const scroll = body.scrollTop;
    const before = root.dataset.page;
    const row = this.page && this.rows().find((r) => r.quest.id === this.page!.quest.id);
    root.dataset.page = row ? `quest-${row.quest.id}-${row.state}` : "list";
    if (root.dataset.page !== before) this.choice = undefined;
    body.replaceChildren();
    foot.replaceChildren();
    if (row) this.questPage(row);
    else {
      this.page = null;
      this.listPage();
    }
    body.scrollTop = root.dataset.page === before ? scroll : 0;
    if (this.waiting) for (const b of foot.querySelectorAll("button")) b.disabled = true;
  }

  listPage(): void {
    const { model } = this.c;
    const { body } = this.window;
    const npcId = this.npc!.templateId;
    const npc = model.data.npc(npcId);
    if (npc?.title) body.append(el("p", "lw-npc-title", {}, npc.title));
    const greeting = this.texts ? model.greeting(this.texts.greet[npcId] ?? [], npcId) : "";
    body.append(this.texts ? richText(this.c, greeting || worldText("hello")) : el("p", "lw-loading", {}, "..."));
    const choices = el("div", "lw-choices");
    const rows = this.rows().filter((r) => r.state !== "soon");
    for (const row of rows.slice(0, 8)) {
      choices.append(
        el(
          "button",
          `lw-choice is-${row.state}`,
          {
            type: "button",
            onclick: () => {
              this.page = { quest: row.quest };
              this.render();
            },
          },
          bookIcon(row.state),
          el("span", "", {}, row.quest.title),
          el(
            "small",
            "",
            {},
            row.state === "available" && monsterLevels(this.c, row.quest)
              ? `${worldText(STATE_LABEL[row.state])} \xB7 ${worldText("level", { level: monsterLevels(this.c, row.quest)!.text })}`
              : worldText(STATE_LABEL[row.state]),
          ),
        ),
      );
    }
    const trainer = model.otherTrainer(npcId);
    if (trainer) body.append(el("p", "lw-soon", {}, worldText("otherTrainer", { name: trainer.name, title: trainer.title })));
    for (const service of (npc?.services ?? []).filter((s) => s !== "skills" || !trainer)) {
      choices.append(
        el(
          "button",
          "lw-choice is-service",
          { type: "button", onclick: () => this.c.act.service(service), attrs: { "data-service": service } },
          el("i", `lw-service is-${service}`, { attrs: { "aria-hidden": "true" } }),
          el("span", "", {}, worldText(SERVICE_LABEL[service]!)),
        ),
      );
    }
    if (!trainer && npc?.services?.includes("skills")) {
      for (const { kind, label } of this.c.resets()) {
        choices.append(
          el(
            "button",
            "lw-choice is-service",
            { type: "button", onclick: () => this.c.act.reset(kind), attrs: { "data-service": `reset-${kind}` } },
            el("i", "lw-service is-reset", { attrs: { "aria-hidden": "true" } }),
            el("span", "", {}, label),
          ),
        );
      }
    }
    const soon = this.rows().find((r) => r.state === "soon");
    if (soon) body.append(el("p", "lw-soon", {}, worldText("comeBack", { level: soon.quest.level })));
    body.append(choices);
  }

  questPage({ quest, state, here }: QuestRow): void {
    const { c } = this;
    const { body, foot } = this.window;
    const story = this.texts?.story[quest.id];
    const npcId = this.npc!.templateId;
    body.append(el("h3", "lw-quest-title", {}, bookIcon(state), el("span", "", {}, quest.title), el("small", "", {}, questLevelLabel(c, quest))));
    const [offer, progress, notDone, complete] = story ?? ["", "", "", ""];
    const page = state === "available" ? offer : state === "ready" ? complete : (here && notDone) || progress;
    body.append(this.texts ? richText(c, page || quest.goal) : el("p", "lw-loading", {}, "..."));
    if (state !== "ready" && quest.goal) {
      body.append(
        el(
          "div",
          "lw-goal",
          {},
          el("h3", "", {}, worldText("objective")),
          richText(c, quest.goal),
          monsterWarning(c, quest),
          state === "progress" && goalList(c, quest),
        ),
      );
    }
    if (state === "progress" && !here) {
      const end = c.model.data.npc(quest.end);
      const endMap = c.model.npcMap(quest.end);
      if (end) {
        body.append(
          el(
            "p",
            "lw-soon",
            {},
            endMap ? worldText("waitingOnMap", { npc: end.name, map: c.model.mapName(endMap) }) : worldText("waiting", { npc: end.name }),
          ),
        );
      }
    }
    const picks = state === "ready" && quest.reward.pick;
    let completeButton: HTMLButtonElement | undefined;
    const rewards =
      state !== "progress" &&
      rewardsBox(
        c,
        quest,
        picks
          ? (choice) => {
              this.choice = choice;
              if (completeButton && !this.waiting) completeButton.disabled = false;
            }
          : undefined,
        this.choice,
      );
    if (rewards) body.append(rewards);
    const back = button(worldText("back"), "", () => this.back());
    if (state === "available") {
      const full = c.model.active.size >= 25;
      const accept = button(worldText("accept"), "is-main", () => {
        this.wait();
        c.act.accept(quest, npcId);
      });
      accept.disabled = full;
      if (full) foot.append(el("p", "lx-error", {}, worldText("logFull", { max: 25 })));
      foot.append(accept, back);
    } else if (state === "ready") {
      completeButton = button(worldText("complete"), "is-main", () => {
        this.wait();
        c.act.complete(quest, npcId, this.choice);
      });
      completeButton.disabled = !!picks && this.choice === undefined;
      foot.append(completeButton, back);
    } else foot.append(back);
  }

  wait(): void {
    this.stopWaiting();
    this.waiting = window.setTimeout(() => this.failed(), REPLY_TIMEOUT_MS);
    for (const b of this.window.foot.querySelectorAll("button")) b.disabled = true;
  }

  stopWaiting(): void {
    window.clearTimeout(this.waiting);
    this.waiting = 0;
  }
}
