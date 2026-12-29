export class FpsCounter {
  el: HTMLOutputElement = Object.assign(document.createElement(`output`), { className: `gx-fps`, hidden: true });
  since = 0;
  count = 0;

  frame(nowMs: number): void {
    this.count++;
    if (nowMs - this.since < 500) return;
    if (this.since) this.el.textContent = `${String(Math.round((this.count * 1000) / (nowMs - this.since)))} FPS`;
    this.since = nowMs;
    this.count = 0;
  }
}
