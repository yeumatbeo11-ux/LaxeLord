export const scalePx = (media: string, scale: number): string =>
  scale === 1 ? media : media.replace(/(\d*\.?\d+)px/g, (_m, n: string) => `${+(Number(n) * scale).toFixed(3)}px`);

export class MediaScale {
  doc: Document;
  #rules: { media: MediaList; was: string }[] = [];
  #seen = new Set<Node | null>();
  #scale = 1;

  constructor(doc: Document) {
    this.doc = doc;
    doc.addEventListener(
      "load",
      (e) => {
        if (e.target instanceof HTMLLinkElement || e.target instanceof HTMLStyleElement) this.#scan();
      },
      { capture: true },
    );
  }

  set(scale: number): void {
    if (scale === this.#scale) return;
    this.#scale = scale;
    for (const rule of this.#rules) rule.media.mediaText = scalePx(rule.was, scale);
    this.#scan();
  }

  #scan(): void {
    if (this.#scale === 1) return;
    for (const sheet of this.doc.styleSheets) {
      if (this.#seen.has(sheet.ownerNode)) continue;
      this.#seen.add(sheet.ownerNode);
      try {
        this.#walk(sheet.cssRules);
      } catch {
      }
    }
  }

  #walk(rules: CSSRuleList): void {
    for (const rule of rules) {
      if (rule instanceof CSSMediaRule) {
        const { media } = rule;
        const was = media.mediaText;
        if (was.includes("px")) {
          this.#rules.push({ media, was });
          media.mediaText = scalePx(was, this.#scale);
        }
      }
      if (rule instanceof CSSGroupingRule) this.#walk(rule.cssRules);
    }
  }
}
