export interface PromptAction {
  label: string;
  main?: boolean;
  act: () => void;
}

function make(tag: string, className: string, text = ""): HTMLElement {
  const node = document.createElement(tag);
  node.className = className.trim();
  node.textContent = text;
  return node;
}

export class Prompt {
  readonly el = document.createElement("div");

  constructor(root: HTMLElement) {
    this.el.className = "lx-ui app-prompt";
    this.el.hidden = true;
    root.append(this.el);
  }

  get open(): boolean {
    return !this.el.hidden;
  }

  show(title: string, text: string, actions: PromptAction[]): void {
    const shade = make("div", "lx-shade");
    const panel = make("div", "lx-panel lx-dialog");
    const row = make("div", "lx-row");
    shade.setAttribute("role", "alertdialog");
    shade.setAttribute("aria-label", title);
    const buttons = actions.map(({ label, main, act }) => {
      const b = make("button", `lx-btn ${main ? "is-main" : ""}`, label) as HTMLButtonElement;
      b.type = "button";
      b.onclick = act;
      return b;
    });
    row.append(...buttons);
    panel.append(make("h1", "lx-plate", title), make("p", "", text), ...(buttons.length ? [row] : []));
    shade.append(panel);
    this.el.replaceChildren(shade);
    this.el.hidden = false;
    (buttons.find((_, i) => actions[i]!.main) ?? buttons[0])?.focus();
  }

  hide(): void {
    this.el.hidden = true;
    this.el.replaceChildren();
  }
}
