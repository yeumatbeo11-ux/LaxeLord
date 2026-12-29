import { button } from "../ui/dom.js";
import { text } from "./messages.js";

interface InstallPromptEvent extends Event {
  prompt(): Promise<unknown>;
}

const isAppleTouch = ({ userAgent, maxTouchPoints }: Navigator): boolean =>
  /iPhone|iPad|iPod/.test(userAgent) || (/Macintosh/.test(userAgent) && maxTouchPoints > 1);

export interface InstallOptions {
  touch: boolean;
  installed: boolean;
  win?: Window;
  explain: () => void;
}

export class Install {
  private event: InstallPromptEvent | null = null;
  private readonly apple: boolean;
  private readonly heard = new Set<() => void>();

  constructor(private readonly options: InstallOptions) {
    const { touch, installed, win = window } = options;
    const can = touch && !installed;
    this.apple = can && isAppleTouch(win.navigator);
    if (can) {
      win.addEventListener("beforeinstallprompt", (e) => {
        e.preventDefault();
        this.set(e as InstallPromptEvent);
      });
      win.addEventListener("appinstalled", () => this.set(null));
    }
  }

  get possible(): boolean {
    return this.apple || this.event !== null;
  }

  onChange(f: () => void): void {
    this.heard.add(f);
  }

  start(): void {
    const e = this.event;
    if (e) {
      this.set(null);
      e.prompt().catch(() => undefined);
    } else if (this.apple) this.options.explain();
  }

  private set(e: InstallPromptEvent | null): void {
    this.event = e;
    for (const f of this.heard) f();
  }
}

export function installButton(install: Install, className = ""): HTMLButtonElement {
  const b = button(text.install, className, () => install.start());
  const draw = (): void => {
    b.hidden = !install.possible;
  };
  install.onChange(draw);
  draw();
  return b;
}
