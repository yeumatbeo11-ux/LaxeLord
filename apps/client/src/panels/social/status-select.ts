import { el } from "../../ui/dom.js";
import { FriendStatus, type FriendStatusName } from "./protocol.js";
import type { SocialStore } from "./social-store.js";

export class StatusSelect {
  model: SocialStore;
  el: HTMLElement;
  #select: HTMLSelectElement;
  #byPointer = false;

  constructor(model: SocialStore) {
    this.model = model;
    this.#select = el(
      "select",
      "lx-drop",
      {
        id: "sx-status",
        onchange: () => {
          model.setStatus(this.#select.value as FriendStatusName);
          if (this.#byPointer) this.#select.blur();
        },
      },
      ...(Object.keys(FriendStatus) as FriendStatusName[]).map((status) =>
        el("option", "", { value: status }, model.statusName(status)),
      ),
    );
    this.#select.addEventListener("pointerdown", () => {
      this.#byPointer = true;
    });
    this.#select.addEventListener("keydown", () => {
      this.#byPointer = false;
    });
    this.el = el("div", "sx-status", {}, el("label", "", { htmlFor: "sx-status" }, model.text.myStatus), this.#select);
  }

  draw(): void {
    if (this.#select.value !== this.model.status) this.#select.value = this.model.status;
  }
}
