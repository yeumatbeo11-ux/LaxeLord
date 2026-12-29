import { el } from "../../ui/dom.js";
import { currentLanguage, namespace } from "../../i18n/i18n.js";

export const translateTextDefaults = {
  title: "Translation",
  chat: "Translate the chat",
  skip: "Do not translate from:",
  share: "My lines may be translated for others",
  note: "The text of a line goes to the translation service of Microsoft, without your name. Whispers go there only when you ask for it.",
  hello:
    "Chat in other languages is now translated by a service of Microsoft, and so are your lines for others. The small sign on a line shows the original. You can switch both off in the settings, under Chat & social.",
  from: "Translated from: {language}.",
  translated: "Translated.",
  original: "This is the original.",
  showOriginal: "Show the original",
  showTranslation: "Show the translation",
  translate: "Translate",
  goesOut: "The text of this whisper then goes to a translation service.",
  busy: "Translating\u2026",
  none: "No translation.",
};

export const translateText = namespace("translate", translateTextDefaults);

export function languageName(code: string | null | undefined): string {
  if (!code) return "";
  try {
    return new Intl.DisplayNames([currentLanguage().locale], { type: "language", fallback: "none" }).of(code) ?? "";
  } catch {
    return "";
  }
}

export function translationSign(
  language: string | null | undefined,
  translated: boolean,
  onclick: () => void,
): HTMLButtonElement {
  const name = languageName(language);
  const title = `${
    translated ? (name ? translateText("from", { language: name }) : translateText("translated")) : translateText("original")
  } ${translateText(translated ? "showOriginal" : "showTranslation")}`;
  return el(
    "button",
    `tl-sign${translated ? "" : " is-original"}`,
    { type: "button", dir: "ltr", title, onclick, attrs: { "aria-label": title } },
    language ? language.split("-")[0]!.toUpperCase() : "\u21C4",
  );
}

export function translateNotice(
  root: ParentNode,
  lines: string[],
  text: Node | string,
  language: string | null | undefined,
): void {
  const shown = [...root.querySelectorAll<HTMLElement>(".lx-notices p")];
  const [first, ...rest] = lines.flatMap((line) => shown.find((p) => p.textContent === line) ?? []);
  if (first) {
    first.dir = "auto";
    first.replaceChildren(text, el("span", "tl-sign", { dir: "ltr" }, language ? language.split("-")[0]!.toUpperCase() : "\u21C4"));
    for (const extra of rest) extra.remove();
  }
}

export function translateAsk(agreed: () => boolean, ask: () => void): HTMLSpanElement {
  const box = el("span", "tl-ask", { dir: document.documentElement.dir === "rtl" ? "rtl" : "ltr" });
  const action = (label: string, onclick: () => void): HTMLButtonElement => el("button", "", { type: "button", onclick }, label);
  box.append(
    action(translateText("translate"), () => {
      if (agreed()) ask();
      else {
        box.replaceChildren(el("span", "", {}, translateText("goesOut")), action(translateText("translate"), ask));
        box.scrollIntoView?.({ block: "nearest" });
      }
    }),
  );
  return box;
}

export const translateNote = (key: "busy" | "none"): HTMLSpanElement =>
  el("span", "tl-ask", { dir: "auto" }, translateText(key));
