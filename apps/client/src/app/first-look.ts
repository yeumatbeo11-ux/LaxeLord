import { supportsReimagined } from "./supported.js";
import type { GraphicsSettings } from "../engine/graphics-settings.js";
import type { LookStyle } from "../ui/screens/first-look.js";

const LOOK_LOAD_TIMEOUT_MS = 4e3;

type LookScreen = typeof import("../ui/screens/first-look.js");

const shouldAskLook = (settings: GraphicsSettings, search: string): boolean => {
  const params = new URLSearchParams(search);
  return params.get("look") === "ask" || (!settings.chosen && !params.has("debug"));
};

export interface FirstLookOptions {
  root: HTMLElement;
  settings: GraphicsSettings;
  search?: string;
  can?: () => boolean;
  load?: () => Promise<LookScreen>;
}

export class FirstLook {
  o: FirstLookOptions;
  screen: Promise<LookScreen | null> | null = null;
  open: { answer: Promise<LookStyle | null>; close(): void } | null = null;
  done = false;

  constructor(o: FirstLookOptions) {
    this.o = o;
  }

  get due(): boolean {
    return !this.done && shouldAskLook(this.o.settings, this.o.search ?? location.search);
  }

  load(): Promise<LookScreen | null> {
    return (this.screen ??= (this.o.load ?? (() => import("../ui/screens/first-look.js")))().catch((e: unknown) => {
      console.warn("no choice of looks", e);
      return (this.screen = null);
    }));
  }

  prepare(): void {
    if (this.due) void this.load();
  }

  async ask(): Promise<void> {
    if (!this.due || !(this.o.can ?? supportsReimagined)()) return;
    const screen = await Promise.race([this.load(), new Promise<null>((done) => setTimeout(done, LOOK_LOAD_TIMEOUT_MS, null))]);
    if (screen) await this.show(screen, true);
  }

  async again(): Promise<void> {
    const screen = await this.load();
    if (screen && !this.open) await this.show(screen, false);
  }

  cancel(): void {
    this.open?.close();
  }

  async show(screen: LookScreen, first: boolean): Promise<void> {
    const { root, settings } = this.o;
    const open = screen.openFirstLook({ root, device: settings.device, now: settings.now.style, first });
    if (!open) return;
    this.open = open;
    const answer = await open.answer;
    this.open = null;
    if (!answer) return;
    this.done = true;
    if (first || answer !== settings.now.style) settings.extra("style", answer);
  }
}
