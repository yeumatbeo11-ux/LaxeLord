const DEFAULTS: Record<string, string> = {
  forward: "KeyW",
  back: "KeyS",
  turnLeft: "KeyA",
  turnRight: "KeyD",
  stepLeft: "KeyQ",
  stepRight: "KeyE",
  jump: "Space",
  use: "KeyF",
  nextTarget: "Tab",
  chat: "Enter",
  autoRun: "NumLock",
  autoAttack: "KeyZ",
  quick1: "Digit1",
  quick2: "Digit2",
  quick3: "Digit3",
  quick4: "Digit4",
  quick5: "Digit5",
  quick6: "Digit6",
  quick7: "Digit7",
  quick8: "Digit8",
  quick9: "Digit9",
  quick0: "Digit0",
  previousTarget: "Shift+Tab",
};

const FIXED: Record<string, string> = {
  Escape: "cancel",
  ArrowUp: "forward",
  ArrowDown: "back",
  ArrowLeft: "turnLeft",
  ArrowRight: "turnRight",
  NumpadEnter: "chat",
  ...Object.fromEntries(Array.from({ length: 10 }, (_, i) => [`Numpad${i}`, `quick${i}`])),
};

const BINDABLE =
  /^(?:Key[A-Z]|F(?:[1-9]|10|12)|Digit\d|Numpad(?:Add|Subtract|Multiply|Divide|Decimal)|Space|Tab|Enter|Backspace|Backquote|Minus|Equal|Bracket(?:Left|Right)|Backslash|Semicolon|Quote|Comma|Period|Slash|Intl(?:Backslash|Ro|Yen)|Insert|Delete|Home|End|NumLock|PageUp|PageDown)$/;
const SHIFT = "Shift+";

export const keyCode = (event: { shiftKey: boolean; code: string }): string => (event.shiftKey ? SHIFT : "") + event.code;

export const allowsShift = (action: string): boolean => action === "previousTarget";

const bindable = (code: string, action: string): boolean =>
  code.startsWith(SHIFT) ? allowsShift(action) && !code.includes("Digit") && BINDABLE.test(code.slice(6)) : BINDABLE.test(code);

const STORAGE_KEY = "laxe.keys";

export type BindResult = { t: "refused" } | { t: "taken"; by: string } | { t: "done" };

class KeyBindings {
  store: Storage | null;
  #defaults = new Map<string, string>(Object.entries(DEFAULTS));
  #custom = new Map<string, string>();
  #codes = new Map<string, string>();
  #actions = new Map<string, string>();
  #listeners = new Set<() => void>();

  constructor(store: Storage | null) {
    this.store = store;
    try {
      const saved: unknown = JSON.parse(store?.getItem(STORAGE_KEY) ?? "{}");
      if (typeof saved === "object" && saved) {
        for (const [action, code] of Object.entries(saved)) {
          if (code === "" || (typeof code === "string" && bindable(code, action))) this.#custom.set(action, code);
        }
      }
    } catch {
    }
    this.#build();
  }

  add(map: Record<string, string>): void {
    for (const [code, action] of Object.entries(map)) this.#defaults.set(action, code);
    this.#build();
  }

  addLoose(actions: string[]): void {
    for (const action of actions) this.#defaults.set(action, "");
    this.#build();
  }

  get actions(): string[] {
    return [...this.#defaults.keys()];
  }

  get changed(): boolean {
    return this.actions.some((a) => this.codeOf(a) !== this.#defaults.get(a));
  }

  codeOf(action: string): string {
    return this.#codes.get(action) ?? "";
  }

  /** Browser autofill and extensions send key events that have no `code`. */
  at(code: string | undefined): string | undefined {
    if (!code) return undefined;
    return (
      this.#actions.get(code) ??
      (code.startsWith(SHIFT) ? this.at(code.slice(6)) : undefined) ??
      (Object.hasOwn(FIXED, code) ? FIXED[code] : undefined)
    );
  }

  bind(action: string, code: string): BindResult {
    if (!bindable(code, action) || !this.#defaults.has(action)) return { t: "refused" };
    const by = this.#actions.get(code);
    if (by !== undefined && by !== action) return { t: "taken", by };
    this.#set([[action, code]]);
    return { t: "done" };
  }

  left(action: string, other: string): string {
    const code = this.codeOf(action);
    return bindable(code, other) ? code : "";
  }

  swap(action: string, code: string): void {
    const by = this.#actions.get(code);
    if (bindable(code, action) && by !== undefined && by !== action && this.#defaults.has(action)) {
      this.#set([
        [action, code],
        [by, this.left(action, by)],
      ]);
    }
  }

  reset(): void {
    this.#custom.clear();
    this.#set([]);
  }

  onChange(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => void this.#listeners.delete(listener);
  }

  tell(): void {
    for (const listener of [...this.#listeners]) listener();
  }

  #set(changes: [string, string][]): void {
    for (const [action, code] of changes) this.#custom.set(action, code);
    for (const [action, code] of [...this.#custom]) if (this.#defaults.get(action) === code) this.#custom.delete(action);
    this.#build();
    try {
      if (this.#custom.size) this.store?.setItem(STORAGE_KEY, JSON.stringify(Object.fromEntries(this.#custom)));
      else this.store?.removeItem(STORAGE_KEY);
    } catch {
    }
    this.tell();
  }

  #build(): void {
    this.#codes = new Map();
    this.#actions = new Map();
    const put = (action: string, code: string): void => {
      if (code === "" || this.#actions.has(code)) return;
      this.#codes.set(action, code);
      this.#actions.set(code, action);
    };
    for (const [action, code] of this.#custom) if (this.#defaults.has(action)) put(action, code);
    for (const [action, code] of this.#defaults) if (!this.#custom.has(action)) put(action, code);
  }
}

export type { KeyBindings };
export const keyBindings = new KeyBindings(
  (() => {
    try {
      return localStorage;
    } catch {
      return null;
    }
  })(),
);
