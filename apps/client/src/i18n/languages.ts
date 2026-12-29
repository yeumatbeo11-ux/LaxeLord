import { defaultLanguage, fetchTexts, setLanguage, type Language } from "./i18n.js";

export interface LanguageMeta {
  name: string;
  locale: string;
  dir: "ltr" | "rtl";
  order: number;
  fonts?: string;
}
export interface LanguageEntry extends LanguageMeta {
  code: string;
}

type Texts = Record<string, Record<string, string>>;

const STORAGE_KEY = "laxelore.lang";

function pickLanguage(saved: string | null, wanted: readonly string[], codes: string[]): string {
  if (saved && codes.includes(saved)) return saved;
  for (const want of wanted) {
    const lower = want.toLowerCase();
    const base = lower.split("-")[0];
    const found =
      codes.find((c) => c.toLowerCase() === lower) ??
      codes.find((c) => c === base) ??
      codes.find((c) => c.toLowerCase().split("-")[0] === base);
    if (found) return found;
    if (base === "in" && codes.includes("id")) return "id";
  }
  return "en";
}

const byOrder = (list: LanguageEntry[]): LanguageEntry[] => [...list].sort((a, b) => a.order - b.order);

const META = import.meta.glob<LanguageMeta>("../lang/*/meta.json", { eager: true, import: "default" });
const TEXTS = import.meta.glob<Texts>(["../lang/*/*.json", "!../lang/*/meta.json"], { import: "default" });

const LANGUAGES: LanguageEntry[] = byOrder(Object.entries(META).map(([path, meta]) => ({ ...meta, code: path.split("/")[2]! })));

const PARAM = "lang";
const debugging = (): boolean => new URLSearchParams(location.search).has("debug");
let current = "en";

export const allLanguages = async (): Promise<LanguageEntry[]> =>
  debugging() ? [...LANGUAGES, ...(await import("./pseudo.js")).PSEUDO] : LANGUAGES;

export const languages = (): LanguageEntry[] => LANGUAGES;

export const detectedLanguage = (): string => {
  const asked = new URLSearchParams(location.search).get(PARAM);
  return asked && (debugging() || LANGUAGES.some((l) => l.code === asked))
    ? asked
    : pickLanguage(
        (() => {
          try {
            return localStorage.getItem(STORAGE_KEY);
          } catch {
            return null;
          }
        })(),
        navigator.languages,
        LANGUAGES.map((l) => l.code),
      );
};

export const currentLanguageCode = (): string => current;

export async function initLanguage(): Promise<void> {
  const code = detectedLanguage();
  const pseudo = debugging() ? (await import("./pseudo.js")).pseudoLanguage(code) : undefined;
  const entry = LANGUAGES.find((l) => l.code === code);
  const lang: Language =
    pseudo ??
    (entry && entry.code !== "en"
      ? {
          code: entry.code,
          locale: entry.locale,
          dir: entry.dir,
          fonts: entry.fonts ?? "",
          fetch: async (ns) => (await TEXTS[`../lang/${entry.code}/${ns}.json`]?.()) ?? null,
        }
      : defaultLanguage);
  current = lang.code;
  setLanguage(lang);
  const root = document.documentElement;
  root.lang = pseudo ? lang.locale : lang.code;
  root.dir = lang.dir;
  if (lang.fonts) root.style.setProperty("--script-fonts", lang.fonts);
  await fetchTexts("start");
}

export function chooseLanguage(code: string): void {
  const url = new URL(location.href);
  url.searchParams.set(PARAM, code);
  if (LANGUAGES.some((l) => l.code === code)) {
    try {
      localStorage.setItem(STORAGE_KEY, code);
      url.searchParams.delete(PARAM);
    } catch {
    }
  }
  history.replaceState(null, "", url);
}
