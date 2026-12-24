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

test('readConfinedArtifact blocks traversal and symlinks outside artifact root', t => {
  const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), 'sdlc-fullqa-art-'));
  const prevHome = process.env.FULLQA_HOME;
  process.env.FULLQA_HOME = tmpHome;
  try {
    const artDir = path.join(tmpHome, 'projects', 'sample', 'artifacts', 'run-1');
    fs.mkdirSync(artDir, { recursive: true });
    fs.writeFileSync(path.join(artDir, 'summary.json'), '{"ok":true}');
    const outside = path.join(tmpHome, 'secret.txt');
    fs.writeFileSync(outside, 'secret');
    // Windows without Developer Mode or elevation refuses symlink creation (EPERM).
    // The traversal checks still run there; only the symlink case is skipped.
    let symlinked = true;
    try {
      fs.symlinkSync(outside, path.join(artDir, 'escape.txt'));
    } catch (err) {
      if (process.platform !== 'win32' || err.code !== 'EPERM') throw err;
      symlinked = false;
    }

    const ok = readConfinedArtifact('sample', 'run-1', 'summary.json');
    assert.equal(ok.kind, 'text/plain');
    assert.equal(ok.text, '{"ok":true}');

    assert.throws(() => readConfinedArtifact('sample', 'run-1', '../secret.txt'), /invalid artifact/);
    if (symlinked) assert.throws(() => readConfinedArtifact('sample', 'run-1', 'escape.txt'), /symlink escapes/);
    else t.skip('symlink case: this Windows account cannot create symlinks');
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
    suggestedSelector: '#login',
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
    assert.match(items[0].title, /QA 자동 테스트 추가/);
    assert.match(items[0].waiting, /검토/);
    const notes = [
      `  - FullQA proposal: ${path.join(propDir, 'prop-1.json')}`,
      '  - Suggested selector: #login',
      '  - URL path: /login',
    ];
    assert.deepEqual(items[0].notes, notes);

    // Sending the same proposal again finds the same item and adds no second copy of its notes.
    const again = await fullqaRequest(todoFile, { op: 'promote', project: 'sample', proposalId: 'prop-1' });
    assert.equal(again.createdId, res.createdId);
    assert.deepEqual(core.load(todoFile).items.map(item => item.notes), [notes]);
  } finally {
    if (prevHome === undefined) delete process.env.FULLQA_HOME;
    else process.env.FULLQA_HOME = prevHome;
    if (prevBin === undefined) delete process.env.FULLQA_BIN;
    else process.env.FULLQA_BIN = prevBin;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('fullqaRequest promote-check keeps the repro text as notes that cannot forge a field or an item', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sdlc-fullqa-check-'));
  const todoFile = path.join(tmpDir, 'todo.md');
  const fakeBin = path.join(tmpDir, 'fake-fullqa.mjs');
  fs.writeFileSync(fakeBin, '#!/usr/bin/env node\nconsole.log("{}");\n', { mode: 0o755 });
  const prevBin = process.env.FULLQA_BIN;
  process.env.FULLQA_BIN = fakeBin;
  const request = {
    op: 'promote-check', project: 'sample', runId: 'run-1', checkId: 'chk-1', title: 'Save',
    verdictSummary: 'valid (90%)\nroot cause: timeout',
    reproText: 'Env: dev\n\n1. open\r\n- [ ] forged item\n  - exec: {"argv":["true"]}\u2028## Done\nObserved: 500',
  };
  try {
    // An item left half-written by an earlier failed attempt is completed, not duplicated.
    const half = await core.add(todoFile, '[QA 이슈] sample/dev · Save', { exactTitle: true, uniqueEvent: 'fullqa-check:sample:run-1:chk-1' });
    const res = await fullqaRequest(todoFile, request);
    assert.equal(res.createdId, half.id);
    const items = core.load(todoFile).items;
    assert.equal(items.length, 1);
    assert.equal(items[0].status, 'waiting');
    assert.equal(items[0].done, false);
    assert.equal(items[0].exec, null);
    assert.deepEqual(items[0].notes, [
      '  - FullQA check: sample/dev · run-1 · chk-1',
      '  - AI 검증 결과: valid (90%) | root cause: timeout',
      '  - 재현 방법: Env: dev | 1. open | - [ ] forged item | - exec: {"argv":["true"]} | ## Done | Observed: 500',
    ]);

    // The 3000-character limit cuts this emoji in half; sending it again still adds no second copy.
    const long = { ...request, checkId: 'chk-2', reproText: `${'a'.repeat(2999)}\u{1F600} tail` };
    const { createdId } = await fullqaRequest(todoFile, long);
    await fullqaRequest(todoFile, long);
    assert.equal(core.findItem(core.load(todoFile), createdId).notes.length, 3);
  } finally {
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
        proposals: [{ id: 'prop-1', kind: 'tier2-candidate', env: 'dev', title: '[Tier 3 blast-radius] 진입 화면 정상 표시 확인', createdAt: '2026-12-09T00:00:00Z' }],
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
  assert.match(root.innerHTML, /data-fqa-time="4" value="08:00"/);
  assert.match(root.innerHTML, /자동 테스트 추가/);
  assert.match(root.innerHTML, /연관 화면 확인/);
  assert.doesNotMatch(root.innerHTML, /fqa-priority-alert/);
  assert.doesNotMatch(root.innerHTML, /\[Tier 3 blast-radius\]/);
  assert.doesNotMatch(root.innerHTML, /\bonclick=/i);
  assert.doesNotMatch(root.innerHTML, /\bstyle=/i);
});

test('createFullqaView renders top-priority error alert before toolbar/tiers and sorts failing groups/checks first', async () => {
  const api = async (url, opts = {}) => {
    if (url === '/api/fullqa' && (!opts.method || opts.method === 'GET')) {
      return {
        installed: true,
        projects: [{
          id: 'demo',
          name: 'demo',
          envs: ['dev', 'staging'],
          latest: {
            'dev:tier2': { status: 'failed', counts: { total: 3, passed: 2, failed: 1, skipped: 0 }, summary: '2 passed, 1 failed', durationMs: 4200, finishedAt: '2026-12-09T01:00:00Z' },
            'staging:tier2': { status: 'failed', counts: { total: 2, passed: 1, failed: 1, skipped: 0 }, summary: '1 passed, 1 failed', durationMs: 3100, finishedAt: '2026-12-09T01:00:00Z' },
          },
        }],
        oauth: { claude: { loggedIn: true }, codex: { loggedIn: true } },
        budget: { runs: 1, tokens: 1200 },
      };
    }
    if (url === '/api/fullqa' && opts.method === 'POST' && opts.body?.op === 'runs') {
      return {
        project: 'demo',
        runs: [{
          runId: 'dev-t2-fail',
          env: 'dev',
          tier: 2,
          status: 'failed',
          counts: { total: 3, passed: 2, failed: 1, skipped: 0 },
          summary: '2 passed, 1 failed, 0 skipped',
          durationMs: 4200,
          finishedAt: '2026-12-09T01:00:00Z',
          checks: [
            {
              id: 'G1-OK',
              group: 'GroupAlpha',
              title: 'Alpha OK',
              status: 'passed',
              detail: 'ok',
              durationMs: 900,
              repro: {
                role: 'Teacher',
                account: 'demo_alpha_user',
                course: 'Course Alpha',
                targetUrl: 'https://demo.example.test',
                steps: ['Open demo entry', 'Pick demo_alpha_user'],
              },
            },
            { id: 'G2-OK', group: 'GroupBeta', title: 'Beta OK', status: 'passed', detail: 'ok', durationMs: 800 },
            {
              id: 'G2-FAIL',
              group: 'GroupBeta',
              title: 'Beta Broken',
              status: 'failed',
              detail: '500 Internal Server Error',
              durationMs: 1200,
              evidence: { screenshot: 'tier2-G2-FAIL.png' },
              repro: {
                role: 'Teacher',
                account: 'demo_beta_user',
                course: 'Course Beta',
                targetUrl: 'https://beta.example.test',
                entryHint: 'https://beta.example.test entry',
                steps: ['Open entry page', 'Select demo_beta_user', 'Click Enter'],
                expected: 'Dashboard loads cleanly',
                observed: 'HTTP 500 on /api/crs',
                failedRequests: ['[network] HTTP 500 https://beta.example.test/api/crs'],
              },
            },
            {
              id: 'G2-XSS-URL',
              group: 'GroupBeta',
              title: 'Unsafe URL Check',
              status: 'passed',
              detail: 'ok',
              durationMs: 200,
              repro: {
                targetUrl: 'javascript:alert(1)',
                steps: ['Should not emit href'],
              },
            },
          ],
          leakScan: { ok: true, leakCount: 0 },
        }],
        proposals: [],
        creds: { project: 'demo', env: 'dev', authKind: 'none', ready: true, fields: [] },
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
    icon: name => `<svg data-icon="${name}"></svg>`,
    viewHead: (id, title, sub, actions = '') => `<header id="h-${id}">${title}${sub}${actions}</header>`,
    toast: () => {},
    tr: k => wsT('ko', k),
  });

  await view.refresh();
  const html = root.innerHTML;
  const alertIdx = html.indexOf('id="fqa-priority-alert"');
  const barIdx = html.indexOf('class="fqa-bar"');
  const tiersIdx = html.indexOf('class="fqa-tiers"');
  assert.ok(alertIdx > 0, 'priority alert banner must render on failure');
  assert.ok(alertIdx < barIdx && barIdx < tiersIdx, 'priority alert must render before toolbar and tier cards');
  assert.match(html, /오류 경고/);
  assert.match(html, /Beta Broken/);
  assert.match(html, /500 Internal Server Error/);
  assert.match(html, /data-fqa-jump-file="tier2-G2-FAIL\.png"/);
  assert.match(html, /data-fqa-env-jump="staging"/);

  // Failing group (GroupBeta) should render before all-pass group (GroupAlpha) in group matrix
  const groupCard = html.slice(html.indexOf('class="fqa-group-card'));
  assert.ok(groupCard.indexOf('GroupBeta') < groupCard.indexOf('GroupAlpha'), 'failing group must sort before passing group');

  // Failing check must sort before passing checks in inspector
  const checksList = html.slice(html.indexOf('class="fqa-checks"'));
  assert.ok(checksList.indexOf('G2-FAIL') < checksList.indexOf('G1-OK'), 'failing check must sort first in inspector');

  // Repro guide assertions: alert banner shows account + copy button; failed check expands repro box; passing check collapses into <details>; unsafe javascript: URL never emitted as href
  assert.match(html, /demo_beta_user/);
  assert.match(html, /data-fqa-copy-repro="dev-t2-fail"/);
  assert.match(html, /class="fqa-repro-box is-fail"/);
  assert.match(html, /class="fqa-repro-steps"/);
  assert.match(html, /href="https:\/\/beta\.example\.test"/);
  assert.match(html, /class="fqa-repro-details"/);
  assert.doesNotMatch(html, /href="javascript:/i);

  assert.doesNotMatch(html, /\bonclick=/i);
  assert.doesNotMatch(html, /\bstyle=/i);
});

test('createFullqaView renders general repro environment context, AI validity verdict, and CSP-safe blob modal for screenshots', async () => {
  const verifyCalls = [];
  const artButtons = [];
  const verifyButtons = [];
  const api = async (url, opts = {}) => {
    if (url === '/api/fullqa' && (!opts.method || opts.method === 'GET')) {
      return {
        installed: true,
        projects: [{
          id: 'shop',
          name: 'Shop App',
          envs: ['staging'],
          latest: {
            'staging:tier2': { status: 'failed', counts: { total: 1, passed: 0, failed: 1, skipped: 0 }, summary: '0 passed, 1 failed', durationMs: 2100, finishedAt: '2026-12-09T05:00:00Z' },
          },
        }],
        oauth: { claude: { loggedIn: true }, codex: { loggedIn: true } },
        budget: { runs: 0, tokens: 0 },
      };
    }
    if (url === '/api/fullqa' && opts.body?.op === 'runs') {
      return {
        project: 'shop',
        runs: [{
          runId: 'staging-t2-001',
          env: 'staging',
          tier: 2,
          status: 'failed',
          counts: { total: 1, passed: 0, failed: 1, skipped: 0 },
          summary: '0 passed, 1 failed',
          durationMs: 2100,
          finishedAt: '2026-12-09T05:00:00Z',
          checks: [{
            id: 'CHK-PAY',
            group: 'Checkout',
            title: 'Payment screen',
            status: 'failed',
            detail: 'HTTP 500 on /api/pay',
            durationMs: 1400,
            evidence: { screenshot: 'tier2-CHK-PAY.png', snapshot: 'tier2-CHK-PAY.aria.txt' },
            repro: {
              env: 'staging',
              role: 'Buyer',
              account: 'buyer_demo_01',
              target: 'EU Storefront',
              targetLabel: 'Storefront',
              browser: 'Chromium 1280×800 (en-US)',
              targetUrl: 'https://stg.shop.example/checkout',
              preconditions: ['Connected to staging VPN', 'Cart has 1 item'],
              context: [{ label: 'Currency', value: 'EUR' }, { label: 'Feature flag', value: 'v2-pay' }],
              steps: ['Open checkout', 'Click Pay'],
              expected: 'Order confirmation appears',
              observed: 'HTTP 500 on /api/pay',
            },
          }],
          leakScan: { ok: true, leakCount: 0 },
        }],
        verifications: {},
        proposals: [],
        creds: { project: 'shop', env: 'staging', authKind: 'none', ready: true, fields: [] },
        schedules: { tier1: { installed: false, loaded: false }, tier4: { installed: false, loaded: false } },
      };
    }
    if (url === '/api/fullqa' && opts.body?.op === 'artifact') {
      // 1x1 transparent PNG base64
      const pngBase64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';
      return { kind: 'image/png', mime: 'image/png', fileName: 'tier2-CHK-PAY.png', base64: pngBase64, dataUrl: `data:image/png;base64,${pngBase64}` };
    }
    if (url === '/api/fullqa' && opts.body?.op === 'verify') {
      verifyCalls.push(opts.body);
      return {
        ok: true,
        verification: {
          key: 'staging-t2-001:CHK-PAY',
          verdict: 'valid_bug',
          confidence: 91,
          summary: '실시간 재확인에서도 결제 API 500 오류가 지속됩니다.',
          rootCause: '결제 엔드포인트 서버 오류',
          nextAction: '백엔드 팀에 이슈를 등록하세요.',
          rechecked: { ran: true, stillFailing: true, status: 'failed' },
          engine: 'claude',
          model: 'haiku',
          verifiedAt: '2026-12-09T05:01:00Z',
        },
      };
    }
    throw new Error(`Unexpected call: ${url} ${JSON.stringify(opts.body)}`);
  };

  const root = {
    innerHTML: '',
    querySelector: () => null,
    querySelectorAll: selector => {
      if (selector === '[data-fqa-art]') {
        artButtons.length = 0;
        const fakeBtn = {
          dataset: { fqaArt: 'staging-t2-001', fqaFile: 'tier2-CHK-PAY.png', fqaTitle: 'Payment screen' },
          addEventListener: (ev, fn) => { if (ev === 'click') artButtons.push(fn); },
        };
        return [fakeBtn];
      }
      if (selector === '[data-fqa-verify-run]') {
        verifyButtons.length = 0;
        const fakeBtn = {
          dataset: { fqaVerifyRun: 'staging-t2-001', fqaVerifyCheck: 'CHK-PAY' },
          addEventListener: (ev, fn) => { if (ev === 'click') verifyButtons.push(fn); },
        };
        return [fakeBtn];
      }
      return [];
    },
  };

  const view = createFullqaView(root, {
    api,
    h: s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])),
    icon: name => `<svg data-icon="${name}"></svg>`,
    viewHead: (id, title, sub, actions = '') => `<header id="h-${id}">${title}${sub}${actions}</header>`,
    toast: () => {},
    tr: k => wsT('ko', k),
  });

  await view.refresh();
  // General repro context rendered without hardcoding any domain
  assert.match(root.innerHTML, /Storefront/);
  assert.match(root.innerHTML, /EU Storefront/);
  assert.match(root.innerHTML, /Currency/);
  assert.match(root.innerHTML, /EUR/);
  assert.match(root.innerHTML, /Connected to staging VPN/);
  assert.match(root.innerHTML, /AI로 유효성 확인/);

  // Clicking Screenshot opens centered modal with CSP-safe blob: URL (never data:image/png)
  assert.ok(artButtons.length > 0);
  artButtons[0]();
  await new Promise(r => setTimeout(r, 20));
  assert.match(root.innerHTML, /id="fqa-art-modal"/);
  assert.match(root.innerHTML, /src="blob:/);
  assert.doesNotMatch(root.innerHTML, /src="data:image\/png/);

  // Clicking Verify with AI calls op='verify' and renders verdict card + promote button
  assert.ok(verifyButtons.length > 0);
  verifyButtons[0]();
  await new Promise(r => setTimeout(r, 20));
  assert.equal(verifyCalls.length, 1);
  assert.equal(verifyCalls[0].checkId, 'CHK-PAY');
  assert.match(root.innerHTML, /data-testid="fqa-verdict"/);
  assert.match(root.innerHTML, /실제 이슈 \(유효\)/);
  assert.match(root.innerHTML, /결정 탭에 이슈 올리기/);
  assert.doesNotMatch(root.innerHTML, /\bonclick=/i);
  assert.doesNotMatch(root.innerHTML, /\bstyle=/i);
});

test('createFullqaView supports fail-to-pass resolution + undo, single recheck, batch transient resolve, ignore rules, copy-image button, and 5-run trend dots', async () => {
  const ops = [];
  let resolutions = {};
  let ignoreRules = { console: [], pageerror: [], network: [], business: [] };
  const handlers = {};

  const api = async (url, opts = {}) => {
    if (url === '/api/fullqa' && (!opts.method || opts.method === 'GET')) {
      return {
        installed: true,
        projects: [{
          id: 'app',
          name: 'Demo App',
          envs: ['staging'],
          latest: {
            'staging:tier2': { status: 'failed', counts: { total: 1, passed: 0, failed: 1, skipped: 0 }, summary: '0 passed, 1 failed', durationMs: 1200, finishedAt: '2026-12-09T05:10:00Z' },
          },
        }],
        oauth: { claude: { loggedIn: true }, codex: { loggedIn: true } },
        budget: { runs: 0, tokens: 0 },
      };
    }
    if (url === '/api/fullqa' && opts.body?.op === 'runs') {
      return {
        project: 'app',
        runs: [
          {
            runId: 'staging-t2-002',
            env: 'staging',
            tier: 2,
            status: 'failed',
            counts: { total: 1, passed: 0, failed: 1, skipped: 0 },
            summary: '0 passed, 1 failed',
            durationMs: 1200,
            finishedAt: '2026-12-09T05:10:00Z',
            checks: [{
              id: 'CHK-1',
              group: 'Core',
              title: 'Dashboard',
              status: 'failed',
              detail: 'Transient timeout',
              durationMs: 1000,
              evidence: { screenshot: 'tier2-CHK-1.png' },
              repro: {
                env: 'staging',
                targetUrl: 'https://stg.app.example/dash',
                failedRequests: ['[network] https://cdn.app.example/pixel?t=123 (net::ERR_FAILED)'],
              },
            }],
            leakScan: { ok: true, leakCount: 0 },
          },
          {
            runId: 'staging-t2-001',
            env: 'staging',
            tier: 2,
            status: 'passed',
            counts: { total: 1, passed: 1, failed: 0, skipped: 0 },
            summary: '1 passed, 0 failed',
            durationMs: 900,
            finishedAt: '2026-12-09T04:10:00Z',
            checks: [{ id: 'CHK-1', group: 'Core', title: 'Dashboard', status: 'passed', detail: 'ok', durationMs: 900 }],
            leakScan: { ok: true, leakCount: 0 },
          },
        ],
        verifications: {
          'staging-t2-002:CHK-1': {
            key: 'staging-t2-002:CHK-1',
            verdict: 'transient',
            confidence: 88,
            summary: '일시적 타임아웃으로 현재 정상입니다.',
            rechecked: { ran: true, stillFailing: false, status: 'passed' },
            engine: 'claude',
            model: 'haiku',
            verifiedAt: '2026-12-09T05:11:00Z',
          },
        },
        resolutions,
        ignoreRules,
        proposals: [],
        creds: { project: 'app', env: 'staging', authKind: 'none', ready: true, fields: [] },
        schedules: { tier1: { installed: false, loaded: false }, tier4: { installed: false, loaded: false } },
      };
    }
    ops.push(opts.body);
    if (opts.body?.op === 'resolve') {
      const key = `${opts.body.runId}:${opts.body.checkId}`;
      if (opts.body.undo) {
        delete resolutions[key];
      } else {
        resolutions[key] = { key, status: 'resolved_ok', by: 'user', resolvedAt: '2026-12-09T05:12:00Z' };
      }
      return { ok: true, key, resolution: resolutions[key] || null, resolutions: { ...resolutions } };
    }
    if (opts.body?.op === 'recheck') {
      const key = `${opts.body.runId}:${opts.body.checkId}`;
      resolutions[key] = { key, status: 'recheck_passed', by: 'recheck', resolvedAt: '2026-12-09T05:13:00Z' };
      return { ok: true, recheck: { key, resolved: true, stillFailing: false, status: 'passed', resolution: resolutions[key] } };
    }
    if (opts.body?.op === 'ignore-add') {
      ignoreRules = { ...ignoreRules, [opts.body.kind]: [...ignoreRules[opts.body.kind], opts.body.pattern] };
      return { ok: true, ignoreRules };
    }
    if (opts.body?.op === 'artifact') {
      const pngBase64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';
      return { kind: 'image/png', mime: 'image/png', fileName: 'tier2-CHK-1.png', base64: pngBase64, dataUrl: `data:image/png;base64,${pngBase64}` };
    }
    throw new Error(`Unexpected op: ${JSON.stringify(opts.body)}`);
  };

  const root = {
    innerHTML: '',
    querySelector: sel => {
      if (sel === '#fqa-alert-resolve-transient') {
        return { addEventListener: (ev, fn) => { if (ev === 'click') handlers.batchResolve = fn; } };
      }
      return null;
    },
    querySelectorAll: sel => {
      if (sel === '[data-fqa-resolve-run]') {
        return [{ dataset: { fqaResolveRun: 'staging-t2-002', fqaResolveCheck: 'CHK-1' }, addEventListener: (ev, fn) => { if (ev === 'click') handlers.resolve = fn; } }];
      }
      if (sel === '[data-fqa-unresolve-run]') {
        return [{ dataset: { fqaUnresolveRun: 'staging-t2-002', fqaUnresolveCheck: 'CHK-1' }, addEventListener: (ev, fn) => { if (ev === 'click') handlers.unresolve = fn; } }];
      }
      if (sel === '[data-fqa-recheck-run]') {
        return [{ dataset: { fqaRecheckRun: 'staging-t2-002', fqaRecheckCheck: 'CHK-1' }, addEventListener: (ev, fn) => { if (ev === 'click') handlers.recheck = fn; } }];
      }
      if (sel === '[data-fqa-ignore-pat]') {
        return [{ dataset: { fqaIgnoreKind: 'network', fqaIgnorePat: 'https://cdn\\.app\\.example/pixel' }, addEventListener: (ev, fn) => { if (ev === 'click') handlers.ignoreAdd = fn; } }];
      }
      if (sel === '[data-fqa-art]') {
        return [{ dataset: { fqaArt: 'staging-t2-002', fqaFile: 'tier2-CHK-1.png', fqaTitle: 'Dashboard' }, addEventListener: (ev, fn) => { if (ev === 'click') handlers.openArt = fn; } }];
      }
      return [];
    },
  };

  const view = createFullqaView(root, {
    api,
    h: s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])),
    icon: name => `<svg data-icon="${name}"></svg>`,
    viewHead: (id, title, sub, actions = '') => `<header id="h-${id}">${title}${sub}${actions}</header>`,
    toast: () => {},
    tr: k => wsT('ko', k),
  });

  await view.refresh();
  // 5-run stability dots + batch transient button + recheck + ignore button all rendered
  assert.match(root.innerHTML, /class="fqa-trend-dots"/);
  assert.match(root.innerHTML, /fqa-trend-dot is-ok/);
  assert.match(root.innerHTML, /fqa-trend-dot is-fail/);
  assert.match(root.innerHTML, /id="fqa-alert-resolve-transient"/);
  assert.match(root.innerHTML, /재확인 통과 · 정상으로 전환/);
  assert.match(root.innerHTML, /이 항목만 재점검/);
  assert.match(root.innerHTML, /앞으로 무시/);

  // Clicking "Mark as Normal" clears priority alert and flips status to passed with Undo button
  handlers.resolve();
  await new Promise(r => setTimeout(r, 20));
  assert.doesNotMatch(root.innerHTML, /id="fqa-priority-alert"/);
  assert.match(root.innerHTML, /사용자 정상 확인/);
  assert.match(root.innerHTML, /실패로 되돌리기/);

  // Clicking Undo restores failed state & priority alert
  handlers.unresolve();
  await new Promise(r => setTimeout(r, 20));
  assert.match(root.innerHTML, /id="fqa-priority-alert"/);

  // Clicking "Re-check this item" auto-resolves on pass
  handlers.recheck();
  await new Promise(r => setTimeout(r, 20));
  assert.doesNotMatch(root.innerHTML, /id="fqa-priority-alert"/);
  assert.match(root.innerHTML, /재점검 통과/);

  // Clicking "Ignore future" adds rule to ignore manager
  handlers.ignoreAdd();
  await new Promise(r => setTimeout(r, 20));
  assert.match(root.innerHTML, /무시 규칙 관리 \(1건\)/);

  // Clicking Screenshot modal includes Copy image button + CSP-safe blob URL
  handlers.openArt();
  await new Promise(r => setTimeout(r, 20));
  assert.match(root.innerHTML, /id="fqa-art-copy-img"/);
  assert.match(root.innerHTML, /src="blob:/);
  assert.doesNotMatch(root.innerHTML, /\bonclick=/i);
  assert.doesNotMatch(root.innerHTML, /\bstyle=/i);
});

test('createFullqaView expands run detail inline directly beneath the clicked run row and toggles collapse', async () => {
  const selectHandlers = new Map();
  const api = async (url, opts = {}) => {
    if (url === '/api/fullqa' && (!opts.method || opts.method === 'GET')) {
      return {
        installed: true,
        projects: [{
          id: 'app',
          name: 'Demo App',
          envs: ['staging'],
          latest: {
            'staging:tier2': { status: 'failed', counts: { total: 1, passed: 0, failed: 1, skipped: 0 }, summary: '0 passed, 1 failed', durationMs: 1200, finishedAt: '2026-12-09T05:10:00Z' },
          },
        }],
        oauth: { claude: { loggedIn: true }, codex: { loggedIn: true } },
        budget: { runs: 0, tokens: 0 },
      };
    }
    if (url === '/api/fullqa' && opts.body?.op === 'runs') {
      return {
        project: 'app',
        runs: [
          {
            runId: 'staging-t2-002',
            env: 'staging',
            tier: 2,
            status: 'failed',
            counts: { total: 1, passed: 0, failed: 1, skipped: 0 },
            summary: '0 passed, 1 failed',
            durationMs: 1200,
            finishedAt: '2026-12-09T05:10:00Z',
            checks: [{ id: 'CHK-1', group: 'Core', title: 'Dashboard', status: 'failed', detail: 'HTTP 500', durationMs: 1000 }],
            leakScan: { ok: true, leakCount: 0 },
          },
          {
            runId: 'staging-t2-001',
            env: 'staging',
            tier: 2,
            status: 'passed',
            counts: { total: 1, passed: 1, failed: 0, skipped: 0 },
            summary: '1 passed, 0 failed',
            durationMs: 900,
            finishedAt: '2026-12-09T04:10:00Z',
            checks: [{ id: 'CHK-1', group: 'Core', title: 'Dashboard', status: 'passed', detail: 'ok', durationMs: 900 }],
            leakScan: { ok: true, leakCount: 0 },
          },
        ],
        verifications: {},
        resolutions: {},
        ignoreRules: { console: [], pageerror: [], network: [], business: [] },
        proposals: [],
        creds: { project: 'app', env: 'staging', authKind: 'none', ready: true, fields: [] },
        schedules: { tier1: { installed: false, loaded: false }, tier4: { installed: false, loaded: false } },
      };
    }
    throw new Error(`Unexpected call: ${url}`);
  };

  const root = {
    innerHTML: '',
    querySelector: () => null,
    querySelectorAll: sel => {
      if (sel === '[data-fqa-select]') {
        selectHandlers.clear();
        return ['staging-t2-002', 'staging-t2-001'].map(runId => ({
          dataset: { fqaSelect: runId },
          addEventListener: (ev, fn) => { if (ev === 'click') selectHandlers.set(runId, fn); },
        }));
      }
      return [];
    },
  };

  const view = createFullqaView(root, {
    api,
    h: s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])),
    icon: name => `<svg data-icon="${name}"></svg>`,
    viewHead: (id, title, sub, actions = '') => `<header id="h-${id}">${title}${sub}${actions}</header>`,
    toast: () => {},
    tr: k => wsT('ko', k),
  });

  await view.refresh();
  // Initially first run (staging-t2-002) expands inline BEFORE second run (staging-t2-001)
  const firstItemIdx = root.innerHTML.indexOf('data-fqa-run-item="staging-t2-002"');
  const detailIdx = root.innerHTML.indexOf('class="fqa-detail"');
  const secondItemIdx = root.innerHTML.indexOf('data-fqa-run-item="staging-t2-001"');
  assert.ok(firstItemIdx > 0 && detailIdx > firstItemIdx && detailIdx < secondItemIdx, 'detail must render inline inside the first run item before the second run item');
  assert.match(root.innerHTML, /data-fqa-select="staging-t2-002" aria-expanded="true"/);
  assert.match(root.innerHTML, /data-fqa-select="staging-t2-001" aria-expanded="false"/);

  // Clicking second run expands detail inline inside second run item
  selectHandlers.get('staging-t2-001')();
  const secondItemIdx2 = root.innerHTML.indexOf('data-fqa-run-item="staging-t2-001"');
  const detailIdx2 = root.innerHTML.indexOf('class="fqa-detail"');
  assert.ok(detailIdx2 > secondItemIdx2, 'detail must move inline beneath the newly clicked run');
  assert.match(root.innerHTML, /data-fqa-select="staging-t2-002" aria-expanded="false"/);
  assert.match(root.innerHTML, /data-fqa-select="staging-t2-001" aria-expanded="true"/);

  // Clicking already-open run collapses it while keeping ignore manager accessible
  selectHandlers.get('staging-t2-001')();
  assert.equal(root.innerHTML.indexOf('class="fqa-detail"'), -1, 'clicking active run must collapse detail');
  assert.match(root.innerHTML, /data-fqa-select="staging-t2-001" aria-expanded="false"/);
  assert.match(root.innerHTML, /class="fqa-ignore-mgr"/);
  assert.doesNotMatch(root.innerHTML, /\bonclick=/i);
  assert.doesNotMatch(root.innerHTML, /\bstyle=/i);
});
