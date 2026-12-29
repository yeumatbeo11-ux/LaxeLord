import type { Language } from "./i18n.js";
import type { LanguageEntry } from "./languages.js";

export const PSEUDO: LanguageEntry[] = [
  { code: "en-XA", name: "[Ṫéšţ łóñğ]", locale: "en", dir: "ltr", order: 98 },
  { code: "ar-XB", name: "[اختبار]", locale: "ar-u-nu-latn", dir: "rtl", order: 99 },
];

const LATIN = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ";
const ACCENTED = [..."àƀçďéƒğĥîĵķłɱñóƥǫřšţûṽŵẋýžÅƁÇĎÉƑĞĤÎĴĶŁṀÑÓƤǪŘŠŢÛṼŴẊÝŽ"];
const ARABIC = [..."ابجدهفغحيجكلمنوبقرستوفوخيز"];
const TO_ACCENTED = new Map([...LATIN].map((c, i) => [c, ACCENTED[i]!]));
const TO_ARABIC = new Map([...LATIN].map((c, i) => [c, ARABIC[i % 26]!]));
const KEEP = /(<[^<>]*>|\{\w+\}|\{\s*\w+\s*,\s*plural\s*,|(?:=\d+|zero|one|two|few|many|other)\s*\{|\}|#)/;

const swap = (text: string, map: Map<string, string>): string =>
  text
    .split(KEEP)
    .map((part, i) => (i % 2 ? part : [...part].map((c) => map.get(c) ?? c).join("")))
    .join("");

function stretch(text: string): string {
  if (!/[a-z]/i.test(text)) return text;
  const length = text.replace(new RegExp(KEEP, "g"), "").length;
  const extra = Math.max(2, Math.ceil(length * (length < 12 ? 0.6 : 0.35)));
  return `[${swap(text, TO_ACCENTED)}${" ·".repeat(Math.ceil(extra / 2))}]`;
}

const mirror = (text: string): string => swap(text, TO_ARABIC);

export function pseudoLanguage(code: string): Language | undefined {
  const entry = PSEUDO.find((p) => p.code === code);
  return (
    entry && {
      code,
      locale: entry.locale,
      dir: entry.dir,
      fonts: '"Segoe UI", "Noto Sans Arabic", "Geeza Pro", Tahoma',
      change: entry.dir === "rtl" ? mirror : stretch,
    }
  );
}
