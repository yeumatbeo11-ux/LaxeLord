import { number, pair } from "../../i18n/i18n.js";
import { el } from "../../ui/dom.js";
import { QuestWhat } from "./data.js";
import type { QuestDef } from "./data.js";
import type { WorldContext } from "./context.js";
import type { MarkerState } from "./model.js";
import { worldText } from "./texts.js";

export interface RichPiece {
  text: string;
  color?: string;
}

export function parseRichText(text: string, who: { name: string; className: string }): RichPiece[][] {
  const lines: RichPiece[][] = [[]];
  let color: string | undefined;
  for (const part of text.split(/(<BR>|<\/?C(?:0x[0-9a-f]+)?>|<USERNAME>|<CLASS>)/i)) {
    if (!part) continue;
    const tag = part.toUpperCase();
    if (tag === "<BR>") lines.push([]);
    else if (tag.startsWith("<C0X")) color = `#${part.slice(6, 12).toLowerCase()}`;
    else if (tag === "</C>" || tag === "<C>") color = undefined;
    else
      lines.at(-1)!.push({
        text: tag === "<USERNAME>" ? who.name : tag === "<CLASS>" ? who.className : part.replace(/\s+/g, " "),
        ...(color && { color }),
      });
  }
  return lines;
}

export const returnLine = (quest: QuestDef, npc: string = worldText("theClient")): string =>
  worldText(quest.start === quest.end ? "returnTo" : "goTo", { npc });

export const doneLine = (quest: QuestDef, npc: string | undefined): string =>
  quest.start === quest.end || quest.what ? returnLine(quest, npc) : quest.goal;

export const BOOK_SPRITE = {
  url: "/ui/book.webp",
  size: 144,
  frames: 12,
  rows: ["ready", "available", "progress", "soon"],
  msPerFrame: 140,
};

export const speakerOf = (c: Pick<WorldContext, "model">): { name: string; className: string } => ({
  name: c.model.self.name,
  className: c.model.data.classes[c.model.self.classId] ?? "",
});

export function richText(c: Pick<WorldContext, "model">, text: string, className = ""): HTMLDivElement {
  const box = el("div", `lw-text ${className}`.trim());
  for (const line of parseRichText(text, speakerOf(c))) {
    const p = el("p");
    for (const piece of line) {
      if (!piece.color) {
        p.append(piece.text);
        continue;
      }
      const span = el("span", "", {}, piece.text);
      span.style.color = readableColor(piece.color);
      p.append(span);
    }
    if (!line.length) p.className = "is-gap";
    box.append(p);
  }
  return box;
}

export const plainText = (c: Pick<WorldContext, "model">, text: string): string =>
  parseRichText(text, speakerOf(c))
    .map((line) => line.map((piece) => piece.text).join(""))
    .join(" ")
    .trim();

export function readableColor(hex: string): string {
  let rgb = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  if (rgb.some((v) => !Number.isFinite(v))) return "inherit";
  const light = (0.299 * rgb[0]! + 0.587 * rgb[1]! + 0.114 * rgb[2]!) / 255;
  if (light < 0.55) rgb = rgb.map((v) => Math.round(v + (((255 - v) * (0.55 - light)) / 0.55) * 0.9));
  return `rgb(${rgb.join(" ")})`;
}

export function monsterLevels(c: Pick<WorldContext, "model" | "monsterLevel">, quest: QuestDef): { text: string; need: number } | null {
  const { hunted } = c.model.data;
  const levels: number[] = [];
  if (quest.what === QuestWhat.tame) return null;
  let need = 0;
  for (const ids of [
    ...(quest.need ?? []).filter(([, count]) => count > 0).map(([id]) => hunted(quest.what ?? 0, id)),
    ...(quest.bring ?? []).map(([id]) => hunted(QuestWhat.collect, id)),
  ]) {
    const found = ids.flatMap((id) => c.monsterLevel(id) ?? []);
    if (found.length) {
      levels.push(...found);
      need = Math.max(need, Math.min(...found));
    }
  }
  if (!levels.length) return null;
  const low = Math.min(...levels);
  const high = Math.max(...levels);
  return { text: low === high ? number(low) : `${number(low)}\u2013${number(high)}`, need };
}

export const questLevelText = (c: Pick<WorldContext, "model" | "monsterLevel">, quest: QuestDef): string =>
  monsterLevels(c, quest)?.text ?? number(Math.max(1, quest.level));

export const questLevelLabel = (c: Pick<WorldContext, "model" | "monsterLevel">, quest: QuestDef): string =>
  quest.level <= 1 && monsterLevels(c, quest) ? "" : worldText("level", { level: Math.max(1, quest.level) });

export function monsterWarning(c: Pick<WorldContext, "model" | "monsterLevel">, quest: QuestDef): HTMLParagraphElement | null {
  const levels = monsterLevels(c, quest);
  if (!levels) return null;
  const gap = levels.need - c.model.self.level;
  return el(
    "p",
    `lw-monsters ${gap >= 5 ? "is-deadly" : gap >= 2 ? "is-hard" : "is-fair"}`,
    {},
    worldText(gap >= 5 ? "monstersDeadly" : gap >= 2 ? "monstersHard" : "monstersLevel", { level: levels.text }),
  );
}

export function bookIcon(state: MarkerState | string): HTMLElement {
  const icon = el("i", "lw-book", { attrs: { "aria-hidden": "true" } });
  icon.style.setProperty("--row", String(BOOK_SPRITE.rows.indexOf(state)));
  return icon;
}

export function rewardItem(c: Pick<WorldContext, "model" | "itemIcon">, itemId: number, count: number): HTMLSpanElement {
  const icon = el("i", "lw-item-icon", { attrs: { "aria-hidden": "true" } });
  const picture = c.itemIcon(itemId);
  if (picture) {
    Object.assign(icon.style, {
      backgroundImage: `url("${picture.url}")`,
      backgroundPosition: `${(-picture.x * 32) / picture.size}px ${(-picture.y * 32) / picture.size}px`,
    });
    ((node: HTMLElement, sheet: { url: string; size: number }) => {
      const image = new Image();
      image.onload = () => {
        node.style.backgroundSize = `${(image.naturalWidth * 32) / sheet.size}px auto`;
      };
      image.src = sheet.url;
    })(icon, picture);
  }
  return el("span", "lw-item", {}, icon, el("span", "", {}, c.model.data.itemName(itemId), count > 1 && el("b", "", {}, ` \xD7${count}`)));
}

export function boldIn(key: Parameters<typeof worldText>[0], slot: string, value: string): (string | HTMLElement)[] {
  return worldText(key)
    .split(`{${slot}}`)
    .flatMap((part, i) => (i ? [el("b", "", {}, value), part] : [part]))
    .filter((part) => part !== "");
}

export function rewardsBox(
  c: Pick<WorldContext, "model" | "itemIcon">,
  quest: QuestDef,
  choose?: (index: number) => void,
  chosen?: number,
): HTMLDivElement | null {
  const { exp, money, items = [], pick = [], pickStep = 1, promotes } = quest.reward;
  if (!exp && !money && !items.length && !pick.length && !promotes) return null;
  const box = el("div", "lw-rewards", {}, el("h3", "", {}, worldText("rewards")));
  const line = el("div", "lw-reward-line");
  if (exp) line.append(el("span", "is-exp", {}, ...boldIn("experience", "n", number(exp))));
  if (money) line.append(el("span", "is-gold", {}, el("i", "lw-coin", { attrs: { "aria-hidden": "true" } }), ...boldIn("gold", "n", number(money))));
  if (promotes) {
    line.append(
      el("span", "is-class", {}, ...boldIn("promotion", "class", c.model.data.classes[c.model.self.classId + 8] || worldText("nextClass"))),
    );
  }
  if (line.childElementCount) box.append(line);
  if (items.length) box.append(el("div", "lw-items", {}, ...items.map(([id, count]) => rewardItem(c, id, count))));
  if (pick.length) {
    box.append(el("p", "lw-pick-hint", {}, worldText(choose ? "chooseOne" : "oneOfThese")));
    const list = el("div", "lw-items", { attrs: choose ? { role: "radiogroup", "aria-label": worldText("chooseReward") } : {} });
    pick.forEach(([id, count], i) => {
      const item = rewardItem(c, id, count);
      if (!choose) {
        list.append(item);
        return;
      }
      const option = el("button", "lw-pick", { type: "button", attrs: { role: "radio", "aria-checked": String(i * pickStep === chosen) } }, item);
      option.onclick = () => {
        for (const other of list.children) other.setAttribute("aria-checked", String(other === option));
        choose(i * pickStep);
      };
      list.append(option);
    });
    box.append(list);
  }
  return box;
}

export function goalList(c: Pick<WorldContext, "model">, quest: QuestDef): HTMLUListElement | null {
  const goals = c.model.goals(quest);
  return goals.length
    ? el(
        "ul",
        "lw-goals",
        {},
        ...goals.map((goal) => {
          const li = el(
            "li",
            goal.have >= goal.need ? "is-done" : "",
            {},
            el("span", "", {}, plainText(c, goal.label)),
            el("b", "", {}, pair(String(goal.have), String(goal.need), "/")),
          );
          li.style.setProperty("--f", String(goal.have / goal.need));
          return li;
        }),
      )
    : null;
}
