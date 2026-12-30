import "../../styles/play/first-look-screen.css";

import { namespace } from "../../i18n/i18n.js";
import { FIRSTLOOK_TEXTS } from "../../i18n/texts/firstlook.js";
import { GRAPHICS_TEXTS } from "../../i18n/texts/graphics.js";
import { power, whenAwake } from "../../engine/power.js";
import { el } from "../dom.js";
import type { Quality } from "../../assets/asset-store.js";

export type LookStyle = "standard" | "reimagined";

const SWEEP_MS = 7200;
const SWEEP_SPAN = 0.36;
const sweep = (ms: number): number => 0.5 + SWEEP_SPAN * Math.sin((ms / SWEEP_MS) * 2 * Math.PI);
const along = (x: number, left: number, width: number): number =>
  width > 0 ? Math.min(1, Math.max(0, (x - left) / width)) : 0.5;

function keyStep(at: number, key: string): number | null {
  const next = (
    {
      ArrowLeft: at - 0.05,
      ArrowDown: at - 0.05,
      ArrowRight: at + 0.05,
      ArrowUp: at + 0.05,
      PageDown: at - 0.2,
      PageUp: at + 0.2,
      Home: 0,
      End: 1,
    } as Record<string, number>
  )[key];
  return next === undefined ? null : Math.min(1, Math.max(0, next));
}

const PC_PICTURE = "/ui/pc.jpg";
const PC_VIDEO = "/ui/pc.mp4";
const TOUCH_PICTURE = "/ui/touch.jpg";
const TOUCH_VIDEO = "/ui/touch.mp4";

const t = namespace("firstlook", FIRSTLOOK_TEXTS);
const graphicsText = namespace("graphics", GRAPHICS_TEXTS);
const STYLES: LookStyle[] = ["standard", "reimagined"];

export function openFirstLook({
  root,
  device,
  now,
  first,
}: {
  root: HTMLElement;
  device: Quality;
  now: LookStyle;
  first: boolean;
}): { answer: Promise<LookStyle | null>; close(): void } | null {
  const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const abort = new AbortController();
  const { signal } = abort;
  const [videoSrc, pictureSrc] = device === "desktop" ? [PC_VIDEO, PC_PICTURE] : [TOUCH_VIDEO, TOUCH_PICTURE];
  const video = still
    ? null
    : el("video", "", {
        muted: true,
        loop: true,
        playsInline: true,
        preload: "auto",
        src: videoSrc,
        attrs: { muted: "", playsinline: "", "aria-hidden": "true", tabindex: "-1" },
      });
  const picture = el("img", "", { src: pictureSrc, alt: "", hidden: true });
  const canvas = el("canvas", "", { attrs: { "aria-hidden": "true" } });
  const ctx = canvas.getContext("2d");
  const line = el("div", "fl-line", {
    tabIndex: 0,
    attrs: { role: "slider", "aria-label": t("line"), "aria-valuemin": "0", "aria-valuemax": "100" },
  });
  const tags = STYLES.map((s) => el("span", `fl-tag is-${s}`, { attrs: { dir: "auto" } }, graphicsText(s)));
  const stage = el("div", "fl-stage", {}, video, canvas, ...tags, line, picture);
  const cards = STYLES.map((s) =>
    el(
      "button",
      "fl-card",
      { type: "button", onclick: () => finish(s), attrs: first ? {} : { "aria-pressed": String(s === now) } },
      el("strong", "", {}, graphicsText(s)),
      el("span", "", {}, t(s)),
      s === "standard" && device === "phone" && el("em", "", {}, t("recommended")),
    ),
  );
  const title = el("h1", "lx-plate", { id: "fl-title" }, t("title"));
  const dialog = el(
    "dialog",
    "lx-ui fl",
    { attrs: { "aria-labelledby": "fl-title" } },
    el("div", "lx-panel fl-box", {}, title, stage, el("div", "fl-cards", {}, ...cards), el("p", "fl-note", {}, t("later"))),
  );
  if (typeof dialog.showModal != "function" || !ctx) return null;

  let resolve!: (style: LookStyle | null) => void;
  let at = 0.5;
  let held = still;
  let start = 0;
  let frame = 0;
  const answer = new Promise<LookStyle | null>((r) => {
    resolve = r;
  });

  function finish(style: LookStyle | null): void {
    if (signal.aborted) return;
    abort.abort();
    cancelAnimationFrame(frame);
    if (video) {
      video.pause();
      video.removeAttribute("src");
      video.load();
    }
    dialog.close();
    dialog.remove();
    resolve(style);
  }

  function paint(): void {
    const source =
      video && video.readyState >= 2 && !(video.paused && video.currentTime === 0)
        ? video
        : picture.complete && picture.naturalWidth
          ? picture
          : null;
    if (!source) return;
    const width = source === video ? video.videoWidth : picture.naturalWidth;
    const half = (source === video ? video.videoHeight : picture.naturalHeight) / 2;
    const height = half - 2;
    const split = Math.round(at * width);
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    if (split > 0) ctx!.drawImage(source, 0, 1, split, height, 0, 0, split, height);
    if (split < width) ctx!.drawImage(source, split, half + 1, width - split, height, split, 0, width - split, height);
  }

  let drawnAt = "";
  function place(): void {
    const left = `${(at * 100).toFixed(2)}%`;
    if (left === drawnAt) return;
    drawnAt = left;
    line.style.left = left;
    line.setAttribute("aria-valuenow", String(Math.round(at * 100)));
    const width = stage.clientWidth;
    tags.forEach((tag, i) => tag.classList.toggle("is-covered", (i ? 1 - at : at) * width < tag.offsetWidth + 14));
  }

  const tick = (time: number): void => {
    const asleep = power() === "sleep";
    if (asleep) video?.pause();
    whenAwake(() => {
      if (signal.aborted) return;
      frame = requestAnimationFrame(tick);
      if (asleep) play();
    });
    start ||= time;
    if (!held) at = sweep(time - start);
    place();
    paint();
  };
  const play = (): void => {
    if (video?.paused) video.play().catch(() => undefined);
  };
  const drag = (e: PointerEvent): void => {
    held = true;
    const { left, width } = stage.getBoundingClientRect();
    at = along(e.clientX, left, width);
  };
  stage.addEventListener(
    "pointerdown",
    (e) => {
      if (e.button !== 0) return;
      stage.setPointerCapture(e.pointerId);
      drag(e);
      play();
    },
    { signal },
  );
  stage.addEventListener(
    "pointermove",
    (e) => {
      if (stage.hasPointerCapture(e.pointerId)) drag(e);
    },
    { signal },
  );
  document.addEventListener(
    "visibilitychange",
    () => {
      if (!document.hidden) play();
    },
    { signal },
  );
  for (const type of ["keydown", "keyup"] as const) {
    dialog.addEventListener(
      type,
      (e) => {
        e.stopPropagation();
        if (type === "keyup") return;
        if (e.repeat && e.key === "Enter") {
          e.preventDefault();
          return;
        }
        const next = e.target === line ? keyStep(at, e.key) : null;
        const card = cards.indexOf(e.target as HTMLButtonElement);
        if (next === null) {
          if (card >= 0 && /^Arrow/.test(e.key)) {
            cards[1 - card]!.focus();
            e.preventDefault();
          }
        } else {
          held = true;
          at = next;
          e.preventDefault();
        }
      },
      { signal },
    );
  }
  dialog.addEventListener(
    "cancel",
    (e) => {
      e.preventDefault();
      finish(first ? now : null);
    },
    { signal },
  );
  if (!first) {
    dialog.addEventListener(
      "click",
      (e) => {
        if (e.target === dialog) finish(null);
      },
      { signal },
    );
  }
  root.append(dialog);
  dialog.showModal();
  cards[STYLES.indexOf(now)]!.focus();
  frame = requestAnimationFrame(tick);
  play();
  return { answer, close: () => finish(null) };
}
