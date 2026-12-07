import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { startWeb } from '../todo/web.mjs';
import { buildDecisionModel, sortRunsNewestFirst, kitStaleInfo, criticalAlerts, findLiveJudgeItem } from '../todo/workspace/decision-view.mjs';
import { discoverQuotas, readWorkspaceState, writeWorkspaceState } from '../todo/workspace-store.mjs';

function tempDir(t) {
  const root = mkdtempSync(join(tmpdir(), 'sdlc-todo-workspace-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return root;
}

async function web(t, { override = false } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'sdlc-todo-workspace-web-'));
  const file = join(root, 'todo.md');
  const workspace = override ? join(root, 'settings', 'custom.json') : join(root, 'workspace.json');
  const profiles = join(root, 'profiles');
  const cswap = join(root, 'cswap');
  const env = { SDLC_TODO_WORKSPACE: override ? workspace : '', SDLC_HERMES_PROFILES: profiles, SDLC_CSWAP_DIR: cswap };
  const previous = Object.fromEntries(Object.keys(env).map(key => [key, process.env[key]]));
  Object.assign(process.env, env);
  let server;
  t.after(async () => {
    try { await server?.close(); }
    finally {
      for (const [key, value] of Object.entries(previous)) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
      rmSync(root, { recursive: true, force: true });
    }
  });
  server = await startWeb({ file, feed: join(root, 'feed.json'), searchPath: '', onUrl() {} });
  const url = new URL(server.url);
  const token = new URLSearchParams(url.hash.slice(1)).get('t');
  const request = (pathname, { authenticated = true, ...options } = {}) => fetch(new URL(pathname, url), {
    ...options,
    headers: { ...(authenticated ? { 'X-Todo-Token': token } : {}), ...options.headers },
    signal: AbortSignal.timeout(5000),
  });
  const post = (body, headers) => request('/api/workspace', {
    method: 'POST',
    body: JSON.stringify(body),
    headers: { Origin: url.origin, 'Content-Type': 'application/json', ...headers },
  });
  return { root, file, workspace, profiles, cswap, token, request, post };
}

function writeJson(file, value) {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(value));
}

async function* frames(body) {
  const decoder = new TextDecoder();
  let pending = '';
  for await (const chunk of body) {
    pending += decoder.decode(chunk, { stream: true });
    let end;
    while ((end = pending.indexOf('\n\n')) !== -1) {
      const frame = pending.slice(0, end);
      pending = pending.slice(end + 2);
      if (frame.startsWith('data: ')) yield JSON.parse(frame.slice(6));
    }
  }
}

async function events(ctx) {
  const response = await ctx.request(`/events?t=${ctx.token}`);
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type'), /^text\/event-stream/);
  return frames(response.body);
}

test('GET workspace requires the token and discovers profiles and display-only quotas', async t => {
  const ctx = await web(t);
  const api = '/api/workspace';
  assert.equal((await ctx.request(api, { authenticated: false })).status, 403);
  for (const name of ['planner', 'builder', 'bad profile', 'x'.repeat(65)]) mkdirSync(join(ctx.profiles, name), { recursive: true });
  writeFileSync(join(ctx.profiles, 'planner', 'SOUL.md'), 'private configuration');
  writeFileSync(join(ctx.profiles, 'file-only'), '');
  const explicit = { provider: 'Example AI', account: 'local', window5hPct: 0, windowWeeklyPct: 50, resetIn: '2 hours', status: 'ok', source: 'manual' };
  const quotaFile = join(ctx.root, 'todo-quotas.json');
  writeJson(quotaFile, { quotas: [{ ...explicit, token: 'hidden' }] });
  const reset = '2026-12-04T20:00:00Z';
  writeJson(join(ctx.cswap, 'cache', 'usage.json'), [{
    account: 'person@example.test', email: 'person@example.test', key: 'hidden',
    five_hour: { resets_at: 'person@example.test' },
    seven_day: { utilization: 46, resets_at: reset, token: 'hidden' },
  }]);
  const response = await ctx.request(api);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {
    state: null,
    error: '',
    hermesProfiles: [{ name: 'builder', hasConfig: false }, { name: 'planner', hasConfig: true }],
    quotas: [explicit, { provider: 'Claude Code', account: 'active', window5hPct: null, windowWeeklyPct: 46, resetIn: reset, status: 'ok', source: 'cswap-cache' }],
    capabilities: { canExec: process.platform !== 'win32', hasLegacy: true },
  });
  const override = { ...explicit, provider: 'Claude Code' };
  writeJson(quotaFile, [override, { ...override, window5hPct: 80 }]);
  assert.deepEqual((await (await ctx.request(api)).json()).quotas, [override]);
});

test('workspace rejects invalid writes and broadcasts the saved state version over SSE', async t => {
  const ctx = await web(t);
  assert.equal((await ctx.post({ state: {} }, { 'X-Todo-Token': '' })).status, 403);
  assert.equal((await ctx.post({ state: {} }, { Origin: 'http://example.test' })).status, 403);
  assert.equal((await ctx.post({ state: {} }, { 'Content-Type': 'text/plain' })).status, 403);
  const stream = await events(ctx);
  try {
    const { value: initial } = await stream.next();
    assert.equal(typeof initial.workspaceUpdatedAt, 'number');
    for (const body of [{}, { state: [] }, { state: null }, { state: 'no' }]) {
      const response = await ctx.post(body);
      assert.equal(response.status, 400);
      assert.deepEqual(await response.json(), { error: 'invalid state' });
    }
    const oversized = await ctx.post({ state: { text: 'x'.repeat(64 * 1024) } });
    assert.equal(oversized.status, 413);
    assert.equal((await (await ctx.request('/api/items')).json()).workspaceUpdatedAt, initial.workspaceUpdatedAt);
    assert.equal((await (await ctx.request('/api/workspace')).json()).state, null);

    const state = { version: 1, prefs: { dock: 'left' } };
    const response = await ctx.post({ state });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { ok: true, state });
    assert.deepEqual((await (await ctx.request('/api/workspace')).json()).state, state);
    assert.deepEqual(JSON.parse(readFileSync(ctx.workspace, 'utf8')), state);
    if (process.platform !== 'win32') assert.equal(statSync(ctx.workspace).mode & 0o777, 0o600);
    const { value: updated } = await stream.next();
    assert.ok(updated.workspaceUpdatedAt > initial.workspaceUpdatedAt);
    assert.ok((await (await ctx.request('/api/items')).json()).workspaceUpdatedAt >= updated.workspaceUpdatedAt);
  } finally { await stream.return(); }
});

test('an external atomic replacement at the overridden path broadcasts a workspace update', async t => {
  const ctx = await web(t, { override: true });
  const stream = await events(ctx);
  try {
    const { value: initial } = await stream.next();
    const state = { version: 2 };
    const temp = join(dirname(ctx.workspace), 'external.tmp');
    writeJson(temp, state);
    renameSync(temp, ctx.workspace);
    const { value: updated } = await stream.next();
    assert.ok(updated.workspaceUpdatedAt > initial.workspaceUpdatedAt);
    assert.deepEqual((await (await ctx.request('/api/workspace')).json()).state, state);
  } finally { await stream.return(); }
});

test('workspace file storage handles missing, malformed and oversized JSON', t => {
  const root = tempDir(t);
  const file = join(root, 'settings', 'workspace.json');
  assert.deepEqual(readWorkspaceState(file), { state: null, error: '' });
  const atLimit = { text: 'x'.repeat(64 * 1024 - Buffer.byteLength('{"text":""}')) };
  assert.deepEqual(writeWorkspaceState(file, atLimit), atLimit);
  assert.deepEqual(readWorkspaceState(file), { state: atLimit, error: '' });
  assert.throws(() => writeWorkspaceState(file, { text: 'é'.repeat(32 * 1024) }), { status: 413 });
  assert.deepEqual(readWorkspaceState(file), { state: atLimit, error: '' });
  assert.throws(() => writeWorkspaceState(file, new Date()), { status: 400 });
  assert.deepEqual(readWorkspaceState(join(file, 'child')), { state: null, error: '' });
  for (const [input, reason] of [['[', /valid JSON/], ['[]', /JSON object/], [' '.repeat(64 * 1024 + 1), /too large/]]) {
    writeFileSync(file, input);
    const result = readWorkspaceState(file);
    assert.equal(result.state, null);
    assert.match(result.error, reason);
  }
});

test('quota discovery tolerates bad files and understands the installed cache layout', t => {
  const root = tempDir(t);
  const file = join(root, 'todo.md');
  const cswap = join(root, 'cswap');
  assert.deepEqual(discoverQuotas(file, cswap), []);
  writeFileSync(join(root, 'todo-quotas.json'), '{');
  const cache = join(cswap, 'cache', 'usage.json');
  writeJson(cache, {
    schemaVersion: 2,
    accounts: {
      1: { fetchedAt: 10, lastGood: { five_hour: { pct: 12 } } },
      2: { fetchedAt: 20, email: 'person@example.test', lastGood: { five_hour: { pct: 24 }, seven_day: { pct: 36 } } },
    },
  });
  assert.deepEqual(discoverQuotas(file, cswap), [
    { provider: 'Claude Code', account: 'cached', window5hPct: 24, windowWeeklyPct: 36, resetIn: '', status: 'ok', source: 'cswap-cache' },
  ]);
  writeFileSync(cache, 'invalid');
  assert.deepEqual(discoverQuotas(file, cswap), []);
});

test('/legacy serves the original page with the exact restrictive policy', async t => {
  const ctx = await web(t);
  const response = await ctx.request('/legacy', { authenticated: false });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('content-type'), 'text/html; charset=utf-8');
  assert.equal(response.headers.get('content-security-policy'), "default-src 'self'; img-src 'self' blob:; frame-ancestors 'none'; base-uri 'none'; form-action 'none'");
  const html = await response.text();
  assert.equal(html, readFileSync(new URL('../todo/page/index.html', import.meta.url), 'utf8'));
  assert.ok(!html.includes(ctx.token));
});

test('decision view model strips machine prefixes, separates terminal steps, previews message drafts, and avoids fake recommendations', async t => {
  const ctx = await web(t);
  const asset = await ctx.request('/workspace/decision-view.mjs', { authenticated: false });
  assert.equal(asset.status, 200);
  assert.match(asset.headers.get('content-type'), /text\/javascript/);

  // 1. env-human VPN card with exec/run + suggest should prioritize terminal action and never show suggest as summary or AI pick
  const vpnModel = buildDecisionModel({
    item: {
      id: '217580',
      title: 'PROJ-101 [Backend][API] Overview response timeout',
      waiting: '공장 대기 — env-human: 할 일: VPN을 staging으로 전환하고 터미널에서 OTP를 입력한 뒤 다시 확인하세요. · 조치하면 다음 점검에서 확인해요. ‘조치했어요’를 보내면 그때까지 내 차례에서 내려가요',
      suggest: '조치했어요',
      run: 'open -a Terminal /tmp/staging.command',
      exec: { argv: ['open', '-a', 'Terminal', '/tmp/staging.command'], cwd: '/tmp', why: 'VPN을 staging(으)로 연결' },
      choices: [],
    },
    ticketLabel: 'PROJ-101',
    lang: 'ko',
  });
  assert.equal(vpnModel.kind, 'command');
  assert.equal(vpnModel.headline, '[Backend][API] Overview response timeout');
  assert.doesNotMatch(vpnModel.askText, /공장 대기|env-human|내 차례에서 내려가요/);
  assert.equal(vpnModel.recommendation, null);
  assert.equal(vpnModel.suggestButtonLabel, "'조치했어요' 보내기");
  assert.ok(!vpnModel.contextFacts.some(f => f.text === '조치했어요'));

  // 2. Teams 1:1 draft brief produces message preview card, context facts, and agent-send label while keeping '승인' value
  const dmBrief = [
    '# [결정 D150] PROJ-102 · Teams 1:1 메시지를 보낼까요? (김민수 님)',
    '',
    '## At a glance',
    '- **Your call:** Teams 1:1 메시지를 보낼까요? (김민수 님)',
    '- **What changes:** 하려는 것(TO-BE): 승인하면 아래 본문을 내 계정으로 김민수 님과의 Teams 1:1 대화로 한 번 보냅니다.',
    '- **Background:** 지금(AS-IS): 프론트 수정 요청 초안이 준비되어 있습니다.',
    '',
    '## 받는 사람',
    '김민수 님 (Teams 1:1)',
    '',
    '## 보낼 본문',
    '민수님, PROJ-102 빈 목록 차단 화면 수정 부탁드립니다.',
    '',
    '## 포함되는 링크',
    '- PROJ-102 → https://example.atlassian.net/browse/PROJ-102',
  ].join('\n');
  const msgModel = buildDecisionModel({
    item: { id: 'dm1', brief: '/tmp/dm1.brief.md', title: '[결정 D150] PROJ-102 · Teams 1:1 메시지를 보낼까요? (김민수 님)', choices: ['승인', '보류'], pick: 1 },
    art: { markdown: dmBrief },
    ticketLabel: 'PROJ-102',
    lang: 'ko',
  });
  assert.equal(msgModel.kind, 'message');
  assert.equal(msgModel.messageDraft?.recipient, '김민수 님 (Teams 1:1)');
  assert.match(msgModel.messageDraft?.body || '', /PROJ-102 빈 목록/);
  assert.equal(msgModel.messageDraft?.links.length, 1);
  assert.ok(msgModel.contextFacts.some(f => f.text.includes('프론트 수정 요청 초안')));
  assert.equal(msgModel.choiceButtons[0].value, '승인');
  assert.equal(msgModel.choiceButtons[0].label, '이대로 에이전트가 보내기');
  assert.equal(msgModel.choiceButtons[0].isPrimary, true);

  // 3. Legacy manual Teams sideAction detects delegation option and does not force primary highlight when pick is null
  const legacyMsg = buildDecisionModel({
    item: {
      id: '8578a4',
      title: 'PROJ-102 빈 목록 배포 차단 정책 결정',
      waiting: '공장 대기 — 병행 할 일: Teams 1:1로 김민수 님께 PROJ-102 빈 목록 차단 수정 요청 보내기 · 하신 뒤 했다고 답해 주세요',
      choices: ['했어요', '아직이에요'],
      pick: null,
    },
    ticketLabel: 'PROJ-102',
    lang: 'ko',
  });
  assert.equal(legacyMsg.manualMessage?.recipient, '김민수');
  assert.ok(legacyMsg.choiceButtons.every(c => !c.isPrimary));
  assert.equal(legacyMsg.recommendation, null);

  // 4. Factory fix card surfaces real subject in headline and cleans raw jargon
  const fixModel = buildDecisionModel({
    item: {
      id: '8d6f89',
      title: '[공장 수정] 스테이징 클러스터 연결 금지 티켓에서 환경 대기가 안 풀림',
      waiting: '공장 수정 필요 — 결정 D149 fix-now. 수정 에이전트에게 맡기거나 보류해 주세요.',
      choices: ['에이전트에게 맡기기', '보류'],
      pick: 1,
      notes: ['서명 0123456789abcdef0123456789abcdef · 3회 · 날짜: 2026-12-01, 2026-12-04 · 근거: /tmp/a.json'],
    },
    lang: 'ko',
  });
  assert.equal(fixModel.kind, 'delegate');
  assert.equal(fixModel.headline, '스테이징 클러스터 연결 금지 티켓에서 환경 대기가 안 풀림');
  assert.doesNotMatch(fixModel.askText, /D149|fix-now|공장 수정 필요/);
  assert.equal(fixModel.contextFacts.length, 1);
  assert.doesNotMatch(fixModel.contextFacts[0].text, /0123456789abcdef/);

  // 5. Stale intent.md Your call never overwrites live item.waiting when item.brief is absent
  const staleIntent = buildDecisionModel({
    item: {
      id: 'st1',
      title: 'PROJ-103 Deploy pipeline',
      waiting: 'Staging deploy failed — retry or skip?',
      choices: ['Retry', 'Skip'],
      pick: null,
    },
    art: { markdown: '# Intent\n\n## At a glance\n- **Your call:** none\n' },
    ticketLabel: 'PROJ-103',
    lang: 'en',
  });
  assert.equal(staleIntent.askText, 'Staging deploy failed — retry or skip?');

  // 6. Identical headline/askText preserves askHint + calloutText, and English delegation avoids Korean channel label
  const sameHeadline = buildDecisionModel({
    item: {
      id: 'eq1',
      title: 'PROJ-104 VPN을 staging으로 전환하세요',
      waiting: '공장 대기 — env-human: 할 일: VPN을 staging으로 전환하세요 · 조치하면 다음 점검에서 확인해요. ‘조치했어요’를 보내면 그때까지 내 차례에서 내려가요',
    },
    ticketLabel: 'PROJ-104',
    lang: 'ko',
  });
  assert.equal(sameHeadline.askText, '');
  assert.equal(sameHeadline.calloutText, 'VPN을 staging으로 전환하세요');
  assert.ok(sameHeadline.askHint.length > 0);
  const enMsg = buildDecisionModel({
    item: { id: 'en1', title: 'Notify', waiting: '메신저로 Alex 님께 배포 완료 알려주세요' },
    lang: 'en',
  });
  assert.equal(enMsg.manualMessage?.channel, 'messenger');
  assert.equal(enMsg.manualMessage?.recipient, 'Alex');
  const teamsParticle = buildDecisionModel({
    item: { id: 'tp1', title: 'Notify', waiting: 'Teams 1:1에서 김민수 님께 수정 요청 보내기' },
    lang: 'ko',
  });
  assert.equal(teamsParticle.manualMessage?.recipient, '김민수');
  const nonTermExec = buildDecisionModel({
    item: { id: 'ex1', title: 'Rebuild', exec: { argv: ['npm', 'run', 'build'], cwd: '/tmp', why: 'Rebuild bundle' } },
    lang: 'en',
  });
  assert.equal(nonTermExec.kindLabel, 'Run command');
  assert.doesNotMatch(nonTermExec.askHint, /Terminal/i);
  const nonDraftTeamsTask = buildDecisionModel({
    item: {
      id: 'tm1',
      title: 'PROJ-200 Teams 알림 발송 실패 원인 수정',
      waiting: 'VPN을 staging으로 전환하고 다시 실행하세요.',
      run: 'open -a Terminal /tmp/vpn.command',
    },
    ticketLabel: 'PROJ-200',
    lang: 'ko',
  });
  assert.equal(nonDraftTeamsTask.kind, 'command');
  assert.equal(nonDraftTeamsTask.askText, 'VPN을 staging으로 전환하고 다시 실행하세요.');

  // 7. In-app Jira reply card peels direct-reply hint, tucks timestamp trace into rawWaiting, and highlights --pick 1
  const jiraDirect = buildDecisionModel({
    item: {
      id: 'jr1',
      title: 'PROJ-301 응답 중 연결 종료 로그 등급 낮추기',
      waiting: '공장 대기 — Jira 내 차례: 본인(보고자·담당자) 회신 대기 — 심사 QA 확인을 기다려요 · 앱에서 권장 답을 누르거나 답글을 남기면 공장이 Jira에 반영하고 이어가요 · [2026-12-07T10:48:22+09:00 tt=040d1377 todo] 상태 유지',
      choices: ['심사 검수 완료 (운영 반영 대기)', 'Jira에 답했어요'],
      pick: 1,
    },
    ticketLabel: 'PROJ-301',
    lang: 'ko',
  });
  assert.equal(jiraDirect.kind, 'choice');
  assert.equal(jiraDirect.askText, '본인(보고자·담당자) 회신 대기 — 심사 QA 확인을 기다려요');
  assert.doesNotMatch(jiraDirect.askText, /tt=040d1377/);
  assert.match(jiraDirect.rawWaiting, /tt=040d1377/);
  assert.match(jiraDirect.askHint, /자동으로 반영돼요/);
  assert.equal(jiraDirect.choiceButtons[0].isPrimary, true);
  assert.equal(jiraDirect.recommendation?.label, '심사 검수 완료 (운영 반영 대기)');
});

test('workspace view helpers sort runs newest-first, detect stale kit, filter critical alerts, and bind live judge card', async t => {
  const ctx = await web(t);
  const html = await (await ctx.request('/', { authenticated: false })).text();
  assert.match(html, /id="top-banners"/);
  assert.match(html, /id="quit-dialog"/);

  // Chronological oldest-first feed (45 runs) must surface newest 40 first
  const chronoRuns = Array.from({ length: 45 }, (_, i) => ({
    key: i % 2 === 0 ? 'PROJ-10' : 'PROJ-20',
    label: `run-${i}`,
    startedAt: new Date(Date.UTC(2026, 10, 30, 0, i)).toISOString(),
  }));
  const sorted = sortRunsNewestFirst(chronoRuns);
  assert.equal(sorted[0].label, 'run-44');
  assert.equal(sorted[39].label, 'run-5');
  assert.equal(sorted.at(-1).label, 'run-0');
  assert.equal(sortRunsNewestFirst([{ label: 'first' }, { label: 'second' }])[0].label, 'second');

  // B-17 stale kit version detection
  assert.deepEqual(kitStaleInfo({ running: '3.18.0', disk: '3.18.2', server: 'app' }), { stale: true, running: '3.18.0', disk: '3.18.2', server: 'app' });
  assert.equal(kitStaleInfo({ running: '3.18.2', disk: '3.18.2', server: 'app' }).stale, false);
  assert.equal(kitStaleInfo(null).stale, false);

  // Critical alerts filter
  const bad = criticalAlerts({ alerts: [{ level: 'warn', text: 'slow' }, { level: 'bad', text: 'Notifier disconnected' }, { level: 'bad', text: '' }] });
  assert.deepEqual(bad, [{ level: 'bad', text: 'Notifier disconnected' }]);

  // Live pinned judge card binding (normal + pending unread toggle)
  const items = [
    { id: '1', title: 'Normal item', pin: false, done: false, choices: ['켜기', '끄기'] },
    { id: 'j1', title: '[공장 설정] 판정 에이전트(judge): 켜짐', pin: true, done: false, choices: ['켜기', '끄기'], pick: 1, unread: 0, events: [] },
  ];
  const live = findLiveJudgeItem(items);
  assert.equal(live?.item.id, 'j1');
  assert.equal(live?.enabled, true);
  assert.equal(live?.pending, false);
  assert.equal(live?.onLabel, '켜기');
  assert.equal(live?.offLabel, '끄기');

  const pendingOff = findLiveJudgeItem([
    { ...items[1], unread: 1, events: [{ at: '2026-12-07 10:00', who: 'human', what: 'reply — 끄기' }] },
  ]);
  assert.equal(pendingOff?.enabled, false);
  assert.equal(pendingOff?.pending, true);
});
