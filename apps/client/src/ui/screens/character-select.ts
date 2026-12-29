import { classNames } from "../classes.js";
import { formatArgs } from "../../i18n/i18n.js";
import { emblem, plate, errorLine } from "../widgets.js";
import { setText, el, button } from "../dom.js";
import { lookOf, type Figure } from "../figures.js";
import { warmLoadingArt } from "./loading-art.js";
import type { Slot } from "../../session/session.js";
import type { CharSelectState, Screen, UiContext } from "../context.js";

export function characterSelectScreen({ text, emit, figures }: UiContext): Screen<CharSelectState> {
  let chars: Slot[] = [];
  let chosen: number | null = null;
  const shown = new Map<number, Figure>();
  const slots = el("div", "lx-slots", { attrs: { role: "radiogroup", "aria-label": text.selectTitle } });
  const error = errorLine();
  const hint = el("p", "lx-hint");
  const enter = button(text.enter, "is-main", () => {
    if (chosen !== null) emit({ t: "selectChar", charId: chosen });
  });
  const remove = button(text.delete, "", () => {
    password.value = "";
    setText(missing, "");
    confirm.hidden = false;
    password.focus();
  });
  const create = button(text.newCharacter, "", () => emit({ t: "openCreate" }));
  const ask = el("p");
  const password = el("input", "lx-input", { type: "password", name: "password", maxLength: 15, autocomplete: "current-password" });
  const missing = errorLine();
  const cancel = button(text.cancel, "", () => {
    password.value = "";
    confirm.hidden = true;
    remove.focus();
  });
  const confirm = el(
    "div",
    "lx-shade",
    { hidden: true, attrs: { role: "alertdialog", "aria-modal": "true", "aria-label": text.deleteTitle } },
    el(
      "form",
      "lx-panel lx-dialog",
      {
        noValidate: true,
        onsubmit: (e: SubmitEvent) => {
          e.preventDefault();
          if (!password.value) {
            setText(missing, text.passwordMissing);
            return password.focus();
          }
          confirm.hidden = true;
          if (chosen !== null) emit({ t: "deleteChar", charId: chosen, password: password.value });
          password.value = "";
        },
      },
      plate(text.deleteTitle),
      ask,
      el("label", "lx-field", {}, el("span", "", {}, text.password), password),
      missing,
      el(
        "div",
        "lx-row",
        {},
        cancel,
        el("button", "lx-btn is-danger", { type: "submit" }, text.deleteYes),
      ),
    ),
  );
  confirm.onkeydown = (e) => {
    if (e.key === "Escape") cancel.click();
  };
  const choose = (charId: number | null): void => {
    chosen = charId;
    const mapId = chars.find((c) => c.charId === charId)?.mapId;
    if (mapId !== undefined) warmLoadingArt(mapId);
    for (const slot of slots.querySelectorAll<HTMLElement>("[role=radio]")) {
      const on = slot.dataset.id === String(charId);
      slot.setAttribute("aria-checked", String(on));
      slot.tabIndex = on ? 0 : -1;
    }
    enter.disabled = remove.disabled = charId === null;
    ask.textContent = formatArgs(text.deleteAsk, chars.find((c) => c.charId === charId)?.name ?? "");
  };
  slots.onkeydown = (e) => {
    const step = ({ ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 } as Record<string, number>)[e.key];
    if (!step || chars.length === 0) return;
    e.preventDefault();
    const at = chars.findIndex((c) => c.charId === chosen);
    const next = chars[(at + step + chars.length) % chars.length]!;
    choose(next.charId);
    slots.querySelector<HTMLElement>("[aria-checked=true]")?.focus();
  };
  return {
    el: el(
      "main",
      "lx-page lx-camp lx-select",
      {},
      plate(text.selectTitle),
      slots,
      hint,
      error,
      el("div", "lx-bar", {}, button(text.logout, "", () => emit({ t: "back" })), remove, enter, create),
      confirm,
    ),
    update(state) {
      const before = chars;
      chars = [...state.chars].sort((a, b) => a.slot - b.slot);
      const added =
        before.length > 0 && chars.length === before.length + 1 ? chars.find((c) => !before.some((b) => b.charId === c.charId)) : undefined;
      confirm.hidden = true;
      for (const [charId, figure] of shown) {
        if (!chars.some((c) => c.charId === charId)) {
          figure.close();
          shown.delete(charId);
        }
      }
      slots.replaceChildren(
        ...Array.from({ length: 5 }, (_, i) => {
          const char = chars[i];
          if (!char) {
            return el(
              "button",
              "lx-slot is-empty",
              { type: "button", onclick: () => emit({ t: "openCreate" }) },
              el("span", "lx-plus", { attrs: { "aria-hidden": "true" } }, "+"),
              el("span", "", {}, text.emptySlot),
            );
          }
          let figure = shown.get(char.charId);
          if (!figure) shown.set(char.charId, (figure = figures.make(char.name)));
          figure.show(lookOf(char));
          const slot = el(
            "button",
            "lx-slot",
            {
              type: "button",
              attrs: {
                role: "radio",
                "aria-label": `${char.name}, ${classNames[((char.classId - 1) % 8) + 1]}, ${formatArgs(text.level, char.level)}`,
              },
            },
            emblem(char.classId),
            figure.el,
            el("strong", "", {}, char.name),
            el("span", "", {}, classNames[((char.classId - 1) % 8) + 1] ?? ""),
            el("span", "lx-level", {}, formatArgs(text.level, char.level)),
          );
          slot.dataset.id = String(char.charId);
          slot.onclick = () => choose(char.charId);
          slot.ondblclick = () => emit({ t: "selectChar", charId: char.charId });
          return slot;
        }),
      );
      create.disabled = chars.length >= 5;
      setText(hint, chars.length === 0 ? text.noCharacters : "");
      setText(error, state.error ?? "");
      choose(added?.charId ?? (chars.some((c) => c.charId === chosen) ? chosen : (chars[0]?.charId ?? null)));
    },
    close() {
      for (const figure of shown.values()) figure.close();
    },
  };
}
