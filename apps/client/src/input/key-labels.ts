import { setText, el } from "../ui/dom.js";
import { hostText } from "../i18n/texts/host.js";
import { namespace } from "../i18n/i18n.js";
import { keyBindings } from "./bindings.js";

export const quickBarText = namespace("quickbar", {
  bar: "Quick bar {n}",
  next: "Next quick bar",
  previous: "Previous quick bar",
  stand: "Upright bar",
  lie: "Flat bar",
  numberButton: "Button 1 / 2",
  numberButtonDoes: "Other quick bar",
  rows: "Action bars",
  rowsNow: "Action bars on the screen: {n}",
  rowKeys: "Second bar: {second}. Third bar: {third}.",
  shift: "Shift",
  alt: "Alt",
  lowWindow: "This window is too low to show them all.",
});

interface Keyboard {
  getLayoutMap?(): Promise<Map<string, string>>;
}

let layout: Map<string, string> | null = null;

const NAMES: Record<string, string> = {
  Backspace: "Backspace",
  Insert: "Insert",
  Delete: "Delete",
  Home: "Home",
  End: "End",
  NumLock: "Num Lock",
  PageUp: "Page Up",
  PageDown: "Page Down",
  Backquote: "`",
  Minus: "-",
  Equal: "=",
  BracketLeft: "[",
  BracketRight: "]",
  Backslash: "\\",
  Semicolon: ";",
  Quote: "'",
  Comma: ",",
  Period: ".",
  Slash: "/",
  IntlBackslash: "<",
  IntlRo: "Ro",
  IntlYen: "¥",
  NumpadAdd: "Num +",
  NumpadSubtract: "Num -",
  NumpadMultiply: "Num *",
  NumpadDivide: "Num /",
  NumpadDecimal: "Num .",
};

export function keyLabel(code: string): string {
  if (code.startsWith("Shift+")) return `${quickBarText("shift")} + ${keyLabel(code.slice(6))}`;
  if (code === "Space" || code === "Tab" || code === "Enter") return hostText(code.toLowerCase() as "space" | "tab" | "enter");
  if (code.startsWith("Digit")) return code.slice(5);
  const typed = layout?.get(code);
  return typed && /^[!-~\p{Script=Latin}]$/u.test(typed) ? typed.toLocaleUpperCase("en") : (NAMES[code] ?? code.replace(/^Key/, ""));
}

export const actionKeyLabel = (action: string): string => {
  const code = keyBindings.codeOf(action);
  return code && keyLabel(code);
};

export async function loadKeyboardLayout(
  keyboard: Keyboard | undefined = (navigator as Navigator & { keyboard?: Keyboard }).keyboard,
): Promise<void> {
  try {
    if ((layout = (await keyboard?.getLayoutMap?.()) ?? null)) keyBindings.tell();
  } catch {
  }
}

export function keyHint(action: string): HTMLElement {
  const kbd = el("kbd", "only-mouse");
  kbd.dataset.key = action;
  drawHint(kbd);
  return kbd;
}

function drawHint(kbd: HTMLElement): void {
  const label = actionKeyLabel(kbd.dataset.key!);
  setText(kbd, label);
  kbd.hidden = label === "";
}

export function labelQuickBarKeys(root: Element): () => void {
  root.querySelectorAll<HTMLElement>(".lx-quick-slot > kbd").forEach((kbd, i) => {
    kbd.dataset.key = `quick${(i + 1) % 10}`;
  });
  const next = root.querySelector<HTMLElement>(".lx-round.is-next");
  const nextKey = next?.querySelector<HTMLElement>("kbd");
  if (nextKey) nextKey.dataset.key = "nextTarget";
  const draw = (): void => {
    root.querySelectorAll<HTMLElement>("kbd[data-key]").forEach(drawHint);
    const label = next?.getAttribute("aria-label");
    const key = actionKeyLabel("nextTarget");
    if (next && label) next.title = key ? `${label} (${key})` : label;
  };
  draw();
  return keyBindings.onChange(draw);
}
