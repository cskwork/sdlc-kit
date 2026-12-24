// Documentation pages: copy buttons, menus that are open where there is room, and the language choice.
import { addCopyButton } from './copy-code.mjs';
import { rememberLanguage } from './language.mjs';

for (const pre of document.querySelectorAll('pre[data-lang="bash"], pre[data-lang="text"], pre[data-lang="json"]')) addCopyButton(pre);

const wide = matchMedia('(min-width: 62em)');
const menus = [...document.querySelectorAll('.doc-menu, .toc details')];
const fit = () => menus.forEach(menu => { menu.open = wide.matches; });
fit();
wide.addEventListener('change', fit);
// On a phone the contents list would cover the section it leads to.
document.querySelector('.toc')?.addEventListener('click', event => {
  if (!wide.matches && event.target.closest('a')) event.target.closest('details').open = false;
});

for (const link of document.querySelectorAll('[data-set-lang]')) link.addEventListener('click', () => rememberLanguage(link.dataset.setLang));
