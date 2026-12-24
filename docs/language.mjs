// Which language the visitor reads: an address with ?lang=, then the saved choice, then the browser's.
const KEY = 'sdlc-kit-lang';
const LANGUAGES = ['en', 'ko'];

export function pickLanguage({ search = '', saved = null, browser = 'en' }) {
  const asked = new URLSearchParams(search).get('lang');
  if (LANGUAGES.includes(asked)) return asked;
  if (LANGUAGES.includes(saved)) return saved;
  return browser.toLowerCase().startsWith('ko') ? 'ko' : 'en';
}
export function rememberLanguage(language) {
  try { localStorage.setItem(KEY, language); } catch { /* storage blocked: the choice lasts for this page */ }
}
export function currentLanguage() {
  let saved = null;
  try { saved = localStorage.getItem(KEY); } catch { /* storage blocked */ }
  return pickLanguage({ search: location.search, saved, browser: navigator.language });
}
