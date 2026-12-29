import { el } from "./dom.js";
import type { Quality } from "../assets/asset-store.js";
import type { PlayerLook } from "../characters/pc-assembly.js";
import type { FigureStage, FigureView } from "./figure-stage.js";

export interface LookSource {
  classId: number;
  gender: number;
  face: number;
  hairStyle: number;
  hairColor: number;
  eye: number;
  bodySize: number;
  equip: number[];
}

export const lookOf = (c: LookSource): PlayerLook =>
  ({
    classId: c.classId,
    sex: c.gender === 2 ? 2 : 1,
    face: c.face,
    hair: c.hairStyle,
    colours: { hair: c.hairColor, eyes: c.eye },
    bodySize: c.bodySize,
    equip: c.equip,
  }) as PlayerLook;

export interface Figure {
  el: HTMLDivElement;
  show(look: PlayerLook): void;
  close(): void;
}

export class Figures {
  quality: Quality | undefined;
  stage: Promise<FigureStage> | null = null;

  constructor(quality?: Quality) {
    this.quality = quality;
  }

  load(): Promise<FigureStage> {
    return (this.stage ??= import("./figure-stage.js").then(({ createFigures }) =>
      createFigures({ quality: this.quality ?? deviceQuality() }),
    ));
  }

  make(label: string, turnable = false): Figure {
    const canvas = el("canvas", "", { attrs: { role: "img", "aria-label": label, ...(turnable && { tabindex: "0" }) } });
    const box = el("div", "lx-figure", {}, canvas);
    const load = (): Promise<FigureStage> => this.load();
    let view: Promise<FigureView> | null = null;
    let calls = 0;
    box.dataset.state = "loading";
    const turn = (by: number): void => {
      view?.then(
        (v) => v.turn(by),
        () => undefined,
      );
    };
    if (turnable) {
      let x: number | null = null;
      box.classList.add("is-turnable");
      canvas.onpointerdown = (e) => {
        x = e.clientX;
        canvas.setPointerCapture(e.pointerId);
      };
      canvas.onpointermove = (e) => {
        if (x === null) return;
        turn((e.clientX - x) * 0.012);
        x = e.clientX;
      };
      canvas.onpointerup = canvas.onpointercancel = () => {
        x = null;
      };
      canvas.onkeydown = (e) => {
        const by = ({ ArrowLeft: -0.2, ArrowRight: 0.2 } as Record<string, number>)[e.key];
        if (!by) return;
        e.preventDefault();
        turn(by);
      };
    }
    return {
      el: box,
      show(look) {
        if (!("WebGL2RenderingContext" in globalThis)) {
          box.dataset.state = "none";
          return;
        }
        const call = ++calls;
        (view ??= load().then((stage) => stage.view(canvas)))
          .then((v) => v.show(look))
          .then(
            () => {
              if (call === calls) box.dataset.state = "ready";
            },
            (error: unknown) => {
              if (call !== calls) return;
              console.warn("no 3D figure", error);
              box.dataset.state = "none";
            },
          );
      },
      close() {
        calls++;
        view?.then(
          (v) => v.close(),
          () => undefined,
        );
        view = null;
        box.dataset.state = "loading";
      },
    };
  }

  free(): void {
    this.stage?.then(
      (s) => s.dispose(),
      () => undefined,
    );
    this.stage = null;
  }
}

export const deviceQuality = (): Quality =>
  matchMedia("(pointer: coarse)").matches ? (Math.min(innerWidth, innerHeight) < 600 ? "phone" : "tablet") : "desktop";
