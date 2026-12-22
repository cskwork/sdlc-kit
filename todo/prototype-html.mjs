import fs from 'node:fs';
import { createHash } from 'node:crypto';

const script = fs.readFileSync(new URL('./prototype-preview.js', import.meta.url), 'utf8').replace(/\r\n?/g, '\n');
const scriptHash = createHash('sha256').update(script).digest('base64');
const tags = new Set('main header footer nav aside section article div span h1 h2 h3 h4 p small strong em b i code pre hr br ul ol li dl dt dd table caption thead tbody tr th td button label input textarea select option details summary output fieldset legend progress'.split(' '));
const attributes = new Set('role placeholder title value scope colspan rowspan min max step rows maxlength disabled open aria-label aria-live aria-modal aria-pressed aria-expanded aria-current'.split(' '));
const inputTypes = new Set('text email number date month search checkbox radio range tel'.split(' '));
const voidTags = new Set(['hr', 'br', 'input']);
const controls = new Set(['input', 'textarea', 'select']);
const stateKey = /^[A-Za-z][\w-]{0,39}$/;
const templateKey = /\{\{([a-zA-Z][\w-]*)\}\}/g;
const isObject = value => value && typeof value === 'object' && !Array.isArray(value);
const scalar = value => ['string', 'boolean', 'number'].includes(typeof value);
const escape = text => String(text).replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
const attr = (name, value) => ` ${name}="${escape(value)}"`;
const data = value => JSON.stringify(value).replaceAll('<', '\\u003c');
const invalid = message => { throw Object.assign(new Error(`The model returned an invalid prototype. ${message}`), { status: 502 }); };
const titleBreaks = /[\u0000-\u001f\u007f\u0085\u2028\u2029]+/g;
export const cleanPrototypeTitle = title => typeof title === 'string' ? title.replace(titleBreaks, ' ').trim().slice(0, 180) : '';

function compile(model) {
  if (!isObject(model.state) || Object.keys(model.state).length > 120) invalid('Invalid demo state.');
  for (const [key, value] of Object.entries(model.state)) {
    if (!stateKey.test(key) || !scalar(value) || typeof value === 'string' && value.length > 1000) invalid('Invalid demo state value.');
  }
  const defined = key => typeof key === 'string' && stateKey.test(key) && Object.hasOwn(model.state, key);
  function template(text, max) {
    if (typeof text !== 'string' || text.length > max) invalid('Invalid demo text.');
    for (const [, key] of text.matchAll(templateKey)) if (!defined(key)) invalid('Demo text refers to missing state.');
    return text;
  }
  function condition(value) {
    const list = value === undefined ? [] : Array.isArray(value) ? value : [value];
    if (list.length > 12) invalid('Too many demo conditions.');
    return list.map(rule => {
      if (!isObject(rule) || !defined(rule.key)) invalid('Condition refers to missing state.');
      if (rule.contains !== undefined) return { key: rule.key, contains: template(rule.contains, 300) };
      const choices = Array.isArray(rule.equals) ? rule.equals : [rule.equals];
      if (choices.length > 30 || !choices.every(scalar)) invalid('Invalid condition.');
      return { key: rule.key, equals: choices };
    });
  }
  function actions(list) {
    if (!Array.isArray(list) || list.length > 10) invalid('Invalid demo actions.');
    return list.map(action => {
      if (!isObject(action)) invalid('Invalid action.');
      const { op, key } = action;
      const when = condition(action.when);
      if (op === 'download') {
        const filename = template(action.filename, 240);
        if (/\.txt$/i.test(filename)) return { op, when, filename, content: template(action.content, 48000) };
        if (!/\.csv$/i.test(filename) || !Array.isArray(action.rows) || !action.rows.length || action.rows.length > 200) {
          invalid('A download needs CSV rows or plain text.');
        }
        const rows = action.rows.map(row => {
          if (!Array.isArray(row) || !row.length || row.length > 30) invalid('Invalid demo CSV row.');
          return row.map(field => template(field, 500));
        });
        return { op, when, filename, rows };
      }
      if (!defined(key)) invalid('Action refers to missing state.');
      if (op === 'set' && scalar(action.value)) return { op, key, when, value: typeof action.value === 'string' ? template(action.value, 1000) : action.value };
      if (op === 'toggle') return { op, key, when };
      if (op === 'cycle' && Array.isArray(action.values) && action.values.length > 0 && action.values.length <= 30 && action.values.every(scalar)) return { op, key, when, values: action.values };
      return invalid('Unknown action.');
    });
  }
  let count = 0;
  function render(nodes, depth = 0) {
    if (!Array.isArray(nodes) || depth > 24) invalid('Invalid feature structure.');
    return nodes.map(node => {
      if (++count > 1800 || !isObject(node) || !tags.has(node.tag)) invalid('Invalid feature element.');
      const { tag, bind } = node;
      const attrs = node.attrs ?? {};
      if (!isObject(attrs)) invalid('Invalid element attributes.');
      let properties = '';
      if (node.class !== undefined) {
        if (typeof node.class !== 'string' || !/^[\w -]{1,250}$/.test(node.class)) invalid('Invalid feature class.');
        properties += attr('class', node.class);
      }
      for (const [key, value] of Object.entries(attrs)) {
        if (key === 'type' && (tag === 'button' || tag === 'input')) continue;
        if (!attributes.has(key) || !scalar(value) || String(value).length > 1000) invalid('Invalid feature attribute.');
        if (key === 'disabled' || key === 'open') {
          if (value === true || value === '' || value === key) properties += ` ${key}`;
        } else properties += attr(key, value);
      }
      if (tag === 'button') properties += ' type="button"';
      if (tag === 'input') {
        const type = attrs.type ?? 'text';
        if (!inputTypes.has(type)) invalid('Invalid demo input type.');
        properties += attr('type', type);
      }
      if (bind !== undefined) {
        if (!controls.has(tag) || !defined(bind)) invalid('Invalid field binding.');
        properties += attr('data-proto-bind', bind);
      }
      if (node.when !== undefined) properties += attr('data-proto-when', data(condition(node.when)));
      if (node.actions !== undefined) {
        if (tag !== 'button' && bind === undefined) invalid('An action must belong to a button or bound field.');
        properties += attr('data-proto-actions', data(actions(node.actions)));
      }
      const content = template(node.text ?? '', 10000);
      const children = node.children === undefined ? '' : render(node.children, depth + 1);
      if ([...content.matchAll(templateKey)].length) {
        if (children) invalid('Live text must be inside its own element.');
        properties += attr('data-proto-text', content);
      }
      if (voidTags.has(tag)) return `<${tag}${properties}>`;
      return `<${tag}${properties}>${escape(content)}${children}</${tag}>`;
    }).join('');
  }
  return [render(model.asIs), render(model.toBe)];
}

export function prototypeHtml(model, requestedTitle, requestedLang) {
  if (!isObject(model)) invalid('Expected a feature document.');
  const title = requestedTitle || cleanPrototypeTitle(model.title);
  if (!title) invalid('The draft has no title.');
  const css = model.css ?? '';
  if (typeof css !== 'string' || css.length > 80000 || /[<>]|url\s*\(|@import\b|!\s*important/i.test(css)) invalid('The styles must be local to the feature.');
  const [before, after] = compile(model);
  if (!before || !after || before === after) invalid('Two distinct feature views are required.');
  const lang = requestedLang || (typeof model.lang === 'string' && /^[a-z]{2,3}(?:-[a-zA-Z0-9]{2,8}){0,2}$/.test(model.lang) ? model.lang : 'en');
  const ko = lang.startsWith('ko');
  const csp = `default-src 'none'; script-src 'sha256-${scriptHash}'; style-src 'unsafe-inline'; form-action 'none'; base-uri 'none'`;
  const html = `<!doctype html>
<html lang="${lang}">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${csp}">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escape(title)}</title>
<style>
html{background:#f7f8f9;color:#18202a;font:16px/1.45 system-ui,sans-serif}
body{margin:0;min-width:0;min-height:100vh}
[data-prototype-host]{display:block;position:relative;z-index:0;min-height:100vh;contain:paint;isolation:isolate;padding-bottom:70px}
[data-prototype-comparison]{position:fixed;z-index:100;left:50%;bottom:calc(12px + env(safe-area-inset-bottom));transform:translateX(-50%);display:flex;gap:3px;width:max-content;max-width:calc(100vw - 22px);padding:4px;border:1px solid #424b58;border-radius:100px;background:#191f29;box-shadow:0 6px 20px #12192335;color:white}
[data-prototype-switch]{border:0;border-radius:100px;background:transparent;color:inherit;font:700 12px/1.2 system-ui,sans-serif;padding:10px 14px;min-height:38px;cursor:pointer}
[data-prototype-switch][aria-pressed="true"]{background:white;color:#191f29}
[data-prototype-switch]:focus-visible{outline:2px solid #79b8ff;outline-offset:2px}
@media(max-width:350px){[data-prototype-switch]{padding-inline:10px}}
</style>
</head>
<body>
<div data-prototype-host></div>
<div role="group" data-prototype-comparison aria-label="${ko ? '변경 전후 비교' : 'Compare versions'}">
<button type="button" data-prototype-switch="as-is" aria-pressed="false">${ko ? 'AS-IS · 변경 전' : 'AS-IS · Before'}</button>
<button type="button" data-prototype-switch="to-be" aria-pressed="true">${ko ? 'TO-BE · 변경 후' : 'TO-BE · After'}</button>
</div>
<template id="prototype-feature">
<style>
:host{color:#18202a;font:16px/1.45 system-ui,sans-serif}
*,*::before,*::after{box-sizing:border-box}
button,input,select,textarea{font:inherit}
button{cursor:pointer}
button:disabled{cursor:default}
:focus-visible{outline:2px solid #296fdd;outline-offset:2px}
${css}
[hidden]{display:none!important}
</style>
<div data-proto-version="as-is" hidden>${before}</div>
<div data-proto-version="to-be">${after}</div>
</template>
<script type="application/json" id="prototype-state">${data(model.state)}</script>
<script>${script}</script>
</body>
</html>
`;
  if (Buffer.byteLength(html) > 512 * 1024) invalid('The feature document is too large.');
  return { title, html };
}
