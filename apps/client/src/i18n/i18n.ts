export type Values = Record<string, unknown>;
type Part = string | { name: string; cases?: Record<string, string> };

export interface Language {
  code: string;
  locale: string;
  dir: "ltr" | "rtl";
  fonts: string;
  fetch?: (ns: string) => Promise<Record<string, Record<string, string>> | null>;
  change?: (text: string) => string;
}

function closingBrace(text: string, open: number): number {
  let depth = 0;
  for (let i = open; i < text.length; i++) {
    if (text[i] === "{") depth++;
    else if (text[i] === "}" && --depth === 0) return i;
  }
  return -1;
}

const PLURAL = /^\s*(\w+)\s*,\s*plural\s*,/;

function parse(text: string): Part[] {
  const parts: Part[] = [];
  let at = 0;
  for (let open = text.indexOf("{"); open >= 0; open = text.indexOf("{", at)) {
    const close = closingBrace(text, open);
    const inner = close < 0 ? "" : text.slice(open + 1, close);
    const plural = PLURAL.exec(inner);
    if (close < 0 && PLURAL.test(text.slice(open + 1))) throw Error("a brace is missing");
    if (!plural && !/^\w+$/.test(inner)) {
      parts.push(text.slice(at, open + 1));
      at = open + 1;
      continue;
    }
    if (open > at) parts.push(text.slice(at, open));
    at = close + 1;
    if (!plural) {
      parts.push({ name: inner });
      continue;
    }
    const cases: Record<string, string> = {};
    let rest = inner.slice(plural[0].length).trim();
    while (rest) {
      const form = /^(=\d+|zero|one|two|few|many|other)\s*\{/.exec(rest);
      const end = form ? closingBrace(rest, form[0].length - 1) : -1;
      if (!form || end < 0) throw Error(`not a plural form: ${rest}`);
      cases[form[1]!] = rest.slice(form[0].length, end);
      rest = rest.slice(end + 1).trim();
    }
    if (cases.other === undefined) throw Error('the form "other" is missing');
    parts.push({ name: plural[1]!, cases });
  }
  if (at < text.length) parts.push(text.slice(at));
  return parts;
}

const numberFormats = new Map<string, Intl.NumberFormat>();
const pluralRules = new Map<string, Intl.PluralRules>();
const memo = <K, V>(map: Map<K, V>, key: K, make: () => V): V =>
  map.get(key) ?? (map.set(key, make()), map.get(key)!);
const formatNumber = (n: number, locale: string): string =>
  memo(numberFormats, locale, () => new Intl.NumberFormat(locale)).format(n);

interface FormatOptions {
  locale: string;
  isolate: boolean;
}

function format(text: string, values: Values, options: FormatOptions): string {
  if (!text.includes("{")) return text;
  const show = (v: unknown): string =>
    typeof v === "number" ? formatNumber(v, options.locale) : options.isolate && v ? `\u2068${v}\u2069` : String(v);
  const source = options.isolate
    ? text.replace(/\{\w+\}\s?[/-]\s?\{\w+\}/g, (m) => `\u2066${m}\u2069`)
    : text;
  return parse(source)
    .map((part) => {
      if (typeof part === "string") return part;
      const value = values[part.name];
      if (value === undefined) return `{${part.name}}`;
      if (!part.cases) return show(value);
      const n = Number(value);
      const form =
        part.cases[`=${n}`] ??
        part.cases[memo(pluralRules, options.locale, () => new Intl.PluralRules(options.locale)).select(n)] ??
        part.cases.other!;
      return format(form.replaceAll("#", () => show(value)), values, options);
    })
    .join("");
}

export const defaultLanguage: Language = { code: "en", locale: "en", dir: "ltr", fonts: "" };

let language: Language = defaultLanguage;
let texts: Record<string, Record<string, string>> = {};
let loads = new Map<string, Promise<void>>();

export function setLanguage(next: Language): void {
  language = next;
  texts = {};
  loads = new Map();
}

export const currentLanguage = (): Language => language;

export function fetchTexts(ns: string): Promise<void> {
  const lang = language;
  let load = loads.get(ns);
  if (!load) {
    load = (async () => {
      try {
        const got = await lang.fetch?.(ns);
        if (got && lang === language) {
          for (const [key, table] of Object.entries(got)) texts[key] = { ...texts[key], ...table };
        }
      } catch (error) {
        console.warn(`no ${ns} texts for ${lang.code}`, error);
        loads.delete(ns);
      }
    })();
    loads.set(ns, load);
  }
  return load;
}

const lookup = (ns: string, key: string, fallback: string | undefined): string =>
  texts[ns]?.[key] || (language.change && fallback ? language.change(fallback) : fallback!);

const options = (): FormatOptions => ({ locale: language.locale, isolate: language.dir === "rtl" });

export type Translate<T extends Record<string, string>> = ((key: keyof T & string, values?: Values) => string) & {
  text: { readonly [K in keyof T]: string };
};

export function namespace<T extends Record<string, string>>(ns: string, defaults: T): Translate<T> {
  const t = (key: string, values?: Values): string => {
    const text = lookup(ns, key, defaults[key]);
    return values ? format(text, values, options()) : text;
  };
  return Object.assign(t, { text: lazy(defaults, (_v, k) => t(k)) }) as Translate<T>;
}

export function lazy<T extends object, R>(source: T, get: (value: unknown, key: string) => R): { [K in keyof T]: R } {
  const out = (Array.isArray(source) ? [] : {}) as { [K in keyof T]: R };
  for (const [key, value] of Object.entries(source)) {
    Object.defineProperty(out, key, { enumerable: true, configurable: true, get: () => get(value, key) });
  }
  return out;
}

let dataHook: ((key: string, text: string) => string) | null = null;
export function setDataHook(hook: ((key: string, text: string) => string) | null): void {
  dataHook = hook;
}
export function dataText(key: string, fallback: string): string {
  const text = lookup("data", key, fallback);
  return dataHook ? dataHook(key, text) : text;
}

export const formatArgs = (text: string, ...args: unknown[]): string =>
  format(text, Object.fromEntries(args.map((v, i) => [i, v])), options());
export const formatText = (text: string, values: Values): string => format(text, values, options());
export const pair = (a: string, b: string, separator = " / "): string =>
  language.dir === "rtl" ? `\u2066${a}${separator}${b}\u2069` : `${a}${separator}${b}`;
export const number = (n: number): string => formatNumber(n, language.locale);
export const fixed = (n: number, digits: number): string =>
  new Intl.NumberFormat(language.locale, { minimumFractionDigits: digits, maximumFractionDigits: digits }).format(n);
export const signed = (n: number): string =>
  new Intl.NumberFormat(language.locale, { signDisplay: "exceptZero" }).format(n);
export const dateTime = (d: Date): string =>
  d.toLocaleString(language.code === "en" ? "en-GB" : language.locale, { dateStyle: "long", timeStyle: "short" });
export const unitList = (items: string[]): string =>
  new Intl.ListFormat(language.locale, { type: "unit", style: "short" }).format(items);
export const andList = (items: string[]): string =>
  new Intl.ListFormat(language.code === "en" ? "en-GB" : language.locale, { type: "conjunction" }).format(items);
export const lower = (s: string): string => s.toLocaleLowerCase(language.locale);
