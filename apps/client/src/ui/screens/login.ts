import { setText, el, button } from "../dom.js";
import { plate, errorLine } from "../widgets.js";
import { languageSelect } from "../language.js";
import type { LoginState, Screen, UiContext } from "../context.js";

export function loginScreen({ text, emit, openAccount, install }: UiContext): Screen<LoginState> {
  const field = (label: string, props: Partial<HTMLInputElement>): { input: HTMLInputElement; row: HTMLLabelElement } => {
    const input = el("input", "lx-input", { maxLength: 15, spellcheck: false, ...props, attrs: { autocapitalize: "none", autocorrect: "off" } });
    return { input, row: el("label", "lx-field", {}, el("span", "", {}, label), input) };
  };
  const account = field(text.account, { name: "account", autocomplete: "username" });
  const password = field(text.password, { name: "password", type: "password", autocomplete: "current-password" });
  const error = errorLine();
  const submit = el("button", "lx-btn", { type: "submit" }, text.login);
  const form = el("form", "lx-login-frame", { noValidate: true }, plate(text.loginTitle), account.row, password.row, error, submit);
  form.onsubmit = (e) => {
    e.preventDefault();
    if (submit.disabled) return;
    const name = account.input.value.trim();
    setText(error, name ? (password.input.value ? "" : text.passwordMissing) : text.accountMissing);
    if (!name || !password.input.value) (name ? password : account).input.focus();
    else {
      submit.disabled = true;
      setText(submit, text.loggingIn);
      emit({ t: "login", account: name, password: password.input.value });
    }
  };
  const register = button(text.createAccount, "", () => {
    register.disabled = true;
    openAccount(account.input.value)
      .catch(() => setText(error, text.accountFailed))
      .finally(() => {
        register.disabled = false;
      });
  });
  return {
    el: el(
      "main",
      "lx-page lx-login",
      {},
      el("div", "lx-language", {}, install?.(), languageSelect(() => location.reload())),
      el("div", "lx-logo", { attrs: { role: "img", "aria-label": "LaxeLore" } }),
      form,
      el("div", "lx-row lx-login-more", {}, register),
    ),
    update(state) {
      submit.disabled = false;
      setText(submit, text.login);
      setText(error, state.error ?? "");
      if (state.error) password.input.select();
      else if (matchMedia("(pointer: fine)").matches) (account.input.value ? password : account).input.focus();
    },
  };
}
