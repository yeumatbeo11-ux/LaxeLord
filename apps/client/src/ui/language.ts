import { namespace } from "../i18n/i18n.js";
import { allLanguages, chooseLanguage, currentLanguageCode, detectedLanguage, languages, type LanguageEntry } from "../i18n/languages.js";
import { APP_TEXTS } from "../app/texts.js";
import { button, el } from "./dom.js";

const app = namespace("app", APP_TEXTS);

export function languageSelect(changed: () => void): HTMLSelectElement {
  const options = (list: LanguageEntry[]): HTMLOptionElement[] =>
    list.map((l) => el("option", "", { value: l.code, lang: l.locale.split("-u-")[0]! }, l.name));
  const select = el(
    "select",
    "lx-drop lx-language-select",
    { title: app("language"), attrs: { "aria-label": app("language") } },
    ...options(languages()),
  );
  select.value = currentLanguageCode();
  select.onchange = () => {
    chooseLanguage(select.value);
    changed();
  };
  void allLanguages().then((list) => {
    if (list.length > select.options.length) {
      select.append(...options(list.slice(select.options.length)));
      select.value = detectedLanguage();
    }
  });
  return select;
}

export function languageRow(restart: () => void): HTMLDivElement {
  const note = el(
    "div",
    "lx-language-note",
    { hidden: true, attrs: { role: "status" } },
    el("p", "", {}, app("languageRestart")),
    button(app("restart"), "is-main", restart),
  );
  const select = languageSelect(() => {
    note.hidden = select.value === currentLanguageCode();
  });
  return el("div", "lx-language-row", {}, el("label", "", {}, el("span", "", {}, app("language")), select), note);
}
