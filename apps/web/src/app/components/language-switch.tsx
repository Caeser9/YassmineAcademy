'use client';

import { chooseLanguage, currentLang } from '@/lib/i18n';

const names = { fr: 'Français', en: 'English' } as const;

export function LanguageSwitch() {
  const current = currentLang();
  return <div className="language-switch" role="group" aria-label={current === 'fr' ? 'Langue du site' : 'Site language'}>
    {(['fr', 'en'] as const).map((lang) => <button key={lang} type="button" lang={lang} title={names[lang]} aria-label={names[lang]} aria-pressed={lang === current} onClick={() => chooseLanguage(lang)}>{lang.toUpperCase()}</button>)}
  </div>;
}
