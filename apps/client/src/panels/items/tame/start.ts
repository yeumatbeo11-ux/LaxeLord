import { tameInbox, TAME_MESSAGE } from "../../../fx/taming-state.js";
import { whenAwake } from "../../../engine/power.js";
import { facingToYaw } from "../../../game/coords.js";
import { joinFrame } from "@laxelore/protocol/frames.js";
import { TAME_JSON_OFFSET } from "./frames.js";
import { leanOfKey, Taming } from "./taming.js";
import { TameView } from "./view.js";

export interface TameGame {
  sim(): {
    self?: { id: number } | null;
    entity(id: number): { pos: { x: number; y: number }; facing: number; anim: string } | null | undefined;
  } | null | undefined;
  ui: { chatLine(kind: string, from: string, text: string): void };
  face?: (id: number, yaw: number) => void;
  scene?: { camera: { matrixWorld: { elements: ArrayLike<number> } }; flash(id: number, amount: number): void } | null;
  cameraYaw?: () => number;
  session: { sendRaw(bytes: Uint8Array): void };
  sound?: (id: number) => void;
  intent(intent: { t: "stop" }): void;
}

export function startTaming(game: TameGame, { close }: { close: () => void }): void {
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  const sim = () => game.sim();
  const view = new TameView((text) => game.ui.chatLine("notice", "", text));
  const taming = new Taming(
    {
      me: () => sim()?.self?.id ?? 0,
      at: (id) => {
        const entity = sim()?.entity(id);
        return entity ? { x: entity.pos.x, y: entity.pos.y, facing: entity.facing, moves: entity.anim !== "idle" } : null;
      },
      face: (id, yaw) => game.face?.(id, yaw),
      view: () => {
        const m = game.scene?.camera.matrixWorld.elements;
        return m ? Math.atan2(-m[8]!, -m[10]!) : facingToYaw(game.cameraYaw?.() ?? 0);
      },
      shine: (id, amount) => game.scene?.flash(id, amount),
      send: (body) => game.session.sendRaw(joinFrame({ id: TAME_MESSAGE, body })),
      sound: (id) => game.sound?.(id),
      halt: () => {
        close();
        (document.activeElement as HTMLElement | null)?.blur?.();
        window.dispatchEvent(new Event("blur"));
        game.intent({ t: "stop" });
      },
      still: () => reduced.matches,
    },
    view,
  );
  const receive = (tameInbox.receive = (message) => taming.receive((message as { body: Uint8Array }).body, performance.now()));
  for (const message of tameInbox.waiting.splice(0)) receive(message);
  const onKey = (event: KeyboardEvent, down: boolean): void => {
    if (down) {
      if (
        event.ctrlKey ||
        event.altKey ||
        event.metaKey ||
        /^F\d+$/.test(event.code) ||
        !taming.takes(event.code, event.repeat, performance.now())
      )
        return;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (!event.repeat) taming.key(event.code, leanOfKey(event.code), true);
    } else taming.key(event.code, 0, false);
  };
  addEventListener("keydown", (event) => onKey(event, true), { capture: true });
  addEventListener("keyup", (event) => onKey(event, false), { capture: true });
  addEventListener("blur", () => taming.letGo());
  let hello: unknown = null;
  const frame = (now: number): void => {
    whenAwake(() => requestAnimationFrame(frame));
    const current = sim();
    if (current?.self && current !== hello) {
      hello = current;
      game.session.sendRaw(
        joinFrame({
          id: TAME_MESSAGE,
          body: (function () {
            const bytes = new Uint8Array(16);
            const data = new DataView(bytes.buffer);
            data.setUint32(0, bytes.byteLength + 4, true);
            data.setUint32(TAME_JSON_OFFSET, 2, true);
            return bytes;
          })(),
        }),
      );
    }
    const hud = document.querySelector(".lx-hud");
    if (hud && view.el.parentElement !== hud) hud.append(view.el);
    if (!sim()?.self && taming.mine) taming.clear();
    taming.frame(now);
  };
  requestAnimationFrame(frame);
}
