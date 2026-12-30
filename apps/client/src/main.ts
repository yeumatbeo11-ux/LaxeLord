import "./styles/play/press.css";
import "./styles/play/staff.css";
import "./styles/play/server.css";
import "./styles/play/pages.css";
import "./styles/play/attack-memory.css";
import "./styles/play/styles.css";
import "./styles/play/stick-view.css";
import "./styles/play/index.css";
import "./styles/play/power.css";

import { loadGameData, type GameData } from "./data/game-data.js";
import { createSound } from "./audio/sound.js";
import { watchServerNotices } from "./app/server/moderation.js";
import { GraphicsSettings } from "./engine/graphics-settings.js";
import { FrameLimiter } from "./engine/clock.js";
import { FpsCounter } from "./engine/fps.js";
import { ECO_FPS, power, powerOf, setPower, whenAwake } from "./engine/power.js";
import { steadyTimeout } from "./engine/steady-timer.js";
import { createWorld } from "./engine/world.js";
import { TIP_SOUND_PARTS } from "./app/tips.js";
import { initLanguage } from "./i18n/languages.js";
import { viewportSize } from "./ui/size.js";
import { endpoints } from "./config.js";
import { languageRow } from "./ui/language.js";
import { createUi, type Ui } from "./ui/ui.js";
import { createInput } from "./input/input.js";
import { blockFunctionKeys, isTextField } from "./input/keyboard.js";
import { createSession } from "./session/session.js";
import { CameraSettings } from "./app/camera-settings.js";
import { graphicsRows, soundAndCameraRows } from "./app/settings-rows.js";
import { Veil } from "./app/veil.js";
import { FirstLook } from "./app/first-look.js";
import { EVENT_SOUNDS, ERROR_EVENTS, SOUND_ERROR, clickSounds } from "./audio/ui-sounds.js";
import { InterfaceSize } from "./app/interface-size.js";
import { EdgeTurn } from "./input/edge-turn.js";
import { text } from "./app/messages.js";
import { Fullscreen, cornerButton, fullscreenRows, isInstalled } from "./app/fullscreen.js";
import { Install, installButton } from "./app/install.js";
import { App, type GameWorld } from "./app/app.js";
import { contextLostPrompt } from "./app/context-lost.js";
import { Prompt } from "./app/prompt.js";
import { pickQuality, probeDevice } from "./app/device-quality.js";
import { isOldVersion } from "./app/version.js";
import type { Sound } from "./audio/sound.js";

const ASLEEP_STEP_MS = 250;
/** With 10 pictures a second the game itself still goes on at this rate. */
const ECO_STEPS_PER_SECOND = 30;
const LOST_FRAME_MS = 1000;
const SELECTABLE = ".lx-chat-log, .nw-text, .ac-code, .mod-row, .mod-appeal";

const device = { touch: matchMedia("(pointer: coarse)").matches, installed: isInstalled() };
const fullscreen = new Fullscreen({ ...device, tell: (what) => ui.toast(what === "esc" ? text.fullscreenEsc : text.fullscreenLeave) });

(function (doc: Document) {
  const block = (e: Event): void => {
    if (!isTextField(e.target)) e.preventDefault();
  };
  doc.addEventListener(
    "contextmenu",
    (e) => {
      if (!((e as PointerEvent).pointerType === "touch" && e.target instanceof Element && e.target.closest(SELECTABLE))) block(e);
    },
    { capture: true },
  );
  doc.addEventListener("dragstart", block, { capture: true });
})(document);

const install = new Install({
  ...device,
  explain: () => aboutPrompt.show(text.installTitle, text.installHow, [{ label: text.installClose, main: true, act: () => aboutPrompt.hide() }]),
});
await initLanguage();

const root = document.querySelector<HTMLElement>("#app")!;
const camera = new CameraSettings();
const canvas = Object.assign(document.createElement("canvas"), { id: "world" });
const overlay = Object.assign(document.createElement("div"), { className: "app-overlay" });
root.append(canvas, overlay);
const size = new InterfaceSize(root, device.touch);

let data: GameData | undefined;
const urls = endpoints(location.origin);
const session = createSession({
  urls,
  startEquip: (classId) => data?.classBase(classId)?.startEquip,
});
const input = createInput();
input.attach(canvas, overlay);

const sound = createSound("/fx/");
fetch("/fx/sound.json")
  .then((res) => res.json())
  .then((manifest) => sound.load(manifest))
  .catch((e: unknown) => console.warn("no sound", e));
sound.more?.("/fx/tip", TIP_SOUND_PARTS);

const quality = pickQuality(probeDevice());
const graphics = new GraphicsSettings(quality, new URLSearchParams(location.search).get("quality") === quality);
const { smooth: smoothAtStart } = graphics.look;
if (new URLSearchParams(location.search).get("look") === "reimagined") graphics.extra("style", "reimagined");
let { style: styleAtStart } = graphics.now;

const firstLook = new FirstLook({ root, settings: graphics });
session.onClosed(() => firstLook.cancel());

const ui = createUi({
  fits: (t, max) => session.fits(t, max),
  quality,
  classInfo: (classId) => data?.classBase(classId),
  install: () => installButton(install, "lx-install"),
});
ui.on((e) => {
  if (e.t === "selectChar") fullscreen.entering();
  if (e.t === "login") firstLook.prepare();
});
ui.mount(root);
watchServerNotices(session, root);

(function (ui: Ui, sound: Sound) {
  let waiting = false;
  ui.on(({ t }) => {
    const id = EVENT_SOUNDS[t];
    if (id !== undefined) sound.ui(id);
    if (ERROR_EVENTS.has(t)) waiting = true;
    if (t === "login") {
      import("./assets/ui-sounds.js").then(
        ({ loadPack }) => loadPack(sound),
        (e: unknown) => console.warn("no sounds of the windows", e),
      );
    }
  });
  const show = ui.show.bind(ui);
  ui.show = ((name, state) => {
    if (waiting && state && typeof state === "object" && "error" in state && state.error) sound.ui(SOUND_ERROR);
    waiting = false;
    show(name, state);
  }) as Ui["show"];
})(ui, sound);
root.addEventListener(
  "click",
  (e) => {
    for (const id of clickSounds(e.target)) sound.ui(id);
  },
  { capture: true },
);

const prompt = new Prompt(root);
const gonePrompt = new Prompt(root);
const aboutPrompt = new Prompt(root);
const nextFrame = (): Promise<number> =>
  new Promise((done) => {
    if (!document.hidden) requestAnimationFrame(done);
    // Also for a page hidden while it waits: its frame would come only when it is shown again.
    steadyTimeout(() => done(performance.now()), document.hidden ? 50 : LOST_FRAME_MS);
  });
const edgeTurn: EdgeTurn = new EdgeTurn(canvas, (): boolean => camera.get("edge") && app.host?.asks !== true);

const app: App = new App({
  ui,
  session,
  input,
  prompt,
  nextFrame,
  veil: new Veil(root),
  isOld: () => isOldVersion(),
  reload: () => location.reload(),
  music: (track) => sound.music(track),
  turn: camera.turn,
  edge: (ms) => edgeTurn.turn(ms),
  onward: () => graphics.now.onward && ((navigator as Navigator & { deviceMemory?: number }).deviceMemory ?? 8) >= 4,
  onwardEarly: () => quality === "desktop",
  choose: () => firstLook.ask(),
  loadData: async () => (data = await loadGameData()),
  loadHost: async (game) => {
    const rows = graphicsRows({
      settings: graphics,
      waiting: () => graphics.look.smooth !== smoothAtStart || graphics.now.style !== styleAtStart,
      restart: () => location.reload(),
      compare: () => void firstLook.again(),
    });
    const audio = soundAndCameraRows({ sound, camera });
    const { createHost } = await import("./host/index.js");
    const host = (await createHost({
      ...game,
      sound: (id: number) => sound.ui(id),
      audio: sound,
      speech: { device: quality, settings: () => ({ bubbles: graphics.now.bubbles, npcs: graphics.now.npcTalk }) },
      menu: {
        settings: {
          graphics: [...rows.graphics, ...fullscreenRows(fullscreen, install), rows.note],
          sound: audio.sound,
          controls: audio.camera,
          interface: [languageRow(() => location.reload()), size.row(), ...rows.names],
        },
      },
    }));
    host.mount(root);
    return host;
  },
  loadWorld: async (gameData) => {
    ({ style: styleAtStart } = graphics.now);
    const world = await createWorld({
      canvas,
      quality,
      settings: graphics,
      sound,
      data: gameData,
      onContextLost: contextLostPrompt(gonePrompt, () => text, () => location.reload()),
    });
    const resize = (): void => {
      world.renderer.resize(root.clientWidth, root.clientHeight, devicePixelRatio);
      app.redraw();
    };
    new ResizeObserver(resize).observe(root);
    resize();
    return world as GameWorld;
  },
});

const isUpright = (): boolean => {
  const { width, height } = viewportSize();
  return height >= width && width < 900;
};
const frameLimiter = new FrameLimiter();
const ecoLimiter = new FrameLimiter();
ecoLimiter.fps = ECO_FPS;
let ticking = false;
const tickAsleep = (): void => {
  ticking = power() === "sleep";
  if (!ticking) return;
  app.frame(performance.now(), true);
  steadyTimeout(tickAsleep, ASLEEP_STEP_MS);
};
const applyPower = (): void => {
  const next = powerOf(document.hidden, document.hasFocus(), graphics.now.unfocused);
  // Up to date before the first picture, which would otherwise make up for the last quarter second.
  if (power() === "sleep" && next !== "sleep") app.frame(performance.now(), true);
  app.rest(next === "sleep" || isUpright());
  root.classList.toggle("is-asleep", next === "sleep");
  frameLimiter.fps = next === "eco" ? Math.min(graphics.fps || ECO_STEPS_PER_SECOND, ECO_STEPS_PER_SECOND) : graphics.fps;
  setPower(next);
  if (!ticking) tickAsleep();
};
document.addEventListener("visibilitychange", applyPower);
for (const type of ["focus", "blur", "resize"]) addEventListener(type, applyPower);
blockFunctionKeys(window, () => app.inside);
app.start();

const fpsMeter = new FpsCounter();
const applySettings = (): void => {
  applyPower();
  fpsMeter.el.hidden = !graphics.now.showFps;
};
root.querySelector(".lx-ui")!.append(fpsMeter.el, cornerButton(fullscreen) ?? "");
graphics.onChange(applySettings);
applySettings();
whenAwake(() =>
  requestAnimationFrame(function loop(now) {
    whenAwake(() => requestAnimationFrame(loop));
    if (!frameLimiter.due(now)) return;
    const draws = power() !== "eco" || ecoLimiter.due(now);
    app.frame(now, !draws);
    if (draws) fpsMeter.frame(now);
  }),
);
dispatchEvent(new Event("laxe:started"));
if (new URLSearchParams(location.search).has("debug")) {
  void import("./app/debug.js").then(({ debug }) => debug(root, app, quality));
}
