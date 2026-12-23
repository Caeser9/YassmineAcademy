'use client';

import { createContext, use, type ReactNode } from 'react';
import { fr, frPatterns } from './fr';
import { defaultLang, LANG_COOKIE, toLang, type Lang } from './lang';

/*
 * The English text in the code is the key: t('Sign in') gives « Se connecter » in French.
 * A text without a translation stays in English, so nothing ever breaks. To add a language:
 * a dictionary like fr.ts, its entry in `dictionaries`, and its code in lang.ts.
 *
 * Lessons, homework, vocabulary and everything people write are never translated.
 */
const dictionaries: Record<Lang, { texts: Record<string, string>; patterns: [RegExp, string][] } | null> = {
  fr: { texts: fr, patterns: frPatterns },
  en: null,
};

const LanguageContext = createContext<Lang>(defaultLang);

export function LanguageProvider({ lang, children }: Readonly<{ lang: Lang; children: ReactNode }>) {
  return <LanguageContext value={lang}>{children}</LanguageContext>;
}

/**
 * On the server, several visitors are served at once: the language comes from the page being
 * drawn. In the browser it never changes without reloading, so it can be read anywhere.
 */
export function currentLang(): Lang {
  return typeof window === 'undefined' ? use(LanguageContext) : toLang(document.documentElement.lang);
}

/** For dates and numbers. */
export function dateLocale() {
  return currentLang() === 'fr' ? 'fr-FR' : 'en-GB';
}

type Values = Record<string, string | number | null | undefined>;

/**
 * Translates a text. {name} is replaced by a value; in a dictionary, {count|séance|séances}
 * chooses between singular and plural.
 */
export function t(text: string, values?: Values): string {
  const dictionary = dictionaries[currentLang()];
  let result = dictionary && Object.hasOwn(dictionary.texts, text) ? dictionary.texts[text]! : text;
  // Messages of the API and of the forms that contain a number or a name.
  if (dictionary && result === text && !values) {
    for (const [pattern, replacement] of dictionary.patterns) if (pattern.test(text)) { result = text.replace(pattern, replacement); break; }
  }
  if (!values) return result;
  return result.replace(/\{(\w+)(?:\|([^|}]*)\|([^}]*))?\}/g, (whole, name: string, one?: string, many?: string) => {
    if (!(name in values)) return whole;
    if (one !== undefined) return Number.parseFloat(String(values[name])) > 1 ? many! : one; // also « 2 séances »
    return String(values[name] ?? '');
  });
}

const lazyCopies = new WeakMap<object, object>();

/** For lists and labels written outside a component: each text is translated when it is read. */
export function lazyText<T extends object>(value: T): T {
  const known = lazyCopies.get(value);
  if (known) return known as T;
  const copy = new Proxy(value, {
    get(target, key) {
      const item: unknown = Reflect.get(target, key);
      if (typeof key === 'symbol') return item;
      // Codes such as 'all' or 'group' are values, not texts.
      if (typeof item === 'string') return /^[A-Z]|\s/.test(item) ? t(item) : item;
      return item && typeof item === 'object' && !('$$typeof' in item) ? lazyText(item) : item;
    },
  });
  lazyCopies.set(value, copy);
  return copy;
}

/** Error messages of a form, by field. */
export function translateFields<T extends Record<string, string[] | undefined>>(fields: T): T {
  return Object.fromEntries(Object.entries(fields).map(([name, list]) => [name, list?.map((message) => t(message))])) as T;
}

export function chooseLanguage(lang: Lang) {
  document.cookie = `${LANG_COOKIE}=${lang}; path=/; max-age=31536000; samesite=lax`;
  if (lang !== currentLang()) window.location.reload();
}
