export const linkLength = ({ link }: { link: { name: string } }): number => link.name.length + 2;

export const isSpaceOrEnd = (char: string | undefined): boolean => char === undefined || /\s/.test(char);

export function diffEdit(before: string, after: string, caret: number): { from: number; to: number; added: number } {
  let tail = after.length - caret;
  if (tail > before.length || before.slice(before.length - tail) !== after.slice(caret)) {
    for (
      tail = 0;
      tail < Math.min(before.length, after.length) && before[before.length - 1 - tail] === after[after.length - 1 - tail];

    )
      tail++;
  }
  const most = Math.min(before.length, after.length) - tail;
  let from = 0;
  for (; from < most && before[from] === after[from]; ) from++;
  let to = before.length - tail;
  let added = after.length - tail - from;
  for (; to > from && added > 0 && before[to - 1] === after[from + added - 1]; ) to--, added--;
  return { from, to, added };
}

interface PlacedLink<L extends { name: string }> {
  at: number;
  link: L;
}

export class LinkInput<L extends { name: string } = { name: string }> {
  input: HTMLInputElement;
  #links: PlacedLink<L>[] = [];
  #value: string;
  #caret = 0;
  #byKey = false;

  constructor(input: HTMLInputElement) {
    this.input = input;
    this.#value = input.value;
    input.addEventListener("input", () => this.#edited());
    input.addEventListener("keydown", () => {
      this.#byKey = true;
    });
    input.addEventListener("pointerdown", () => {
      this.#byKey = false;
    });
    input.ownerDocument.addEventListener("selectionchange", () => this.#selected());
  }

  get links(): L[] {
    return this.#links.map((placed) => placed.link);
  }

  get template(): string {
    let text = "";
    let from = 0;
    for (const placed of this.#links) {
      text += this.#plain(from, placed.at) + "\uFFFC";
      from = placed.at + linkLength(placed);
    }
    return text + this.#plain(from);
  }

  #plain(from: number, to?: number): string {
    return this.input.value.slice(from, to).replaceAll("\uFFFC", "");
  }

  set(template: string, links: L[] = []): void {
    const parts = template.split("\uFFFC");
    let value = parts[0]!;
    this.#links = links.slice(0, parts.length - 1).map((link, index) => {
      const at = value.length;
      value += `[${link.name}]${parts[index + 1]}`;
      return { at, link };
    });
    this.#write(value, value.length);
  }

  insert(link: L): void {
    const { input } = this;
    const { value } = input;
    const start = input.selectionStart ?? value.length;
    const end = Math.max(start, input.selectionEnd ?? start);
    const before = start === 0 || isSpaceOrEnd(value[start - 1]) ? "" : " ";
    const after = isSpaceOrEnd(value[end]) && end < value.length ? "" : " ";
    const at = start + before.length;
    const kept = this.#links.filter((placed) => placed.at + linkLength(placed) <= start || placed.at >= end);
    const text = `${before}[${link.name}]${after}`;
    this.#links = [
      ...kept.map((placed) => (placed.at >= end ? { ...placed, at: placed.at + text.length - (end - start) } : placed)),
      { at, link },
    ].sort((a, b) => a.at - b.at);
    this.#write(value.slice(0, start) + text + value.slice(end), start + text.length);
  }

  #edited(): void {
    const { value } = this.input;
    const { from, to, added } = diffEdit(this.#value, value, this.input.selectionStart ?? value.length);
    const shift = added - (to - from);
    const after = (placed: PlacedLink<L>): boolean => placed.at >= to;
    const before = (placed: PlacedLink<L>): boolean => placed.at + linkLength(placed) <= from;
    const hit = this.#links.filter((placed) => !after(placed) && !before(placed));
    const start = Math.min(from, ...hit.map((placed) => placed.at));
    const end = Math.max(to, ...hit.map((placed) => placed.at + linkLength(placed)));
    this.#value = value;
    if (hit.length === 0) {
      this.#links = this.#links.map((placed) => (after(placed) ? { ...placed, at: placed.at + shift } : placed));
      return;
    }
    const typed = value.slice(from, from + added);
    const removed = end - start - typed.length;
    this.#links = this.#links
      .filter((placed) => !hit.includes(placed))
      .map((placed) => (after(placed) ? { ...placed, at: placed.at - removed } : placed));
    this.#write(value.slice(0, start) + typed + value.slice(end + shift), start + typed.length);
  }

  #write(value: string, caret: number): void {
    this.input.value = this.#value = value;
    this.#caret = caret;
    this.input.setSelectionRange(caret, caret);
  }

  #selected(): void {
    const { input } = this;
    const caret = input.selectionStart ?? 0;
    if (input.ownerDocument.activeElement !== input || caret !== input.selectionEnd || input.value !== this.#value) return;
    const inside = this.#links.find((placed) => caret > placed.at && caret < placed.at + linkLength(placed));
    const was = this.#caret;
    this.#caret = caret;
    if (!inside) return;
    const start = inside.at;
    const end = start + linkLength(inside);
    this.#caret =
      this.#byKey && was >= end ? start : this.#byKey && was <= start ? end : caret - start < end - caret ? start : end;
    input.setSelectionRange(this.#caret, this.#caret);
  }
}
