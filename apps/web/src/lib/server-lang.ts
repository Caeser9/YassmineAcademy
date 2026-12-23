import { cookies } from 'next/headers';
import { LANG_COOKIE, toLang } from './lang';

/** The visitor's language, on the server. */
export async function serverLang() {
  return toLang((await cookies()).get(LANG_COOKIE)?.value);
}
