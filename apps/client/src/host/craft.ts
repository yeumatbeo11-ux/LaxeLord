import { NoColorSpace, TextureLoader, type Camera, type Matrix4, type Mesh, type Object3D, type Texture } from "three";
import type { Frame } from "@laxelore/protocol/framing.js";
import { Reader } from "@laxelore/protocol/reader.js";
import { Writer } from "@laxelore/protocol/writer.js";
import { el, setText, setVar, stopButton } from "../ui/dom.js";
import { fixed } from "../i18n/i18n.js";
import { swallowGhostClick } from "../ui/ghost-click.js";
import { craftText } from "../panels/social/craft/texts.js";
import { isFood } from "../panels/social/card/item-tables.js";
import { extraUsable } from "../panels/social/card/item-rules.js";
import { setIcon } from "../panels/social/card/item-cell.js";
import { FxBatch } from "../assets/fx-player/batch.js";
import { readEffects } from "../assets/fx-player/effects.js";
import { FxPlayer } from "../assets/fx-player/player.js";

const EAT_OFFER = 48350;
const CAST_BEGIN = 34069;
const CAST_STOP = 304309;
const ITEM_DONE = 34035;
const BEGIN_KIND = 1;
const STOP_KIND = 5;

type CastNews =
  | { t: "offer"; eatMs: number; fires: boolean }
  | { t: "begin"; charId: number; code: number }
  | { t: "end"; charId: number; code: number };

function decodeCast(frame: Frame): CastNews | null {
  if (frame.id === 48350) {
    const r = new Reader(frame);
    const short = frame.body.byteLength < 20;
    return { t: "offer", eatMs: short ? 0 : r.u32(16), fires: short || r.u32(20) === 1 };
  }
  if (frame.id !== CAST_BEGIN && frame.id !== CAST_STOP && frame.id !== ITEM_DONE) return null;
  const r = new Reader(frame);
  const charId = r.u32(8);
  return frame.id === ITEM_DONE
    ? { t: "end", charId, code: r.u32(16) }
    : frame.id === CAST_STOP
      ? r.u32(16) === STOP_KIND
        ? { t: "end", charId, code: 0 }
        : null
      : r.u32(16) === 0 && r.u32(20) === BEGIN_KIND
        ? { t: "begin", charId, code: r.u32(28) }
        : null;
}

const eatAnswer = (): Frame => ({ id: EAT_OFFER, body: new Writer(20).header(0).u32(16, 1).body });
const stopMessage = (charId: number): Frame => ({ id: CAST_STOP, body: new Writer(24).header(charId).u32(16, STOP_KIND).body });

const FIRE_ANIM = 2010;
const CAST_ANIM = 11305;
const FIRE_EFFECT = 17000;
const CAST_GRACE_MS = 1500;

interface CastItem {
  name: string;
  castMs: number;
  effects: { id: number }[];
}

export interface CastStore {
  charId: number;
  eating: { code: number; until: number } | null;
  tables: {
    eatMs: number;
    item(code: number): CastItem | undefined;
    icon(icon: unknown): unknown;
  };
  now(): number;
  iconOf(info: CastItem): unknown;
}

export interface CastItems {
  store: CastStore;
  extend(ext: { receive(frame: Frame): void; overlay: HTMLElement; tick(): void; cancel(): void }): void;
}

export interface CastOwner {
  items: CastItems;
  send(frame: Frame): void;
  prepare(anim: number): void;
  began(): void;
  show(charId: number, anim: number, ms: number): void;
}

interface Casting {
  code: number;
  name: string;
  startedAt: number;
  ms: number;
}

export class CastBar {
  o: CastOwner;
  #icon = el("span", "it-icon");
  #name = el("strong");
  #left = el("span");
  #bar = el("div", "cr-bar", { attrs: { role: "progressbar" } }, el("i"));
  el = el(
    "div",
    "cr-gather is-cast",
    { hidden: true },
    el("div", "cr-gather-words", {}, this.#name, this.#left),
    this.#bar,
    stopButton(craftText("stop"), () => void this.stop()),
  );
  #own: Casting | null = null;
  #others = new Map<number, number>();

  constructor(o: CastOwner) {
    this.o = o;
    this.el.prepend(el("span", "it-cell it-still", {}, this.#icon));
    this.el.classList.add("has-picture");
    o.items.extend({
      receive: (frame) => this.receive(frame),
      overlay: this.el,
      tick: () => this.draw(),
      cancel: () => this.stop(),
    });
  }

  get running(): boolean {
    return this.#own !== null && !isFood(this.#own.code);
  }

  reset(): void {
    this.#own = null;
    this.o.items.store.tables.eatMs = 0;
    this.#others.clear();
    this.draw();
  }

  receive(frame: Frame): void {
    const news = decodeCast(frame);
    const { store } = this.o.items;
    if (!news) return;
    if (news.t === "offer") {
      store.tables.eatMs = news.eatMs;
      this.o.send(eatAnswer());
      if (news.fires) for (const anim of [FIRE_ANIM, CAST_ANIM]) this.o.prepare(anim);
      return;
    }
    const own = news.charId === store.charId;
    const code = own ? this.#own?.code : this.#others.get(news.charId);
    if (news.t === "end") {
      if (code === undefined || (news.code !== 0 && news.code !== code)) return;
      this.#end(news.charId, own);
      return;
    }
    const info = store.tables.item(news.code);
    const food = isFood(news.code);
    const ms = food ? store.tables.eatMs : (info?.castMs ?? 0);
    if (!info || ms <= 0) return;
    if (own) {
      this.#own = { code: news.code, name: info.name, startedAt: store.now(), ms };
      if (food) store.eating = { code: news.code, until: Infinity };
      setIcon(this.#icon, store.tables.icon(store.iconOf(info)) as never, info.name);
      this.o.began();
    } else this.#others.set(news.charId, news.code);
    if (!food && !extraUsable.has(news.code))
      this.o.show(
        news.charId,
        info.effects.some((e) => e.id === FIRE_EFFECT) ? FIRE_ANIM : CAST_ANIM,
        info.castMs + CAST_GRACE_MS,
      );
    this.draw();
  }

  stop(): boolean {
    if (!this.#own) return false;
    const { charId } = this.o.items.store;
    this.o.send(stopMessage(charId));
    this.#end(charId, true);
    return true;
  }

  #end(charId: number, own: boolean): void {
    const food = isFood((own ? this.#own?.code : this.#others.get(charId)) ?? 0);
    if (own) this.#own = this.o.items.store.eating = null;
    else this.#others.delete(charId);
    if (!food) this.o.show(charId, 0, 0);
    this.draw();
  }

  draw(): void {
    const c = this.#own;
    if (c && this.o.items.store.now() > c.startedAt + c.ms + CAST_GRACE_MS) {
      this.#end(this.o.items.store.charId, true);
      return;
    }
    this.el.hidden = !c;
    if (!c) return;
    const f = Math.min(1, (this.o.items.store.now() - c.startedAt) / c.ms);
    setText(this.#name, c.name);
    setText(this.#left, f < 1 ? craftText("seconds", { n: fixed(((1 - f) * c.ms) / 1000, 1) }) : "");
    setVar(this.#bar, "--f", f.toFixed(3));
    this.#bar.setAttribute("aria-label", c.name);
    this.#bar.setAttribute("aria-valuenow", String(Math.round(f * 100)));
  }
}

const FORGE_VERTICES = 1600;
const FORGE_PARTICLES = 260;
const FORGE_ORDER = 950;
const FORGE_GRACE_MS = 1500;

function eyeMatrix(camera: Camera & { projectionMatrix: Matrix4 }, eye: number[], halfHeight: number, out: Matrix4): Matrix4 {
  const s = 1 / (camera.projectionMatrix.elements[5]! * halfHeight * 25);
  const [x = 0, y = 0, z = 0] = eye;
  return out
    .set(s, 0, 0, -s * x, 0, 0, s, -s * z, 0, -0.04, 0, 0.04 * y, 0, 0, 0, 1)
    .premultiply(camera.matrixWorld);
}

export interface ForgeScene {
  quality: string;
  onFrame(listener: (dt: number) => void): () => void;
  add(object: Object3D): void;
  remove(object: Object3D): void;
}

export interface ForgeOwner {
  scene(): ForgeScene | null | undefined;
  calm?: () => boolean;
  base?: string;
}

interface ForgeJson {
  rects: number[][];
  eye: number[];
  halfHeight: number;
  effects: Record<string, unknown>;
}

interface ForgeEffect {
  duration: number;
}

interface ForgeParts {
  batch: FxBatch;
  player: FxPlayer;
  effects: Map<number, ForgeEffect>;
  view: { right: Float32Array; up: Float32Array; back: Float32Array; pos: Float32Array };
}

export class ForgeStage {
  o: ForgeOwner;
  #root: HTMLElement | null = null;
  #scene: ForgeScene | null = null;
  #parts: ForgeParts | null = null;
  #stop: (() => void) | null = null;

  constructor(o: ForgeOwner) {
    this.o = o;
  }

  mount(root: HTMLElement): void {
    this.#root = root;
  }

  get playing(): boolean {
    return this.#stop !== null;
  }

  load(): void {
    const scene = this.o.scene();
    if (!scene || scene === this.#scene || this.#calm) return;
    this.dispose();
    this.#scene = scene;
    this.#load(scene).catch((error: unknown) => {
      if (this.#scene === scene) this.#scene = null;
      console.warn("no picture of enhancing", error);
    });
  }

  play(success: boolean): Promise<void> {
    this.end();
    const scene = this.#scene;
    const root = this.#root;
    const parts = this.#parts;
    const effect = parts?.effects.get(success ? 13 : 14);
    if (!scene || !root || !parts || !effect || this.#calm) return Promise.resolve();
    const { batch, player, view } = parts;
    const abort = new AbortController();
    const { signal } = abort;
    const cover = document.createElement("div");
    return new Promise((resolve) => {
      let left = effect.duration;
      const off = scene.onFrame((dt) => {
        left -= dt;
        batch.begin();
        player.frame(dt, view as never);
        batch.end();
        if (left <= 0) this.end();
      });
      const timer = setTimeout(() => this.end(), effect.duration * 1000 + FORGE_GRACE_MS);
      this.#stop = () => {
        this.#stop = null;
        clearTimeout(timer);
        off();
        abort.abort();
        cover.remove();
        root.classList.remove("has-forge");
        player.clear();
        batch.begin();
        batch.end();
        resolve();
      };
      cover.className = "fg-cover";
      cover.addEventListener(
        "pointerdown",
        (e) => {
          e.preventDefault();
          swallowGhostClick(cover, e);
          this.end();
        },
        { signal },
      );
      root.ownerDocument.defaultView!.addEventListener(
        "keydown",
        (e) => {
          if (e.key === "Escape") {
            e.preventDefault();
            e.stopImmediatePropagation();
            this.end();
          }
        },
        { signal, capture: true },
      );
      (root.querySelector(":scope > .lx-ui") ?? root.lastElementChild)?.before(cover);
      root.classList.add("has-forge");
      player.spawn(effect as never, 0, -Math.PI / 2);
    });
  }

  end(): void {
    this.#stop?.();
  }

  dispose(): void {
    this.end();
    if (this.#parts) {
      this.#scene?.remove(this.#parts.batch.mesh);
      this.#parts.batch.dispose();
    }
    this.#parts = this.#scene = null;
  }

  get #calm(): boolean {
    return this.o.calm?.() ?? matchMedia("(prefers-reduced-motion: reduce)").matches;
  }

  async #load(scene: ForgeScene): Promise<void> {
    const base = this.o.base ?? "/fx/";
    const [json, texture] = await Promise.all([
      fetch(`${base}forge.json`).then((r) => {
        if (!r.ok) throw Error(`forge.json: ${r.status}`);
        return r.json() as Promise<ForgeJson>;
      }),
      new TextureLoader().loadAsync(`${base}forge.webp`),
    ]);
    if (this.#scene !== scene) {
      texture.dispose();
      return;
    }
    texture.colorSpace = NoColorSpace;
    const batch = new FxBatch(texture as Texture, json.rects, FORGE_VERTICES);
    const { mesh } = batch as { mesh: Mesh };
    const material = mesh.material as { depthTest: boolean };
    material.depthTest = false;
    mesh.renderOrder = FORGE_ORDER;
    mesh.matrixAutoUpdate = mesh.matrixWorldAutoUpdate = false;
    mesh.onBeforeRender = (_renderer, _scene, camera) =>
      void eyeMatrix(camera as never, json.eye, json.halfHeight, mesh.matrixWorld);
    const player = new FxPlayer(
      batch,
      (_entity: number, _name: string, out: Float32Array, at: number) => (out.fill(0, at, at + 3), true),
      FORGE_PARTICLES,
      scene.quality === "desktop" ? 1 : 0.6,
      1,
    );
    this.#parts = {
      batch,
      player,
      effects: readEffects(json as never) as Map<number, ForgeEffect>,
      view: {
        right: Float32Array.of(1, 0, 0),
        up: Float32Array.of(0, 0, 1),
        back: Float32Array.of(0, -1, 0),
        pos: Float32Array.from(json.eye),
      },
    };
    scene.add(mesh);
    batch.begin();
    for (let i = 0; i < 3; i++) batch.vertex(0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0);
    batch.index.fill(0, 0, 3);
    batch.indices = 3;
    batch.end();
    let frames = 2;
    const off = scene.onFrame(() => {
      if (--frames > 0) return;
      off();
      if (!this.#stop) {
        batch.begin();
        batch.end();
      }
    });
  }
}
