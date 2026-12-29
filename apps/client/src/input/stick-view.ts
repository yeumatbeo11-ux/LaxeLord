export class StickView {
  #overlay: HTMLElement;
  #stick: HTMLDivElement;
  #knob: HTMLDivElement;

  constructor(overlay: HTMLElement) {
    this.#overlay = overlay;
    const doc = overlay.ownerDocument;
    this.#stick = doc.createElement("div");
    this.#stick.className = "lx-stick";
    this.#stick.setAttribute("aria-hidden", "true");
    this.#knob = this.#stick.appendChild(doc.createElement("div"));
    this.#knob.className = "lx-stick-knob";
    if (doc.defaultView?.matchMedia?.("(pointer: coarse)").matches) this.touchSeen();
    overlay.append(this.#stick);
  }

  touchSeen(): void {
    this.#stick.classList.add("is-touch");
  }

  setVisible(on: boolean): void {
    this.#stick.hidden = !on;
  }

  start(x: number, y: number): void {
    const rect = this.#overlay.getBoundingClientRect();
    this.#stick.classList.add("is-held");
    this.#stick.style.left = `${x - rect.left}px`;
    this.#stick.style.top = `${y - rect.top}px`;
  }

  knob(dx: number, dy: number): void {
    this.#knob.style.transform = `translate(${dx}px, ${dy}px)`;
  }

  end(): void {
    this.#stick.classList.remove("is-held");
    this.#stick.removeAttribute("style");
    this.#knob.removeAttribute("style");
  }

  dispose(): void {
    this.#stick.remove();
  }
}
