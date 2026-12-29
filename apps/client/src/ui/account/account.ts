import "../../styles/play/account.css";

import { setText, el, button } from "../dom.js";
import { formatArgs } from "../../i18n/i18n.js";
import { ACCOUNT_TEXT, type AccountText } from "./texts.js";
import { register } from "./api.js";
import { nameProblem, passwordProblems, type PasswordProblem } from "@laxelore/protocol/account-rules.js";

export type { AccountText };
export type AccountEvent = { t: "closed" } | { t: "done"; name: string };

export interface AccountOptions {
  on(e: AccountEvent): void;
  strings?: Partial<AccountText>;
  base?: string;
}

export interface AccountUi {
  mount(parent: HTMLElement): void;
  unmount(): void;
  open(name?: string): void;
  cancel(): boolean;
}

type RuleState = "open" | "met" | "not-met";
const RULE_MARKS: Record<RuleState, string> = { open: "•", met: "✓", "not-met": "✕" };
const SERVER_ERRORS = /^(name_|password_|rate_limited$|unavailable$|offline$)/;

interface Page {
  el: HTMLElement;
  focus(): void;
  cancel(): void;
  stop(): void;
}

function registerPage(name: string, text: AccountText, base: string, close: () => void, done: (name: string) => void): Page {
  const field = (label: string, props: Partial<HTMLInputElement>): { input: HTMLInputElement; row: HTMLLabelElement } => {
    const input = el("input", "lx-input", { spellcheck: false, required: true, ...props, attrs: { autocapitalize: "none", autocorrect: "off" } });
    return { input, row: el("label", "lx-field", {}, el("span", "", {}, label), input) };
  };
  const account = field(text.name, { name: "username", autocomplete: "username", maxLength: 15, value: name });
  const password = field(text.password, { name: "new", type: "password", autocomplete: "new-password" });
  const repeat = field(text.repeat, { name: "repeat", type: "password", autocomplete: "new-password" });
  const secrets = [password.input, repeat.input];
  const inputs = [account.input, ...secrets];
  const show = el("input", "", {
    type: "checkbox",
    onchange: () => {
      for (const input of secrets) input.type = show.checked ? "text" : "password";
    },
  });
  const accountName = (): string => account.input.value.trim();
  const stateOf = (started: boolean, met: boolean): RuleState => (started ? (met ? "met" : "not-met") : "open");
  const rule = (label: string, state: () => RuleState): (() => HTMLLIElement) => {
    const mark = el("b", "", { attrs: { "aria-hidden": "true" } });
    const item = el("li", "", {}, mark, label);
    return () => {
      const now = state();
      item.dataset.state = now;
      setText(mark, RULE_MARKS[now]);
      if (now === "open") item.removeAttribute("aria-label");
      else item.setAttribute("aria-label", formatArgs(now === "met" ? text.met : text.notMet, label));
      return item;
    };
  };
  const passwordRule = (problem: PasswordProblem) => (): RuleState =>
    stateOf(password.input.value !== "", !passwordProblems(password.input.value, accountName()).includes(problem));
  const rules = [
    rule(text.ruleName, () => stateOf(accountName() !== "", nameProblem(accountName()) !== "name_invalid")),
    rule(text.ruleLength, passwordRule("password_length")),
    rule(text.ruleCharacters, passwordRule("password_characters")),
    rule(text.ruleContainsName, () => (accountName() ? passwordRule("password_contains_name")() : "open")),
    rule(text.ruleCommon, passwordRule("password_common")),
    rule(text.ruleSame, () => stateOf(repeat.input.value !== "", repeat.input.value === password.input.value)),
  ];
  const error = el("p", "lx-error", { attrs: { role: "alert" } });
  const submit = el("button", "lx-btn is-main", { type: "submit" }, text.register);
  const form = el(
    "form",
    "lx-panel ac-panel",
    { noValidate: true, method: "post" },
    el("h1", "lx-plate", {}, text.registerTitle),
    el("div", "ac-fields", {}, account.row, password.row, repeat.row),
    el("label", "ac-show", {}, show, text.show),
    el("ul", "ac-rules", { attrs: { "aria-label": text.rules } }, ...rules.map((r) => r())),
    el("div", "ac-state", {}, error),
    el("div", "lx-row", {}, button(text.cancel, "", () => cancel()), submit),
  );
  const root = el("main", "lx-page ac-page", {}, el("div", "lx-logo", { attrs: { role: "img", "aria-label": "LaxeLore" } }), form);
  const fail = (message: string, input?: HTMLInputElement): void => {
    setText(error, message);
    for (const i of inputs) i.toggleAttribute("aria-invalid", i === input);
    input?.focus();
  };
  const problem = (): [string, HTMLInputElement] | null => {
    const nameIssue = nameProblem(accountName());
    const passwordIssue = passwordProblems(password.input.value, accountName())[0];
    if (!accountName()) return [text.nameMissing, account.input];
    if (nameIssue) return [text[nameIssue], account.input];
    if (passwordIssue) return [text[passwordIssue], password.input];
    if (repeat.input.value !== password.input.value) return [text.password_repeat, repeat.input];
    return null;
  };
  let running: AbortController | null = null;
  const busy = (on: boolean): void => {
    for (const input of [...inputs, submit]) input.disabled = on;
    setText(error, on ? text.sending : "");
  };
  form.oninput = () => {
    for (const r of rules) r();
    fail("");
  };
  form.onsubmit = async (e) => {
    e.preventDefault();
    if (running) return;
    const issue = problem();
    if (issue) return fail(...issue);
    const who = accountName();
    const mine = (running = new AbortController());
    busy(true);
    let outcome;
    try {
      outcome = await register(base, who, password.input.value, mine.signal);
    } catch (error_) {
      if (mine.signal.aborted) return;
      throw error_;
    }
    running = null;
    busy(false);
    if (outcome.ok) {
      clearSecrets();
      return done(who);
    }
    const key = SERVER_ERRORS.test(outcome.error) ? (outcome.error as keyof AccountText) : "failed";
    fail(text[key], key.startsWith("name_") ? account.input : key.startsWith("password_") ? password.input : undefined);
  };
  function clearSecrets(): void {
    for (const input of secrets) input.value = "";
  }
  const cancel = (): void => {
    if (!running) return close();
    running.abort();
    running = null;
    busy(false);
    submit.focus();
  };
  return {
    el: root,
    focus() {
      if (matchMedia("(pointer: fine)").matches) (accountName() ? password : account).input.focus();
    },
    cancel,
    stop() {
      running?.abort();
      clearSecrets();
    },
  };
}

export function createAccount(options: AccountOptions): AccountUi {
  const text = { ...ACCOUNT_TEXT, ...options.strings } as AccountText;
  const layer = el("div", "lx-ui ac-ui", { hidden: true });
  let page: Page | null = null;
  let quieted: HTMLElement[] = [];
  let focused: Element | null = null;

  function closeAll(): void {
    page?.stop();
    page = null;
    layer.replaceChildren();
    layer.hidden = true;
    for (const node of quieted) node.inert = false;
    quieted = [];
    if (focused instanceof HTMLElement) focused.focus();
    focused = null;
  }

  layer.addEventListener("keydown", (e) => {
    e.stopPropagation();
    if (e.key === "Escape") ui.cancel();
  });

  const ui: AccountUi = {
    mount(parent) {
      parent.append(layer);
    },
    unmount() {
      closeAll();
      layer.remove();
    },
    open(name = "") {
      if (layer.hidden) {
        focused = document.activeElement;
        quieted = [...(layer.parentElement?.children ?? [])].filter(
          (node): node is HTMLElement => node instanceof HTMLElement && node !== layer && !node.inert,
        );
        for (const node of quieted) node.inert = true;
      }
      layer.hidden = false;
      page?.stop();
      page = registerPage(
        name.trim(),
        text,
        options.base ?? "",
        () => {
          closeAll();
          options.on({ t: "closed" });
        },
        (who) => {
          closeAll();
          options.on({ t: "done", name: who });
        },
      );
      layer.replaceChildren(page.el);
      page.focus();
    },
    cancel() {
      if (!page) return false;
      page.cancel();
      return true;
    },
  };
  return ui;
}
