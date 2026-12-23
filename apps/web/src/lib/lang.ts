/** Languages of the site. The first visit is in French; the choice is kept in a cookie. */
export const languages = ['fr', 'en'] as const;
export type Lang = (typeof languages)[number];
export const LANG_COOKIE = 'lang';
export const defaultLang: Lang = 'fr';

export function toLang(value: string | null | undefined): Lang {
  return languages.find((lang) => lang === value) ?? defaultLang;
}
