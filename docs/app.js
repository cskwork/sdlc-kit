// The front page: language, score demo, workspace screens, install tool and copy buttons.
import { addCopyButton } from './copy-code.mjs';
import { KO, KO_ARIA } from './copy-ko.mjs';
import { mountLab } from './lab/view.mjs';
import { currentLanguage, rememberLanguage } from './language.mjs';
import { mountShowcase } from './showcase.mjs';

// A copy value is text, or a list of text and [tag, attributes, text] elements. No string is parsed as HTML.
const nodesOf = value => [value].flat().map(part => {
  if (typeof part === 'string') return document.createTextNode(part);
  const [tag, attributes, text] = part, node = document.createElement(tag);
  for (const [name, content] of Object.entries(attributes ?? {})) node.setAttribute(name, content);
  node.textContent = text;
  return node;
});

// English is the markup itself, kept before the first change.
const texts = [...document.querySelectorAll('[data-i18n]')].map(node => ({ node, key: node.dataset.i18n, english: [...node.childNodes] }));
const labels = [...document.querySelectorAll('[data-i18n-aria]')].map(node => ({ node, key: node.dataset.i18nAria, english: node.getAttribute('aria-label') }));
const links = [...document.querySelectorAll('[data-ko-href]')].map(node => ({ node, english: node.getAttribute('href') }));
const toggle = document.getElementById('lang-toggle');

function translate(language) {
  const ko = language === 'ko';
  document.documentElement.lang = language;
  for (const { node, key, english } of texts) node.replaceChildren(...(ko ? nodesOf(KO[key]) : english));
  for (const { node, key, english } of labels) node.setAttribute('aria-label', ko ? KO_ARIA[key] : english);
  for (const { node, english } of links) node.setAttribute('href', ko ? node.dataset.koHref : english);
  toggle.textContent = ko ? 'English' : '한국어';
  toggle.lang = ko ? 'en' : 'ko';
}

let language = currentLanguage();
translate(language);
const redraw = [mountLab(document.getElementById('lab-app'), language), mountShowcase(language), ...[...document.querySelectorAll('.steps pre')].map(addCopyButton)];

toggle.addEventListener('click', () => {
  language = language === 'ko' ? 'en' : 'ko';
  rememberLanguage(language);
  // The address must not contradict the choice after a reload.
  if (new URLSearchParams(location.search).has('lang')) history.replaceState(null, '', `${location.pathname}${location.hash}`);
  translate(language);
  redraw.forEach(draw => draw(language));
});

const tools = document.querySelector('.tools');
const showTool = () => {
  const chosen = tools.querySelector(':checked').value;
  for (const part of document.querySelectorAll('[data-tool]')) part.hidden = part.dataset.tool !== chosen;
};
tools.addEventListener('change', showTool);
showTool();

// The demo above the target is drawn by script, so an address with #install has to be followed again.
if (location.hash.length > 1) document.getElementById(decodeURIComponent(location.hash.slice(1)))?.scrollIntoView();
