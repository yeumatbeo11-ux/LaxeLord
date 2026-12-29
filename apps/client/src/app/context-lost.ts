import type { APP_TEXTS } from "./texts.js";
import type { Prompt } from "./prompt.js";

const GRAPHICS_GONE_MS = 1e4;

export function contextLostPrompt(
  prompt: Prompt,
  text: () => { readonly [K in keyof typeof APP_TEXTS]: string },
  restart: () => void,
): (lost: boolean) => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const gone = (): void => {
    if (document.hidden) timer = setTimeout(gone, GRAPHICS_GONE_MS);
    else prompt.show("LaxeLore", text().graphicsGone, [{ label: text().restart, main: true, act: restart }]);
  };
  return (lost) => {
    clearTimeout(timer);
    if (lost) {
      prompt.show("LaxeLore", text().graphicsLost, []);
      timer = setTimeout(gone, GRAPHICS_GONE_MS);
    } else prompt.hide();
  };
}
