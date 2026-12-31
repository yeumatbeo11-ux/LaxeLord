import { button, el } from "../../ui/dom.js";
import { namespace, number } from "../../i18n/i18n.js";
import { decodeDuelFlags, DEFAULT_DUEL_SETUP, encodeDuelFlags, type DuelSetup } from "./duel-protocol.js";
import { duelTextDefaults } from "./texts.js";

export const duelText = namespace("duel", duelTextDefaults);

export const minutesText = (seconds: number): string => duelText("minutes", { n: number(Math.round(seconds / 6) / 10) });

/** Without "bet": the server refuses bets (its game/duels/service.ts). */
export const DUEL_KINDS: DuelSetup["kind"][] = ["normal", "practice"];
export const DUEL_TIMES: DuelSetup["time"][] = ["limit", "none"];

export const winsText = (wins: number): string => duelText(wins === 2 ? "twoWins" : "oneWin");

export const timeLeftText = (seconds: number): string => `${duelText("timeLeft")}: ${number(seconds)}`;

export function duelSummary(flags: number, limit: number | null): string {
  const setup = decodeDuelFlags(flags);
  return setup && limit !== null
    ? [setup.time === "none" ? duelText("noLimit") : minutesText(limit), duelText(setup.kind), winsText(setup.wins)].join(" \xB7 ")
    : "";
}

export interface DuelSetupOptions {
  limit: number;
  intro: string;
  have: string;
  challenge: string;
  cancel: string;
  send(bet: number, flags: number): void;
  close(): void;
  toast(text: string): void;
}

export function duelSetupForm(options: DuelSetupOptions): HTMLFormElement {
  const setup: DuelSetup = { ...DEFAULT_DUEL_SETUP };
  const group = <T extends string | number>(
    name: string,
    legend: string,
    values: T[],
    label: (value: T) => string,
    checked: T,
    pick: (value: T) => void,
  ): HTMLElement =>
    el(
      "fieldset",
      "du-choice",
      {},
      el("legend", "", {}, legend),
      el(
        "div",
        "du-options",
        {},
        ...values.map((value) =>
          el(
            "label",
            "",
            {},
            el("input", "", {
              type: "radio",
              name: `du-${name}`,
              value: String(value),
              checked: value === checked,
              onchange: () => {
                pick(value);
                update();
              },
            }),
            el("span", "", {}, label(value)),
          ),
        ),
      ),
    );
  const stake: HTMLInputElement = el("input", "lx-input", {
    type: "text",
    inputMode: "numeric",
    maxLength: 10,
    autocomplete: "off",
    enterKeyHint: "go",
    oninput: () => {
      stake.value = stake.value.replace(/\D/g, "");
    },
  });
  const stakeField = el("label", "lx-field du-stake", {}, el("span", "", {}, `${duelText("stake")} \xB7 ${options.have}`), stake);
  const note = el("p", "du-note", {}, duelText("practiceNote"));
  const update = (): void => {
    stakeField.hidden = setup.kind !== "bet";
    note.hidden = setup.kind !== "practice";
  };
  const form = el(
    "form",
    "du-setup",
    {},
    el("p", "du-intro", {}, options.intro),
    group(
      "time",
      duelText("time"),
      DUEL_TIMES,
      (time) => (time === "none" ? duelText("noLimit") : minutesText(options.limit)),
      setup.time,
      (time) => {
        setup.time = time;
      },
    ),
    group("kind", duelText("kind"), DUEL_KINDS, (kind) => duelText(kind), setup.kind, (kind) => {
      setup.kind = kind;
    }),
    group("wins", duelText("victory"), [1, 2] as DuelSetup["wins"][], winsText, setup.wins, (wins) => {
      setup.wins = wins;
    }),
    stakeField,
    note,
    el(
      "div",
      "lx-row",
      {},
      el("button", "lx-btn is-main", { type: "submit" }, options.challenge),
      button(options.cancel, "", () => options.close()),
    ),
  );
  form.onkeydown = (event) => {
    if (event.key.startsWith("Arrow") || event.key === " " || event.key === "Enter") event.stopPropagation();
  };
  form.onsubmit = (event) => {
    event.preventDefault();
    const bet = setup.kind === "bet" ? Number(stake.value) : 0;
    if (setup.kind === "bet" && bet <= 0) {
      options.toast(duelText("stakeFirst"));
      stake.focus();
    } else options.send(bet, encodeDuelFlags(setup));
  };
  update();
  return form;
}
