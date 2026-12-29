import { button, el } from "../../ui/dom.js";
import { CHAT_GROUPS, isDefaultTab, resetTab, setTabGroup, tabShowsGroup, type ChatGroup } from "./chat-filters.js";
import { chatlogText } from "./texts.js";

export interface ChatSettingsOptions {
  tab(): string;
  name(group: string): string;
  world(): boolean;
  changed(): void;
  closed(): void;
}

export class ChatSettings {
  options: ChatSettingsOptions;
  wrench = el("button", "cl-wrench", {
    type: "button",
    title: chatlogText("settings"),
    onclick: () => {
      if (!this.close()) this.#open();
    },
    attrs: { "aria-label": chatlogText("settings"), "aria-expanded": "false" },
  });
  el: HTMLElement;
  #title = el("h3", "cl-title");
  #boxes = new Map<ChatGroup, HTMLInputElement>();
  #reset: HTMLButtonElement;

  constructor(options: ChatSettingsOptions) {
    this.options = options;
    const rows = CHAT_GROUPS.map((group) => {
      const label =
        group === "normal"
          ? chatlogText("general")
          : group === "system"
            ? chatlogText("system")
            : group === "combat"
              ? chatlogText("combatLines")
              : options.name(group);
      const box = el("input", "", {
        type: "checkbox",
        onchange: () => {
          setTabGroup(options.tab(), group, box.checked);
          this.#changed();
        },
      });
      this.#boxes.set(group, box);
      return el("label", "cl-row", { attrs: { "data-group": group } }, box, el("span", "", {}, label));
    });
    this.#reset = button(chatlogText("standard"), "cl-small", () => {
      resetTab(options.tab());
      this.#changed();
      this.#first.focus();
    });
    this.el = el(
      "section",
      "cl",
      { hidden: true, attrs: { "aria-label": chatlogText("settings") } },
      this.#title,
      el("div", "cl-rows", {}, ...rows),
      el("div", "cl-foot", {}, this.#reset, button(chatlogText("done"), "cl-small is-main", () => void this.close())),
    );
    this.el.addEventListener("keydown", (event) => {
      if (event.key === "Escape") {
        event.preventDefault();
        this.close();
      }
      if (event.key !== "Tab") event.stopPropagation();
    });
  }

  get #first(): HTMLInputElement {
    return this.#boxes.get("normal")!;
  }

  #open(): void {
    this.el.hidden = false;
    this.wrench.setAttribute("aria-expanded", "true");
    this.draw();
    this.#first.focus();
  }

  close(): boolean {
    return (
      !this.el.hidden &&
      ((this.el.hidden = true), this.wrench.setAttribute("aria-expanded", "false"), this.options.closed(), true)
    );
  }

  #changed(): void {
    this.draw();
    this.options.changed();
  }

  draw(): void {
    if (this.el.hidden) return;
    const tab = this.options.tab();
    this.#title.textContent = chatlogText("settingsOf", { tab: this.options.name(tab) });
    for (const [group, box] of this.#boxes) box.checked = tabShowsGroup(tab, group);
    this.#boxes.get("world")!.parentElement!.hidden = !this.options.world();
    this.#reset.disabled = isDefaultTab(tab);
  }
}
