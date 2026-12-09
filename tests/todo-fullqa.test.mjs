import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import * as core from '../todo/core.mjs';
import { fullqaRequest, readConfinedArtifact } from '../todo/fullqa-bridge.mjs';
import { MENU_ICON, MENU_IDS, MENU_LABEL, PINNED_MENUS } from '../todo/workspace/defaults.js';
import { createFullqaView } from '../todo/workspace/fullqa.js';
import { DICT_KEYS, t as wsT } from '../todo/workspace/i18n.js';
import { icon } from '../todo/workspace/icons.js';

test('fullqa menu: registered in menu ids, icon, labels, and both i18n dictionaries', () => {
  assert.ok(MENU_IDS.includes('fullqa'));
  assert.equal(MENU_ICON.fullqa, 'fullqa');
  assert.equal(MENU_LABEL.fullqa, 'FullQA');
  assert.ok(!PINNED_MENUS.includes('fullqa'));
  assert.match(icon('fullqa'), /<path d="M12 22s8-4 8-10V5/);
  assert.ok(DICT_KEYS.en.includes('menu.fullqa') && DICT_KEYS.ko.includes('menu.fullqa'));
  assert.equal(wsT('en', 'menu.fullqa'), 'FullQA');
  assert.equal(wsT('ko', 'menu.fullqa'), 'FullQA');
});

test('readConfinedArtifact blocks traversal and symlinks outside artifact root', () => {
  const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), 'sdlc-fullqa-art-'));
  const prevHome = process.env.FULLQA_HOME;
  process.env.FULLQA_HOME = tmpHome;
  try {
    const artDir = path.join(tmpHome, 'projects', 'sample', 'artifacts', 'run-1');
    fs.mkdirSync(artDir, { recursive: true });
    fs.writeFileSync(path.join(artDir, 'summary.json'), '{"ok":true}');
    const outside = path.join(tmpHome, 'secret.txt');
    fs.writeFileSync(outside, 'secret');
    fs.symlinkSync(outside, path.join(artDir, 'escape.txt'));

    const ok = readConfinedArtifact('sample', 'run-1', 'summary.json');
    assert.equal(ok.kind, 'text/plain');
    assert.equal(ok.text, '{"ok":true}');

    assert.throws(() => readConfinedArtifact('sample', 'run-1', '../secret.txt'), /invalid artifact/);
    assert.throws(() => readConfinedArtifact('sample', 'run-1', 'escape.txt'), /symlink escapes/);
  } finally {
    if (prevHome === undefined) delete process.env.FULLQA_HOME;
    else process.env.FULLQA_HOME = prevHome;
    fs.rmSync(tmpHome, { recursive: true, force: true });
  }
});

test('fullqaRequest promote creates an inbox review item in todo.md', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sdlc-fullqa-prop-'));
  const todoFile = path.join(tmpDir, 'todo.md');
  const fakeHome = path.join(tmpDir, 'fullqa-home');
  const fakeBin = path.join(tmpDir, 'fake-fullqa.mjs');
  fs.writeFileSync(fakeBin, '#!/usr/bin/env node\nconsole.log(JSON.stringify({ projects: [], oauth: null, budget: null }));\n', { mode: 0o755 });

  const propDir = path.join(fakeHome, 'projects', 'sample', 'proposals');
  fs.mkdirSync(propDir, { recursive: true });
  fs.writeFileSync(path.join(propDir, 'prop-1.json'), JSON.stringify({
    id: 'prop-1',
    kind: 'tier2-candidate',
    project: 'sample',
    env: 'dev',
    title: 'Verify login button',
    urlPath: '/login',
  }));

  const prevHome = process.env.FULLQA_HOME;
  const prevBin = process.env.FULLQA_BIN;
  process.env.FULLQA_HOME = fakeHome;
  process.env.FULLQA_BIN = fakeBin;

  try {
    const res = await fullqaRequest(todoFile, { op: 'promote', project: 'sample', proposalId: 'prop-1' });
    assert.equal(res.ok, true);
    assert.ok(res.createdId);
    const items = core.load(todoFile).items;
    assert.equal(items.length, 1);
    assert.match(items[0].title, /FullQA tier2-candidate/);
    assert.match(items[0].waiting, /prop-1/);
  } finally {
    if (prevHome === undefined) delete process.env.FULLQA_HOME;
    else process.env.FULLQA_HOME = prevHome;
    if (prevBin === undefined) delete process.env.FULLQA_BIN;
    else process.env.FULLQA_BIN = prevBin;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('fullqa-bridge runs .mjs CLI under Finder minimal PATH without env: node error', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sdlc-fullqa-finder-'));
  const fakeBin = path.join(tmpDir, 'fake-fullqa.mjs');
  fs.writeFileSync(fakeBin, '#!/usr/bin/env node\nconsole.log(JSON.stringify({ projects: [{ id: "p1", envs: ["dev"] }], oauth: null, budget: { runs: 1, tokens: 100 } }));\n', { mode: 0o755 });
  const kitRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const bridgePath = path.join(kitRoot, 'todo', 'fullqa-bridge.mjs');
  try {
    const res = spawnSync(process.execPath, [bridgePath, 'request', '--file', path.join(tmpDir, 'todo.md'), kitRoot], {
      input: JSON.stringify({ op: 'overview' }),
      encoding: 'utf8',
      env: { HOME: os.homedir(), PATH: '/usr/bin:/bin:/usr/sbin:/sbin', FULLQA_BIN: fakeBin },
      timeout: 10000,
    });
    assert.equal(res.status, 0, res.stderr);
    const parsed = JSON.parse(res.stdout);
    assert.equal(parsed.installed, true);
    assert.equal(parsed.projects[0].id, 'p1');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('createFullqaView calls app.js api(url, {method, body}) signature and renders runs, tooltips, and CSP-clean HTML', async () => {
  const calls = [];
  const api = async (url, opts = {}) => {
    calls.push({ url, method: opts.method || 'GET', body: opts.body });
    if (url === '/api/fullqa' && (!opts.method || opts.method === 'GET')) {
      return {
        installed: true,
        projects: [{ id: 'demo', name: 'demo', envs: ['dev', 'audit'], latest: { 'dev:tier1': { status: 'passed', summary: '3/3 passed', durationMs: 1200, finishedAt: '2026-12-09T00:00:00Z' } } }],
        oauth: { claude: { loggedIn: true, planTier: 'max_20x', activeQuotaPct: 32 }, codex: { loggedIn: true, statusText: 'Logged in using ChatGPT' }, e2e: { oauthPresent: true, expired: false, expiresInHours: 24 } },
        budget: { runs: 2, tokens: 4500 },
      };
    }
    if (url === '/api/fullqa' && opts.method === 'POST' && opts.body?.op === 'runs') {
      return {
        project: 'demo',
        runs: [{ runId: 'dev-t1-001', env: 'dev', tier: 1, status: 'passed', summary: '3/3 passed', durationMs: 1200, finishedAt: '2026-12-09T00:00:00Z', checks: [{ id: 'health', status: 'passed', detail: 'ok', durationMs: 40 }], leakScan: { ok: true, leakCount: 0 } }],
        proposals: [{ id: 'prop-1', kind: 'tier2-candidate', env: 'dev', title: 'Smoke check', createdAt: '2026-12-09T00:00:00Z' }],
        creds: { project: 'demo', env: 'dev', authKind: 'spring-form', ready: false, fields: [{ key: 'USER', label: 'User', secret: false, supportsAuto: false, status: 'unset' }] },
        schedules: { tier1: { installed: false, loaded: false }, tier4: { installed: false, loaded: false } },
      };
    }
    throw new Error(`Unexpected call: ${url}`);
  };

  const root = {
    innerHTML: '',
    querySelector: () => null,
    querySelectorAll: () => [],
  };
  const view = createFullqaView(root, {
    api,
    h: s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])),
    icon: () => '',
    viewHead: (id, title, sub, actions = '') => `<header id="h-${id}">${title}${sub}${actions}</header>`,
    toast: () => {},
    tr: k => wsT('ko', k),
  });

  await view.refresh();
  assert.equal(calls[0].url, '/api/fullqa');
  assert.equal(calls[0].method, 'GET');
  assert.equal(calls[1].url, '/api/fullqa');
  assert.equal(calls[1].method, 'POST');
  assert.equal(calls[1].body.op, 'runs');
  assert.match(root.innerHTML, /dev-t1-001/);
  assert.match(root.innerHTML, /data-tip=/);
  assert.match(root.innerHTML, /role="switch"/);
  assert.doesNotMatch(root.innerHTML, /\bonclick=/i);
  assert.doesNotMatch(root.innerHTML, /\bstyle=/i);
});
