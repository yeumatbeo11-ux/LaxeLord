import { namespace } from "../i18n/i18n.js";
import { el } from "../ui/dom.js";
import { settingsGroup } from "../ui/settings-widgets.js";
import { scalePx } from "../ui/media-scale.js";
import { uiScale } from "../ui/size.js";
import { keyHint } from "../input/key-labels.js";

export const tPicture = namespace("picture", {
  pictures: "Pictures",
  save: "Save a picture",
  saveBare: "Picture without interface",
  empty: "Empty the screen",
  saved: "Picture saved: {name}",
  savedBare: "Picture saved without the interface: this browser cannot draw it.",
  failed: "The picture could not be saved.",
  backMouse: "Press {key} or Esc to bring everything back.",
  backTouch: "Tap the screen to bring everything back.",
  show: "Show the interface",
  fold: "Hide the buttons",
  unfold: "Show the buttons",
});

const pad = (n: number): string => String(n).padStart(2, "0");
const pictureName = (d: Date): string =>
  `laxelore${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}_${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}.jpg`;

async function deliver(blob: Blob, name: string, share: boolean, win: Window = window): Promise<"shared" | "saved"> {
  const { navigator, document, URL } = win as Window & typeof globalThis;
  const file = new File([blob], name, { type: blob.type });
  if (share && navigator.canShare?.({ files: [file] }))
    try {
      await navigator.share({ files: [file] });
      return "shared";
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") return "shared";
    }
  const url = URL.createObjectURL(blob);
  Object.assign(document.createElement("a"), { href: url, download: name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 6e4);
  return "saved";
}

const SVG = "http://www.w3.org/2000/svg";
const XHTML = "http://www.w3.org/1999/xhtml";
const URL_PATTERN = /url\(\s*(?:"([^"]*)"|'([^']*)'|([^)]*?))\s*\)/g;
const PSEUDO =
  /::?(?:before|after|placeholder|selection|marker|backdrop|-(?:webkit|moz)-[\w-]+|hover|active|focus(?:-visible|-within)?)(?:\([^)]*\))?/g;
const NO_PICTURE = "data-no-picture";
const absoluteUrls = (css: string, base: string): string =>
  css.replace(URL_PATTERN, (all, a?: string, b?: string, c?: string) => {
    const url = a ?? b ?? c ?? "";
    return /^(?:data:|#)/.test(url) ? all : `url("${new URL(url, base).href}")`;
  });

function usedSelector(doc: Document, selector: string): boolean {
  try {
    return doc.querySelector(selector.replace(PSEUDO, "") || "*") !== null;
  } catch {
    return true;
  }
}

function cssBlocks(css: string): [string, string][] {
  const blocks: [string, string][] = [];
  let start = 0;
  let open = -1;
  let depth = 0;
  for (let i = 0; i < css.length; i++) {
    const c = css[i];
    if (c === "\\") i++;
    else if (c === '"' || c === "'") for (; ++i < css.length && css[i] !== c; ) css[i] === "\\" && i++;
    else if (c === "/" && css[i + 1] === "*") {
      const end = css.indexOf("*/", i + 2) + 1;
      if (depth === 0 && css.slice(start, i).trim() === "") start = end + 1;
      i = end > 0 ? end : css.length;
    } else if (c === "u" && /^url\(\s*[^"'\s]/.test(css.slice(i, i + 8))) i = Math.max(i, css.indexOf(")", i));
    else if (c === ";" && depth === 0) start = i + 1;
    else if (c === "{") {
      if (depth++ === 0) open = i;
    } else if (c === "}" && depth > 0 && --depth === 0) {
      blocks.push([css.slice(start, open).trim(), css.slice(open + 1, i)]);
      start = i + 1;
    }
  }
  return blocks;
}

interface Sheet {
  css: string;
  base: string;
}

function usedCss(sheets: Sheet[], doc: Document, media: { matchMedia(query: string): MediaQueryList }): string {
  const out: string[] = [];
  const walk = (css: string, base: string): void => {
    for (const [prelude, body] of cssBlocks(css)) {
      const at = /^@([\w-]+)\s*([^]*)$/.exec(prelude);
      if (at) {
        if (at[1] === "media") {
          if (media.matchMedia(at[2]!).matches) walk(body, base);
        } else if (at[1] === "supports") {
          if (CSS.supports(at[2]!)) walk(body, base);
        } else if (at[1] === "font-face") out.push(absoluteUrls(`${prelude}{${body}}`, base));
      } else if (usedSelector(doc, prelude)) out.push(absoluteUrls(`${prelude}{${body}}`, base));
    }
  };
  for (const { css, base } of sheets) walk(css, base);
  return out.join("\n");
}

const sheetTexts = new Map<string, string>();

async function readSheets(doc: Document): Promise<Sheet[]> {
  return (
    await Promise.all(
      [...doc.styleSheets].map(async ({ href, ownerNode }) =>
        href
          ? new URL(href).origin === new URL(doc.baseURI).origin
            ? (sheetTexts.has(href) || sheetTexts.set(href, await (await fetch(href)).text()),
              { css: sheetTexts.get(href)!, base: href })
            : null
          : { css: ownerNode?.textContent ?? "", base: doc.baseURI },
      ),
    )
  ).filter((sheet): sheet is Sheet => sheet !== null);
}

function cloneLive(root: Element): Element {
  const copy = root.cloneNode(true) as Element;
  const walk = (from: Element, to: Element): void => {
    if (from.hasAttribute("data-no-picture") || from.id === "world" || from.localName === "video") {
      to.replaceChildren();
      to.setAttribute("hidden", "");
      to.setAttribute("style", "display:none");
      return;
    }
    if (from instanceof HTMLElement && from.hidden) {
      to.replaceChildren();
      return;
    }
    if (from instanceof HTMLInputElement) {
      if (from.type !== "password") to.setAttribute("value", from.value);
      if (from.checked) to.setAttribute("checked", "");
    }
    if (from instanceof HTMLTextAreaElement) to.textContent = from.value;
    if (from instanceof HTMLSelectElement)
      [...(to as HTMLSelectElement).options].forEach((option, i) => option.toggleAttribute("selected", i === from.selectedIndex));
    if (from instanceof HTMLCanvasElement && from.width > 0 && from.height > 0)
      try {
        (to as HTMLElement).style.background = `url("${from.toDataURL()}") 0 0 / 100% 100% no-repeat`;
      } catch {}
    const { scrollTop, scrollLeft } = from;
    const kids = [...from.children];
    const copies = [...to.children];
    kids.forEach((kid, i) => {
      const twin = copies[i];
      if ((scrollTop !== 0 || scrollLeft !== 0) && twin instanceof HTMLElement)
        twin.style.translate = `${-scrollLeft}px ${-scrollTop}px`;
      walk(kid, twin!);
    });
  };
  walk(root, copy);
  return copy;
}

const dataUrls = new Map<string, Promise<string>>();

function asDataUrl(url: string): Promise<string> {
  let got = dataUrls.get(url);
  if (!got) {
    got = (async () => {
      try {
        const blob = await (await fetch(url)).blob();
        return await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(reader.result as string);
          reader.onerror = reject;
          reader.readAsDataURL(blob);
        });
      } catch {
        dataUrls.delete(url);
        return "";
      }
    })();
    dataUrls.set(url, got);
  }
  return got;
}

async function inlineUrls(css: string, base: string): Promise<string> {
  const absolute = absoluteUrls(css, base);
  const urls = new Set(
    [...absolute.matchAll(URL_PATTERN)].map((m) => m[1] ?? "").filter((url) => /^(?:https?|blob):/.test(url)),
  );
  const inlined = new Map(await Promise.all([...urls].map(async (url): Promise<[string, string]> => [url, await asDataUrl(url)])));
  return absolute.replace(URL_PATTERN, (all, url?: string) =>
    url !== undefined && inlined.has(url) ? `url("${inlined.get(url)}")` : all,
  );
}

interface Snapshot {
  copy: Element;
  css: string;
  width: number;
  height: number;
  lang: string;
  dir: string;
  insets: string;
}

function snapshot(root: HTMLElement, sheets: Sheet[], win: Window = window): Snapshot {
  const css = usedCss(sheets, win.document, { matchMedia: (query) => win.matchMedia(scalePx(query, uiScale())) });
  if (!css) throw Error("no style sheets");
  const { documentElement } = win.document;
  const ui = root.querySelector(".lx-ui");
  const style = ui && win.getComputedStyle(ui);
  const insets = ["left", "right", "top", "bottom"]
    .map((side) => `--${side}:${style?.getPropertyValue(`--${side}`).trim() || "0px"}`)
    .join(";");
  return {
    copy: cloneLive(root),
    css,
    width: root.clientWidth,
    height: root.clientHeight,
    lang: documentElement.lang,
    dir: documentElement.dir,
    insets,
  };
}

async function drawSnapshot(shot: Snapshot, doc: Document = document): Promise<HTMLImageElement> {
  const { copy, width, height } = shot;
  await Promise.all(
    [...copy.querySelectorAll('[style*="url("]')].map(async (node) =>
      node.setAttribute("style", await inlineUrls(node.getAttribute("style")!, doc.baseURI)),
    ),
  );
  await Promise.all(
    [...copy.querySelectorAll("img")].map(async (img) => {
      if (img.src && !img.src.startsWith("data:")) img.setAttribute("src", await asDataUrl(img.src));
    }),
  );
  const still = `*,*::before,*::after{animation:none!important;transition:none!important;caret-color:transparent!important}.lx-ui{${shot.insets}}`;
  const css = `${await inlineUrls(shot.css, doc.baseURI)}\n${still}`;
  const svg = doc.createElementNS(SVG, "svg");
  const object = doc.createElementNS(SVG, "foreignObject");
  const box = doc.createElementNS(XHTML, "div") as HTMLDivElement;
  const style = doc.createElementNS(XHTML, "style");
  for (const [name, value] of [
    ["width", width],
    ["height", height],
  ] as const)
    svg.setAttribute(name, String(value));
  svg.setAttribute("viewBox", `0 0 ${width} ${height}`);
  svg.setAttribute("lang", shot.lang);
  object.setAttribute("width", String(width));
  object.setAttribute("height", String(height));
  box.setAttribute("style", `position:relative;width:${width}px;height:${height}px;overflow:hidden`);
  box.lang = shot.lang;
  if (shot.dir) box.dir = shot.dir;
  (copy as HTMLElement).style.background = "none";
  style.textContent = css;
  box.append(style, copy);
  object.append(box);
  svg.append(object);
  const image = new Image();
  image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(
    new XMLSerializer().serializeToString(svg).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, ""),
  )}`;
  await image.decode();
  return image;
}

const JPEG_QUALITY = 0.92;
const NOTE_MS = 4e3;
const FIGURE_WAIT_FRAMES = 12;

function blankCanvas(canvas: HTMLCanvasElement | null): boolean {
  if (!canvas || canvas.clientWidth === 0) return false;
  const ctx = Object.assign(document.createElement("canvas"), { width: 8, height: 8 }).getContext("2d")!;
  ctx.drawImage(canvas, 0, 0, 8, 8);
  return ctx.getImageData(0, 0, 8, 8).data.every((v) => v === 0);
}

export class PictureNote {
  el = el("p", "pc-note", { hidden: true, attrs: { role: "status", [NO_PICTURE]: "" } });
  #timer: ReturnType<typeof setTimeout> | undefined;
  say(text: string, ms = NOTE_MS): void {
    clearTimeout(this.#timer);
    this.el.textContent = text;
    this.el.hidden = false;
    this.#timer = setTimeout(() => this.clear(), ms);
  }
  clear(): void {
    clearTimeout(this.#timer);
    this.el.hidden = true;
  }
}

interface PictureScene {
  canvas?: HTMLCanvasElement | null;
  labels(on: boolean): void;
}

export class PictureTaker {
  note: PictureNote;
  o: { scene(): PictureScene | null | undefined; touch(): boolean };
  #root: HTMLElement | null = null;
  #want: "world" | "all" | null = null;
  #hidLabels = false;
  #waited = 0;
  #busy = false;
  #sheets: Sheet[] = [];
  constructor(note: PictureNote, o: PictureTaker["o"]) {
    this.note = note;
    this.o = o;
  }
  mount(root: HTMLElement): void {
    this.#root = root;
  }
  take(bare: boolean): void {
    if (this.#busy || this.#want || !this.o.scene()?.canvas) return;
    this.#hidLabels = false;
    this.#waited = 0;
    if (bare) this.#want = "world";
    else {
      this.#busy = true;
      void readSheets(document)
        .catch(() => [])
        .then((sheets) => {
          this.#sheets = sheets;
          if (this.#busy) this.#want = "all";
          this.#busy = false;
        });
    }
  }
  forget(): void {
    if (this.#want === "world") this.o.scene()?.labels(true);
    this.#want = null;
    this.#busy = false;
  }
  frame(bareMode: boolean): void {
    const want = this.#want;
    const scene = this.o.scene();
    if (!want || !scene || document.hidden) return;
    if (want === "world" && !bareMode && !this.#hidLabels) {
      scene.labels(false);
      this.#hidLabels = true;
      return;
    }
    if (
      want === "all" &&
      !bareMode &&
      this.#waited++ < FIGURE_WAIT_FRAMES &&
      blankCanvas(this.#root?.querySelector(".hs-figure") ?? null)
    )
      return;
    this.#want = null;
    const { canvas } = scene;
    const root = this.#root;
    if (!canvas || !root) return;
    const width = Math.max(canvas.width, Math.round(root.clientWidth * devicePixelRatio));
    const height = Math.round((width * canvas.height) / canvas.width);
    const out = Object.assign(document.createElement("canvas"), { width, height });
    const ctx = out.getContext("2d", { alpha: false })!;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(canvas, 0, 0, width, height);
    if (want === "world" && !bareMode) scene.labels(true);
    let shot: Snapshot | null = null;
    let withUi = true;
    if (want === "all" && !bareMode)
      try {
        shot = snapshot(root, this.#sheets);
      } catch (error) {
        console.warn("no interface in the picture", error);
        withUi = false;
      }
    this.#busy = true;
    this.#finish(out, ctx, shot, withUi)
      .catch((error: unknown) => {
        console.warn("no picture", error);
        this.note.say(tPicture("failed"));
      })
      .finally(() => {
        this.#busy = false;
      });
  }
  async #finish(
    canvas: HTMLCanvasElement,
    ctx: CanvasRenderingContext2D,
    shot: Snapshot | null,
    withUi: boolean,
  ): Promise<void> {
    const jpeg = (): Promise<Blob> =>
      new Promise((resolve, reject) =>
        canvas.toBlob((blob) => (blob ? resolve(blob) : reject(Error("empty"))), "image/jpeg", JPEG_QUALITY),
      );
    let blob = shot ? null : await jpeg();
    if (shot) {
      const world = await createImageBitmap(canvas);
      try {
        ctx.drawImage(await drawSnapshot(shot), 0, 0, canvas.width, canvas.height);
        blob = await jpeg();
      } catch (error) {
        console.warn("no interface in the picture", error);
        withUi = false;
        (canvas = Object.assign(document.createElement("canvas"), { width: world.width, height: world.height }))
          .getContext("2d", { alpha: false })!
          .drawImage(world, 0, 0);
        blob = await jpeg();
      } finally {
        world.close();
      }
    }
    const name = pictureName(new Date());
    if ((await deliver(blob!, name, this.o.touch())) === "saved")
      this.note.say(withUi ? tPicture("saved", { name }) : tPicture("savedBare"));
  }
}

const BARE_NOTE_MS = 5e3;

export interface BareWatch {
  hp: number;
  dead: boolean;
  asked: string;
  modal: boolean;
  windows: number;
}

export class BareMode {
  note: PictureNote;
  o: { key(): string; touch(): boolean; labels(on: boolean): void; changed?(bare: boolean): void };
  #back = el("button", "pc-back", {
    type: "button",
    hidden: true,
    onclick: () => this.end(),
    attrs: { [NO_PICTURE]: "" },
  });
  #root: HTMLElement | null = null;
  #last: BareWatch | null = null;
  #on = false;
  constructor(note: PictureNote, o: BareMode["o"]) {
    this.note = note;
    this.o = o;
    this.#back.setAttribute("aria-label", tPicture("show"));
  }
  get on(): boolean {
    return this.#on;
  }
  mount(root: HTMLElement): void {
    this.#root = root;
    root.append(this.#back, this.note.el);
  }
  toggle(): void {
    this.#on ? this.end() : this.begin();
  }
  begin(): void {
    if (this.#on) return;
    this.#on = true;
    this.#last = null;
    this.#apply();
    const touch = this.o.touch();
    this.#back.hidden = !touch;
    this.note.say(touch ? tPicture("backTouch") : tPicture("backMouse", { key: this.o.key() || "-" }), BARE_NOTE_MS);
    if (touch) this.#back.focus({ preventScroll: true });
  }
  end(): void {
    if (!this.#on) return;
    this.#on = false;
    this.#back.hidden = true;
    this.note.clear();
    this.#apply();
  }
  #apply(): void {
    this.#root?.classList.toggle("is-bare", this.#on);
    this.o.labels(!this.#on);
    this.o.changed?.(this.#on);
  }
  watch(now: BareWatch): void {
    if (!this.#on) return;
    const last = this.#last;
    this.#last = now;
    if (
      now.modal ||
      now.dead ||
      (last && (now.hp < last.hp || now.windows > last.windows || (now.asked !== "" && now.asked !== last.asked)))
    )
      this.end();
  }
}

const FOLD_KEY = "laxe.buttons";

export function foldButtons(root: HTMLElement, store: Storage | null = storage()): HTMLButtonElement {
  let folded = false;
  try {
    folded = store?.getItem(FOLD_KEY) === "folded";
  } catch {}
  const fold = el("button", "pc-fold", {
    type: "button",
    onclick: () => {
      folded = !folded;
      try {
        store?.setItem(FOLD_KEY, folded ? "folded" : "open");
      } catch {}
      draw();
    },
  });
  const draw = (): void => {
    root.classList.toggle("is-folded", folded);
    fold.title = tPicture(folded ? "unfold" : "fold");
    fold.setAttribute("aria-label", fold.title);
  };
  draw();
  return fold;
}

function storage(): Storage | null {
  try {
    return localStorage;
  } catch {
    return null;
  }
}

export function pictureMenu(actions: { save(bare: boolean): void; empty(): void }): HTMLElement {
  const line = (label: string, onclick: () => void, action?: string): HTMLButtonElement =>
    el("button", "pc-line", { type: "button", onclick }, el("span", "", {}, label), action && keyHint(action));
  return settingsGroup(
    "pc-lines",
    tPicture("pictures"),
    line(tPicture("save"), () => actions.save(false), "picture"),
    line(tPicture("saveBare"), () => actions.save(true)),
    line(tPicture("empty"), actions.empty, "bare"),
  );
}
