const VEIL_HOLD_MS = 1600;

export class Veil {
  el = Object.assign(document.createElement("div"), { className: "gh-veil", hidden: true });
  timer: ReturnType<typeof setTimeout> | undefined;

  constructor(root: HTMLElement) {
    this.el.setAttribute("aria-hidden", "true");
    root.append(this.el);
  }

  async close(): Promise<void> {
    clearTimeout(this.timer);
    this.el.hidden = false;
    this.el.style.transitionDuration = "260ms";
    void this.el.offsetWidth;
    this.el.classList.add("is-dark");
    await new Promise((done) => setTimeout(done, 260));
    this.timer = setTimeout(() => this.lift(), VEIL_HOLD_MS);
  }

  lift(): void {
    clearTimeout(this.timer);
    this.el.style.transitionDuration = "420ms";
    this.el.classList.remove("is-dark");
    this.timer = setTimeout(() => {
      this.el.hidden = true;
    }, 420);
  }
}
