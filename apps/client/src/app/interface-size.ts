import { namespace } from "../i18n/i18n.js";
import { GRAPHICS_TEXTS } from "../i18n/texts/graphics.js";
import { settingsText } from "../i18n/texts/settings.js";
import { el } from "../ui/dom.js";
import { MediaScale } from "../ui/media-scale.js";
import { setUiScale } from "../ui/size.js";

const SIZES = [80, 90, 100, 110, 125, 150];
const sizesFor = (touch: boolean): number[] => (touch ? SIZES.filter((s) => s >= 100) : SIZES);
const SIZE_KEY = "laxe.size";
const VIEWPORT_UNITS = ["vw", "vh", "vmin", "vmax"];
const sizeStorage = (): Storage | null => {
  try {
    return localStorage;
  } catch {
    return null;
  }
};
const MIN_VIEW = { mouse: { width: 1024, height: 576 }, touch: { width: 844, height: 390 } };

function fittingSize(wanted: number, width: number, height: number, touch: boolean): number {
  const min = touch ? MIN_VIEW.touch : MIN_VIEW.mouse;
  const fits = (size: number): boolean =>
    size <= 100 || (width * 100 / size >= min.width && height * 100 / size >= min.height && (width >= height || width * 100 / size >= 900));
  return sizesFor(touch).findLast((s) => s <= wanted && fits(s)) ?? 100;
}

function zoomWorks(doc: Document): boolean {
  const probe = el("div");
  probe.style.cssText = "position:absolute;width:100px;height:0;zoom:2;visibility:hidden";
  doc.body.append(probe);
  const works = Math.round(probe.getBoundingClientRect().width) === 200 && probe.offsetWidth === 100;
  probe.remove();
  return works;
}

export class InterfaceSize {
  root: HTMLElement;
  touch: boolean;
  store: Storage | null;
  #wanted = 100;
  #used = 100;
  #media: MediaScale;
  #zoom: boolean;
  #win: Window;
  #drawRow: () => void = () => undefined;

  constructor(root: HTMLElement, touch: boolean, store: Storage | null = sizeStorage()) {
    this.root = root;
    this.touch = touch;
    this.store = store;
    const doc = root.ownerDocument;
    this.#win = doc.defaultView!;
    this.#media = new MediaScale(doc);
    this.#zoom = zoomWorks(doc);
    try {
      const saved = Number(store?.getItem(SIZE_KEY));
      if (SIZES.includes(saved)) this.#wanted = saved;
    } catch {
    }
    this.#win.addEventListener("resize", () => this.#apply());
    this.#apply();
  }

  get wanted(): number {
    return this.#wanted;
  }

  get used(): number {
    return this.#used;
  }

  choose(size: number): void {
    this.#wanted = size;
    try {
      this.store?.setItem(SIZE_KEY, String(size));
    } catch {
    }
    const before = this.#used;
    this.#apply();
    if (this.#used !== before) this.#win.dispatchEvent(new Event("resize"));
  }

  #apply(): void {
    const { root } = this;
    const { innerWidth: width, innerHeight: height } = this.#win;
    const size = this.#zoom ? fittingSize(this.#wanted, width, height, this.touch) : 100;
    const scale = size / 100;
    const { style } = root;
    if (size !== this.#used) {
      this.#used = size;
      setUiScale(scale);
      this.#media.set(scale);
      root.classList.toggle("is-sized", size !== 100);
    }
    if (size === 100) for (const name of ["size", ...VIEWPORT_UNITS, "dvh"]) style.removeProperty(`--${name}`);
    else {
      const [w, h] = [width / size, height / size];
      style.setProperty("--size", String(scale));
      for (const [name, value] of [
        ["vw", w],
        ["vh", h],
        ["dvh", h],
        ["vmin", Math.min(w, h)],
        ["vmax", Math.max(w, h)],
      ] as const)
        style.setProperty(`--${name}`, `${value}px`);
    }
    this.#drawRow();
  }

  row(): HTMLDivElement {
    const percent = (n: number): string => namespace("graphics", GRAPHICS_TEXTS)("percent", { n });
    const select = el("select", "lx-drop gx-select", { id: "sz-size" }, ...sizesFor(this.touch).map((s) => el("option", "", { value: String(s) }, percent(s))));
    const note = el("em", "gx-slow", { attrs: { role: "status" } });
    const label = el("label", "", { htmlFor: select.id }, settingsText("size"), note);
    select.onchange = () => this.choose(Number(select.value));
    const row = el("div", "gx-row", {}, label, select);
    this.#drawRow = () => {
      const { innerWidth: width, innerHeight: height } = this.#win;
      row.hidden = !this.#zoom || (this.touch && this.#wanted === 100 && fittingSize(150, width, height, true) === 100);
      select.value = String(this.#wanted);
      note.hidden = this.#used === this.#wanted;
      note.textContent = note.hidden ? "" : settingsText("sizeLess", { n: percent(this.#used) });
    };
    this.#drawRow();
    return row;
  }
}
