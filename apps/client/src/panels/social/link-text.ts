import type { LinkedItem } from "./item-links.js";

export interface LinkSpan {
  at: number;
  length: number;
  item: LinkedItem;
}

export function applyLinkNames(
  text: string,
  spans: [number, number][],
  items: LinkedItem[],
  nameOf: (item: LinkedItem) => string,
): { text: string; links: LinkSpan[] } {
  const marks = spans
    .map(([from, length], index) => ({ from, to: from + length, item: items[index]! }))
    .sort((a, b) => a.from - b.from);
  if (
    spans.length !== items.length ||
    marks.some(({ from, to }, index) => text[from] !== "[" || text[to - 1] !== "]" || from < (marks[index - 1]?.to ?? 0))
  ) {
    return { text, links: [] };
  }
  let out = "";
  let read = 0;
  const links = marks.map(({ from, to, item }) => {
    const shown = `[${nameOf(item)}]`;
    const at = out.length + from - read;
    out += text.slice(read, from) + shown;
    read = to;
    return { at, length: shown.length, item };
  });
  return { text: out + text.slice(read), links };
}

export function splitLinkedText(text: string, links: LinkSpan[] = []): (string | { name: string; item: LinkedItem })[] {
  const parts: (string | { name: string; item: LinkedItem })[] = [];
  let read = 0;
  for (const { at, length, item } of links) {
    if (at > read) parts.push(text.slice(read, at));
    parts.push({ name: text.slice(at, at + length), item });
    read = at + length;
  }
  if (read < text.length) parts.push(text.slice(read));
  return parts;
}

export const plainLinkedText = (text: string, links?: LinkSpan[]): string =>
  splitLinkedText(text, links)
    .map((part) => (typeof part == "string" ? part : part.name.slice(1, -1)))
    .join("");
