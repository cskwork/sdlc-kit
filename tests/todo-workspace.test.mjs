import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs, { mkdtempSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { BUILTIN_ADVISORS, BUILTIN_COMMON_SKILLS } from '../todo/advisor-brief.mjs';
import { startWeb } from '../todo/web.mjs';
import {
  buildDecisionModel, sortRunsNewestFirst, kitStaleInfo, criticalAlerts, findLiveJudgeItem,
  judgeVerdictsForKey, filterJudgeVerdicts, normalizeFeedJudge, normalizeFeedDiscoveries,
  normalizeFeedFlags, formatFactoryFlagCommand,
  normalizeJudgePolicy, formatJudgePolicyCommand, judgePoliciesMatch,
  taskPriorityInfo, sortTasksByPriority, sortDoneNewestFirst, normalizeFeedJobs, formatRunJobCommand, isJobRunnable,
  humanizeFactoryFixText, cleanDecisionTitle,
  normalizeHostTelemetry, normalizeParallelLanes, formatLanesCommand, evaluateLanesLoad,
  classifyEvidenceImage, collectEvidenceItems, stripAtAGlanceEvidenceLine, EVIDENCE_MAX,
  assessFeedFreshness, humanizeJobSummary, buildJobObservability, jobMatchesFilter, JOB_FILTERS,
  jobScheduleSpec, slotsForDate, computeNextRun,
  suggestionPrompt, isSuggestionPrompt, parseSuggestion, latestSuggestion, suggestionValue, promptAsks,
  hasReplyPlaceholder, analyzeReplyLoop, aiLink,
} from '../todo/workspace/decision-view.mjs';
import {
  LANES_RANGE, DEFAULT_JUDGE_POLICY, JUDGE_CONFIDENCE_RANGE, defaultState, DEFAULT_PREFS, PREF_CHOICES, SCHEDULES, MANUAL_RUNNABLE_JOBS,
  ADVISORS, COMMON_SKILLS,
} from '../todo/workspace/defaults.js';
import { DICT_KEYS, EN_SCHEDULES, t as wsT } from '../todo/workspace/i18n.js';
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
  const { host, ...rest } = await response.json();
  assert.deepEqual(rest, {
    state: null,
    error: '',
    hermesProfiles: [{ name: 'builder', hasConfig: false }, { name: 'planner', hasConfig: true }],
    quotas: [explicit, { provider: 'Claude Code', account: 'active', window5hPct: null, windowWeeklyPct: 46, resetIn: reset, status: 'ok', source: 'cswap-cache' }],
    capabilities: { canExec: process.platform !== 'win32', hasLegacy: true },
  });
  assert.equal(typeof host, 'object');
  assert.ok(host && Number.isInteger(host.cpuCores) && host.cpuCores >= 1);
  assert.ok(Number.isInteger(host.recommendedLanes) && host.recommendedLanes >= 1 && host.recommendedLanes <= 8);
  assert.ok(host.comfortableLanes >= 1 && host.comfortableLanes <= host.recommendedLanes);
  assert.ok(host.maxSafeLanes >= host.recommendedLanes && host.maxSafeLanes <= 8);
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
    // The stream also broadcasts item refreshes with the same workspace version.
    let updated;
    do {
      const frame = await stream.next();
      assert.equal(frame.done, false, 'the workspace update must arrive before the stream closes');
      updated = frame.value;
    } while (updated.workspaceUpdatedAt === initial.workspaceUpdatedAt);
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

test('factory job publication retries only busy renames of the same private file', t => {
  const root = tempDir(t);
  const file = join(root, 'goal.json');
  const publish = state => writeWorkspaceState(file, state, { retryWhile: () => true });
  writeWorkspaceState(file, { step: 'build' });
  const rename = fs.renameSync;
  const sources = [];
  const delays = [];
  t.mock.method(Atomics, 'wait', (_array, _index, _value, ms) => { delays.push(ms); });
  let failures = ['EPERM', 'EBUSY'];
  t.mock.method(fs, 'renameSync', (temp, dest) => {
    assert.equal(dest, file);
    sources.push(temp);
    if (failures.length) throw Object.assign(new Error('rename refused'), { code: failures.shift() });
    rename(temp, dest);
  });
  assert.deepEqual(publish({ step: 'evidence' }), { step: 'evidence' });
  assert.equal(new Set(sources).size, 1);
  assert.deepEqual(delays, [20, 40]);
  const saved = readFileSync(file, 'utf8');
  assert.deepEqual(JSON.parse(saved), { step: 'evidence' });
  failures = ['EPERM'];
  sources.length = delays.length = 0;
  // The caller owned the lease before waiting, but a replacement took it while asleep.
  assert.throws(() => writeWorkspaceState(file, { step: 'obsolete' },
    { retryWhile: () => delays.length === 0 }), { code: 'EPERM' });
  assert.equal(sources.length, 1);
  assert.deepEqual(delays, [20]);
  assert.equal(readFileSync(file, 'utf8'), saved);
  for (const [code, attempts, write] of [['EPERM', 6, publish], ['EIO', 1, publish],
    ['EPERM', 1, state => writeWorkspaceState(file, state)]]) {
    failures = Array(7).fill(code);
    sources.length = delays.length = 0;
    assert.throws(() => write({ step: 'done' }), { code });
    assert.equal(sources.length, attempts);
    assert.equal(delays.length, attempts - 1);
    assert.equal(readFileSync(file, 'utf8'), saved);
    assert.deepEqual(fs.readdirSync(root), ['goal.json']);
  }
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

test('live judge card supports legacy on|off and three-way on|shadow|off choices', () => {
  const legacy = findLiveJudgeItem([{ id: 'j2', title: '[공장 설정] 판정 에이전트(judge): 꺼짐', pin: true, choices: ['켜기', '끄기'], pick: null, unread: 0, events: [] }]);
  assert.equal(legacy?.mode, 'off');
  assert.equal(legacy?.enabled, false);
  assert.equal(legacy?.shadowLabel, '');

  const three = { id: 'j3', title: '[Factory setting] Judge agent: on', pin: true, choices: ['on', 'shadow', 'off'], pick: 2, unread: 0, events: [] };
  const picked = findLiveJudgeItem([three]);
  assert.deepEqual(
    { mode: picked.mode, enabled: picked.enabled, on: picked.onLabel, shadow: picked.shadowLabel, off: picked.offLabel, pending: picked.pending },
    { mode: 'shadow', enabled: false, on: 'on', shadow: 'shadow', off: 'off', pending: false },
  );
  const pendingOn = findLiveJudgeItem([{ ...three, unread: 1, events: [{ who: 'human', what: 'reply — on' }] }]);
  assert.equal(pendingOn.mode, 'on');
  assert.equal(pendingOn.enabled, true);
  assert.equal(pendingOn.pending, true);
  const koTitle = findLiveJudgeItem([{ id: 'j4', title: '판정 에이전트: 기록만', pin: true, choices: ['켜기', '기록만', '끄기'], unread: 0 }]);
  assert.equal(koTitle.mode, 'shadow');
  assert.equal(koTitle.shadowLabel, '기록만');
  assert.equal(findLiveJudgeItem([{ ...three, done: true }]), null);
  assert.equal(findLiveJudgeItem([{ ...three, choices: ['shadow', 'off'] }]), null);
});

const judgeFeed = {
  version: 1,
  judge: {
    mode: 'shadow', minConfidence: 0.8,
    accuracy: { at: '2026-12-06T00:00:00Z', windowDays: 28, minDecided: 10, threshold: 0.85, decided: 3, agree: 3, rate: 1, short: false, action: '' },
    stats: { windowDays: 28, total: 5, decided: 2, applied: 1, escalated: 2, advice: 0, promotion: 1, confidenceAvg: 0.82, costUsd: 0.4 },
    recent: [
      { at: '2026-12-05T09:00:00Z', kind: 'choice', key: 'PROJ-1', title: 'Pick retry policy', decision: 'decide', applied: true, option: 'Retry', risk: 'low', confidence: 0.86, against: 'Retry may hide a real outage', why: 'Same choice as last week', humanNeeded: '', costUsd: 0.1 },
      { at: '2026-12-06T09:00:00Z', kind: 'human-risk', key: 'PROJ-1', title: '<b>Drop table?</b>', decision: 'escalate', applied: false, option: '', risk: 'high', confidence: 0.4, against: 'x', why: 'Irreversible', humanNeeded: 'Production data', costUsd: 0.1 },
      { at: '2026-12-04T09:00:00Z', kind: 'stg', key: 'PROJ-2', title: 'Promote to staging', decision: 'decide', applied: false, risk: 'low', confidence: 92 },
      { at: 'not-a-date', kind: 'promotion', key: 'PROJ-3', decision: 'escalate', confidence: null },
      { at: '2026-12-01T09:00:00Z', kind: 'bogus', key: 'PROJ-4', decision: 'nope' },
      'garbage',
    ],
  },
};

test('judge feed helpers normalize v1 feeds, order verdicts newest-first, and filter', () => {
  assert.equal(normalizeFeedJudge(null), null);
  assert.equal(normalizeFeedJudge({ version: 1, items: {} }), null);
  assert.equal(normalizeFeedJudge({ judge: [] }), null);
  const minimal = normalizeFeedJudge({ judge: {} });
  assert.equal(minimal.mode, 'off');
  assert.equal(minimal.minConfidencePct, 80);
  assert.equal(minimal.accuracy, null);
  assert.deepEqual(minimal.recent, []);
  assert.equal(minimal.stats.windowDays, 28);

  const j = normalizeFeedJudge(judgeFeed);
  assert.equal(j.mode, 'shadow');
  assert.equal(j.recent.length, 5);
  assert.deepEqual(j.recent.map(v => v.key), ['PROJ-1', 'PROJ-1', 'PROJ-2', 'PROJ-4', 'PROJ-3']);
  assert.equal(j.recent[0].title, '<b>Drop table?</b>', 'raw text is kept for h() escaping at render time');
  assert.equal(j.recent[2].confidencePct, 92, 'percent-scale confidence is accepted');
  assert.equal(j.recent[3].decision, 'error');
  assert.equal(j.recent[3].kind, 'choice');
  assert.equal(j.accuracy.state, 'collecting');
  assert.equal(normalizeFeedJudge({ judge: { accuracy: { decided: 12, minDecided: 10, rate: 0.7, threshold: 0.85 } } }).accuracy.short, true);
  assert.equal(normalizeFeedJudge({ judge: { accuracy: { decided: 12, minDecided: 10, rate: 0.9 } } }).accuracy.state, 'measured');

  const forKey = judgeVerdictsForKey(judgeFeed, 'PROJ-1');
  assert.deepEqual(forKey.map(v => v.decision), ['escalate', 'decide']);
  assert.deepEqual(judgeVerdictsForKey(judgeFeed, ''), []);
  assert.deepEqual(judgeVerdictsForKey({}, 'PROJ-1'), []);

  assert.equal(filterJudgeVerdicts(j.recent, 'all').length, 5);
  assert.deepEqual(filterJudgeVerdicts(j.recent, 'decided').map(v => v.key), ['PROJ-1', 'PROJ-2']);
  assert.deepEqual(filterJudgeVerdicts(j.recent, 'escalated').map(v => v.key), ['PROJ-1', 'PROJ-3']);
  assert.deepEqual(filterJudgeVerdicts(j.recent, 'promotion').map(v => v.kind), ['stg', 'promotion']);
  assert.equal(filterJudgeVerdicts(j.recent, 'unknown').length, 5);
  assert.deepEqual(filterJudgeVerdicts(null, 'all'), []);
});

test('judge policy helpers fill defaults, clamp thresholds, and format one backend command', () => {
  assert.deepEqual(DEFAULT_JUDGE_POLICY, {
    ticketFiling: false, devPromotion: true, stgPromotion: true, lowRiskChoices: true,
    minConfidence: 0.8, ticketFilingMinConfidence: 0.9, updatedAt: '',
  });
  assert.deepEqual(defaultState().judgePolicy, { ...DEFAULT_JUDGE_POLICY });
  assert.deepEqual(JUDGE_CONFIDENCE_RANGE.minConfidence, { min: 60, max: 99, step: 1 });
  assert.deepEqual(JUDGE_CONFIDENCE_RANGE.ticketFilingMinConfidence, { min: 70, max: 99, step: 1 });

  for (const raw of [null, undefined, [], 'on', {}]) assert.deepEqual(normalizeJudgePolicy(raw), { ...DEFAULT_JUDGE_POLICY });
  const p = normalizeJudgePolicy({
    ticketFiling: 'on', devPromotion: 'off', stgPromotion: false, lowRiskChoices: 'maybe',
    minConfidence: 85, ticketFilingMinConfidence: '0.93', updatedAt: '2026-12-01T00:00:00Z', extra: 'dropped',
  });
  assert.deepEqual(p, {
    ticketFiling: true, devPromotion: false, stgPromotion: false, lowRiskChoices: true,
    minConfidence: 0.85, ticketFilingMinConfidence: 0.93, updatedAt: '2026-12-01T00:00:00Z',
  });
  assert.equal(normalizeJudgePolicy({ minConfidence: 0.2, ticketFilingMinConfidence: 0.5 }).minConfidence, 0.6, 'clamped to 60%');
  assert.equal(normalizeJudgePolicy({ minConfidence: 0.2, ticketFilingMinConfidence: 0.5 }).ticketFilingMinConfidence, 0.7, 'clamped to 70%');
  assert.equal(normalizeJudgePolicy({ minConfidence: 1, ticketFilingMinConfidence: 100 }).minConfidence, 0.99);
  assert.equal(normalizeJudgePolicy({ minConfidence: 0.876 }).minConfidence, 0.88, 'whole percents only');
  assert.equal(normalizeJudgePolicy({ minConfidence: 'x' }, { minConfidence: 0.7 }).minConfidence, 0.7, 'invalid falls back');
  assert.equal(normalizeJudgePolicy({}, { devPromotion: false }).devPromotion, false);

  assert.equal(formatJudgePolicyCommand(DEFAULT_JUDGE_POLICY),
    'policy ticketFiling=off devPromotion=on stgPromotion=on lowRiskChoices=on minConfidence=0.80 ticketFilingMinConfidence=0.90');
  assert.equal(formatJudgePolicyCommand(p),
    'policy ticketFiling=on devPromotion=off stgPromotion=off lowRiskChoices=on minConfidence=0.85 ticketFilingMinConfidence=0.93');
  assert.doesNotMatch(formatJudgePolicyCommand({ minConfidence: 1 }), /\n/);

  assert.equal(judgePoliciesMatch(DEFAULT_JUDGE_POLICY, { ...DEFAULT_JUDGE_POLICY, updatedAt: 'later' }), true);
  assert.equal(judgePoliciesMatch(DEFAULT_JUDGE_POLICY, { minConfidence: 81 }), false);
  assert.equal(judgePoliciesMatch(DEFAULT_JUDGE_POLICY, null), false);

  assert.equal(normalizeFeedJudge({ judge: {} }).policy, null, 'feeds without a policy stay unchanged');
  const live = normalizeFeedJudge({ judge: { mode: 'on', policy: { ticketFiling: true, minConfidence: 0.9, updatedAt: '2026-12-02T09:00:00Z' } } });
  assert.deepEqual(live.policy, { ...DEFAULT_JUDGE_POLICY, ticketFiling: true, minConfidence: 0.9, updatedAt: '2026-12-02T09:00:00Z' });
  assert.equal(normalizeFeedJudge({ judge: { policy: 'on' } }).policy, null);
});

test('discovery feed helper normalizes caps, statuses, and only keeps https Jira links', () => {
  assert.equal(normalizeFeedDiscoveries({ version: 1 }), null);
  const off = normalizeFeedDiscoveries({ discoveries: { enabled: false, mode: 'on' } });
  assert.equal(off.mode, 'off');
  assert.equal(off.label, 'ai-self-discovered');
  assert.equal(off.lastScanAt, null);
  assert.deepEqual(off.cap, { daily: 0, dailyUsed: 0, weekly: 0, weeklyUsed: 0 });

  const d = normalizeFeedDiscoveries({ discoveries: {
    enabled: true, mode: 'shadow', label: 'ai-self-discovered', minConfidence: 0.9, lastScanAt: '2026-12-07T01:00:00Z',
    cap: { daily: 1, dailyUsed: 0, weekly: 3, weeklyUsed: 1 },
    recent: [
      { id: 'a', at: '2026-12-06T01:00:00Z', service: 'api', title: 'Timeouts', userImpact: 'Login fails for some users', confidence: 0.93, status: 'filed', jiraKey: 'PROJ-9', jiraUrl: 'https://example.atlassian.net/browse/PROJ-9' },
      { id: 'b', at: '2026-12-07T01:00:00Z', service: 'web', title: 'Errors', confidence: 0.91, status: 'pending-approval', todoId: 'abc123', jiraUrl: 'javascript:alert(1)' },
      { id: 'c', at: '2026-12-05T01:00:00Z', status: 'weird', jiraKey: 'not a key', jiraUrl: 'http://example.atlassian.net/browse/PROJ-1' },
    ],
  } });
  assert.equal(d.mode, 'shadow');
  assert.equal(d.minConfidencePct, 90);
  assert.deepEqual(d.cap, { daily: 1, dailyUsed: 0, weekly: 3, weeklyUsed: 1 });
  assert.deepEqual(d.recent.map(x => x.id), ['b', 'a', 'c']);
  assert.equal(d.pending, 2);
  assert.equal(d.recent[0].jiraUrl, '', 'non-https URLs are dropped');
  assert.equal(d.recent[0].todoId, 'abc123');
  assert.equal(d.recent[0].label, 'ai-self-discovered', 'items inherit the feed label');
  assert.equal(d.recent[1].jiraUrl, 'https://example.atlassian.net/browse/PROJ-9');
  assert.equal(d.recent[2].status, 'pending-approval');
  assert.equal(d.recent[2].jiraKey, '');
  assert.equal(d.recent[2].jiraUrl, '');
});

test('workspace stylesheet keeps Kanban polish: no edge stripes, clipping, or colored glow pulses', () => {
  const css = readFileSync(new URL('../todo/workspace/styles.css', import.meta.url), 'utf8');
  const rules = [...css.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(m => ({ selectors: m[1].split(',').map(x => x.trim()), body: m[2] }));
  const bodies = test => rules.filter(r => r.selectors.some(test)).map(r => r.body);
  assert.doesNotMatch(css, /\.kcard::before/, 'no generic card stripe');
  for (const body of bodies(sel => /^\.kcard\S*::before$/.test(sel))) {
    assert.doesNotMatch(body, /inset-block:\s*0/, 'card pseudo elements are dots, not stripes');
    assert.match(body, /border-radius:\s*50%/);
  }
  for (const body of bodies(sel => sel === '.kcard')) assert.doesNotMatch(body, /overflow:\s*hidden/);
  assert.doesNotMatch(css, /\.board-list \.row[^{]*::after/, 'no list row stripe');
  for (const body of bodies(sel => /^\.kcol/.test(sel))) assert.doesNotMatch(body, /border-block-start/, 'columns carry no colored top border');
  for (const body of bodies(sel => sel === '.board-list .row-main')) assert.doesNotMatch(body, /cursor:\s*pointer/);
  assert.doesNotMatch(css, /1\.5px/, 'rings are whole pixels');
  for (const body of bodies(sel => /\.is-pulse$/.test(sel))) assert.doesNotMatch(body, /box-shadow/);
  const keyframes = css.match(/@keyframes live-pulse\s*\{([\s\S]*?)\n\}/);
  assert.ok(keyframes, 'live-pulse keyframes exist');
  assert.doesNotMatch(keyframes[1], /box-shadow/);
  assert.match(css, /:is\(\.phase-filter-btn, \.kcard[^)]*\) \.ph-dot\.is-pulse\s*\{\s*animation:\s*none/);
  assert.match(css, /::selection\s*\{/);
  for (const prop of ['caret-color', 'scrollbar-color', 'accent-color']) assert.match(css, new RegExp(`${prop}:`));
  assert.match(css, /\.kcard-meta \.sep::before\s*\{\s*content:\s*"·"/);
  for (const sel of ['.kcard.is-working', '.kcard.is-blocked', '.msg.msg-live']) {
    for (const body of bodies(x => x === sel || x.startsWith(`${sel}:`))) {
      assert.doesNotMatch(body, /inset 0 0 0 1px color-mix/, `${sel} uses a border, not a colored box-shadow ring`);
    }
  }
  assert.ok(bodies(sel => sel === '.kcard').some(body => /border:\s*1px solid transparent/.test(body)), 'base card reserves the 1px border');
  for (const body of bodies(sel => sel === '.msg.msg-live')) assert.match(body, /border:\s*1px solid color-mix/);
});

test('settings and automation render the judge policy controls without spamming replies', () => {
  const app = readFileSync(new URL('../todo/workspace/app.js', import.meta.url), 'utf8');
  const settings = app.slice(app.indexOf('function renderSettingsContent('), app.indexOf('function switchRow('));
  assert.match(settings, /\$\{judgePolicySettingsHtml\(\)\}/, 'Settings includes the judge policy section');
  const section = app.slice(app.indexOf('function judgePolicySettingsHtml('), app.indexOf('function updateJudgeConfLive('));
  assert.match(section, /id="set-judge"/);
  assert.match(section, /type="range"[^>]*data-judge-conf="\$\{key\}"[^>]*min="\$\{min\}" max="\$\{max\}" step="\$\{step\}"/);
  assert.match(section, /<output class="mono range-val"/);
  assert.match(section, /data-action="judge-policy-apply"/);
  assert.match(section, /switchRow\('judge-policy-switch'/);
  assert.match(section, /data-action="judge-mode"/);
  assert.match(section, /jp\.sync\.\$\{sync\}/);
  const summary = app.slice(app.indexOf('function judgePolicySummaryHtml('), app.indexOf('function judgePolicySettingsHtml('));
  assert.match(summary, /data-action="judge-policy-quick"/);
  assert.match(summary, /data-action="judge-policy-tune"/);
  assert.match(app, /\$\{judgePolicySummaryHtml\(\)\}\n\s*<section class="plate judge-plate"/, 'Judge sub-panel shows the summary');
  // Dragging a slider only updates the draft in place; only Apply/quick toggles send the policy reply.
  const live = app.slice(app.indexOf('function updateJudgeConfLive('), app.indexOf('async function saveJudgePolicy('));
  assert.doesNotMatch(live, /sendItemOp|persistWorkspace/);
  assert.match(app, /if \(e\.target\.dataset\?\.judgeConf\) \{ updateJudgeConfLive\(e\.target\); return; \}/);
  const save = app.slice(app.indexOf('async function saveJudgePolicy('), app.indexOf('function renderJudgePanel('));
  assert.equal((save.match(/sendItemOp\(/g) || []).length, 1);
  assert.match(save, /formatJudgePolicyCommand\(policy, previous\)/);
  assert.match(app, /judgePolicy: normalizeJudgePolicy\(saved\.judgePolicy, DEFAULT_JUDGE_POLICY\)/, 'mergeWorkspace validates the saved policy');

  const en = new Set(DICT_KEYS.en);
  const ko = new Set(DICT_KEYS.ko);
  const keys = [
    'jp.title', 'jp.intro', 'jp.mode', 'jp.mode.on', 'jp.mode.shadow', 'jp.mode.off', 'jp.switches', 'jp.thresholds',
    'jp.thresholdNote', 'jp.minConfidence', 'jp.ticketFilingMinConfidence', 'jp.confExplain', 'jp.applyLive', 'jp.applyLocal',
    'jp.tune', 'jp.summaryTitle', 'jp.confBadge', 'jp.ticketConfBadge', 'jp.dirty', 'jp.revert',
    ...['match', 'waiting', 'noFeed', 'local'].map(k => `jp.sync.${k}`),
    ...['ticketFiling', 'devPromotion', 'stgPromotion', 'lowRiskChoices'].flatMap(k => [`jp.${k}`, `jp.${k}.short`, `jp.${k}.desc`]),
    'toast.judgePolicySent', 'toast.judgePolicySendFail', 'toast.judgePolicySaved',
  ];
  for (const key of keys) {
    assert.ok(en.has(key) && ko.has(key), key);
    assert.notEqual(wsT('ko', key), wsT('en', key), `${key} is translated`);
  }
  assert.equal(wsT('ko', 'jp.title'), '판정 에이전트 자동화 · 확신도 설정');
  assert.equal(wsT('en', 'jp.title'), 'Judge automation & confidence');
  assert.equal(wsT('ko', 'jp.confExplain', { pct: 80 }), '80% 이상 자동 처리 · 80% 미만 사람에게 넘김');
  assert.equal(wsT('en', 'jp.confExplain', { pct: 80 }), 'Auto-decide ≥ 80% · Escalate < 80%');
  assert.equal(wsT('ko', 'jp.thresholdNote'), '이 기준 이상이면 자동 처리, 미만이면 사람에게 넘겨요.');
});

test('workspace markup stays CSP-clean and the new copy has English/Korean parity', () => {
  const app = readFileSync(new URL('../todo/workspace/app.js', import.meta.url), 'utf8');
  assert.doesNotMatch(app, /\sstyle=/, 'no inline style attributes');
  assert.doesNotMatch(app, /\son[a-z]+=["'`$]/i, 'no inline event handlers');
  assert.doesNotMatch(app, /phase-step/, 'status cards no longer repeat the n/5 step');
  assert.doesNotMatch(app, /<span>·<\/span>/, 'separators are hidden from screen readers');

  const en = new Set(DICT_KEYS.en);
  const ko = new Set(DICT_KEYS.ko);
  assert.deepEqual([...en].filter(k => !ko.has(k)), [], 'Korean covers every English key');
  assert.deepEqual([...ko].filter(k => !en.has(k)), [], 'English covers every Korean key');
  const required = [
    'board.empty.doneFiltered', 'board.originDiscovered', 'auto.tab.judge', 'auto.tab.discoveries',
    'judge.howTitle', 'judge.rule1', 'judge.rule2', 'judge.rule3', 'judge.rule4',
    'judge.mode.on', 'judge.mode.shadow', 'judge.mode.off', 'judge.accuracyCollecting', 'judge.accuracyNone',
    ...['all', 'decided', 'escalated', 'promotion'].map(f => `judge.filter.${f}`),
    ...['decide', 'escalate', 'advice', 'waiting', 'skipped', 'error'].map(d => `judge.verdict.${d}`),
    ...['choice', 'human-risk', 'stg', 'promotion', 'sql-dev'].map(k => `judge.kind.${k}`),
    'judge.against', 'judge.why', 'judge.humanNeeded', 'judge.foldSummary',
    ...['pending-approval', 'filed', 'dismissed', 'duplicate', 'blocked'].map(s => `disc.status.${s}`),
    'disc.mode.shadow', 'disc.mode.on', 'disc.mode.off', 'disc.capValue', 'disc.approve', 'disc.empty',
  ];
  for (const key of required) {
    assert.ok(en.has(key) && ko.has(key), key);
    assert.notEqual(wsT('ko', key), wsT('en', key), `${key} is translated`);
  }
  const names = (lang, key) => [...wsT(lang, key).matchAll(/\{(\w+)\}/g)].map(m => m[1]).sort().join();
  for (const key of en) assert.equal(names('ko', key), names('en', key), `${key} placeholders`);
  assert.equal(wsT('ko', 'judge.accuracyCollecting', { n: 3, min: 10 }), '표본 수집 중 (3/10)');
  assert.equal(wsT('en', 'board.empty.doneFiltered'), 'Done items are hidden while a filter is on.');
});

test('board priority: live > blocked > pinned > urgent > prod/decision > late stage > newest activity', () => {
  const ctx = new Map();
  const mk = (id, title, extra = {}, c = {}) => { const it = { id, title, events: [], ...extra }; ctx.set(it, c); return it; };
  const old = mk('old', 'quiet intent', { events: [{ at: '2026-09-01 09:00' }] }, { phase: 'intent' });
  const fresh = mk('fresh', 'fresh intent', { events: [{ at: '2026-12-07 09:00' }] }, { phase: 'intent' });
  const build = mk('build', 'build work', {}, { phase: 'build' });
  const deliver = mk('deliver', 'ship it', {}, { phase: 'deliver' });
  const evidence = mk('evidence', 'verify it', {}, { phase: 'evidence' });
  const factoryFix = mk('ffix', '[공장 수정] retry loop', {}, { phase: 'intent' });
  const prod = mk('prod', '[운영] login error', {}, { phase: 'intent' });
  const decision = mk('dec', '[decision D3] pick a vendor', {}, { phase: 'general' });
  const unread = mk('unread', 'has reply', { unread: 2 }, { phase: 'general' });
  const urgent = mk('urgent', '[긴급] payment down', {}, { phase: 'intent' });
  const security = mk('sec', '[security] token leak', {}, { phase: 'plan' });
  const self = mk('self', 'scout found', {}, { phase: 'general', feedEntry: { origin: 'self-discovered' } });
  const gate = mk('gate', 'approve deploy', {}, { phase: 'evidence', hasGate: true });
  const pinned = mk('pin', 'setting card', { pin: true }, { phase: 'general' });
  const blocked = mk('blocked', 'stuck', { status: 'blocked' }, { phase: 'general' });
  const feedBlocked = mk('fblocked', 'stuck in feed', {}, { phase: 'general', feedEntry: { turn: 'blocked' } });
  const live = mk('live', 'running now', {}, { phase: 'intent', live: true });

  const input = [old, fresh, build, deliver, evidence, factoryFix, prod, decision, unread, urgent, security, self, gate, pinned, blocked, feedBlocked, live];
  const ids = sortTasksByPriority(input, it => ctx.get(it)).map(it => it.id);
  assert.equal(ids[0], 'live');
  assert.deepEqual(ids.slice(1, 3), ['blocked', 'fblocked'], 'blocked next, stable between equals');
  assert.equal(ids[3], 'pin');
  assert.deepEqual(ids.slice(4, 8), ['gate', 'sec', 'urgent', 'self'], 'tier 4 ordered by stage proximity, then input order');
  assert.deepEqual(ids.slice(8, 11), ['prod', 'dec', 'unread'], 'tier 3 next');
  assert.deepEqual(ids.slice(11, 14), ['deliver', 'evidence', 'ffix'], 'tier 2 by stage proximity');
  assert.equal(ids[14], 'build');
  assert.deepEqual(ids.slice(15), ['fresh', 'old'], 'fresh activity sits above a quiet months-old item');

  assert.equal(taskPriorityInfo({ title: '[P0] outage' }).tier, 4);
  assert.equal(taskPriorityInfo({ title: '[운영 자가탐지] 오류' }).tier, 4);
  assert.equal(taskPriorityInfo({ title: '[심사 승인] 앱' }).tier, 3);
  assert.equal(taskPriorityInfo({ title: '[운영 반영 전 점검] 배치' }).tier, 3);
  assert.equal(taskPriorityInfo({ title: '[factory alert] lane stuck' }).tier, 2);
  assert.equal(taskPriorityInfo({ title: 'plain' }, { phase: 'plan' }).tier, 1);
  assert.equal(taskPriorityInfo({ title: 'plain' }).tier, 0);
  const p = taskPriorityInfo({ title: 'x', events: [{ at: '2026-12-01 10:00' }] }, { feedEntry: { updatedAt: '2026-12-05T10:00:00Z' }, phase: 'deliver' });
  assert.equal(p.activityAt, Date.parse('2026-12-05T10:00:00Z'), 'feed updatedAt newer than the last event wins');
  assert.equal(p.stage, 5);
  assert.deepEqual(sortTasksByPriority(null), []);
  assert.deepEqual(sortTasksByPriority([{ id: 'a' }, { id: 'b' }]).map(x => x.id), ['a', 'b'], 'ties keep input order');
});

test('done column lists the most recently completed first', () => {
  const a = { id: 'a', events: [{ at: '2026-10-01 09:00' }] };
  const b = { id: 'b', events: [{ at: '2026-12-06 18:00' }] };
  const c = { id: 'c', events: [] };
  const d = { id: 'd', events: [{ at: '2026-11-01 09:00' }] };
  const feed = new Map([[d, { updatedAt: '2026-12-07T08:00:00' }]]);
  assert.deepEqual(sortDoneNewestFirst([a, b, c, d], it => feed.get(it)).map(x => x.id), ['d', 'b', 'a', 'c']);
  assert.deepEqual(sortDoneNewestFirst([c, { id: 'e' }]).map(x => x.id), ['c', 'e'], 'undated items keep order');
});

test('feed jobs normalize defensively and the manual run command is one safe line', () => {
  assert.deepEqual(normalizeFeedJobs(null), {});
  assert.deepEqual(normalizeFeedJobs({ jobs: 'x' }), {});
  const jobs = normalizeFeedJobs({ jobs: {
    'prod-scout': { status: 'running', runnable: true, startedAt: '2026-12-07T10:00:00', summary: 'scanning\nsecond line' },
    ratchet: { status: 'success', finishedAt: '2026-12-07T07:41:00' },
    memory: { status: 'error' },
    quota: { status: 'weird', runnable: 'yes' },
    'Bad Id': { status: 'ok' },
    retro: 'nope',
  } });
  assert.deepEqual(Object.keys(jobs).sort(), ['memory', 'prod-scout', 'quota', 'ratchet']);
  assert.equal(jobs['prod-scout'].status, 'running');
  assert.equal(jobs['prod-scout'].runnable, true);
  assert.equal(jobs['prod-scout'].summary, 'scanning');
  assert.equal(jobs.ratchet.status, 'ok');
  assert.equal(jobs.ratchet.finishedAt, '2026-12-07T07:41:00');
  assert.equal(jobs.memory.status, 'fail');
  assert.equal(jobs.quota.status, 'idle');
  assert.equal(jobs.quota.runnable, false);
  assert.deepEqual(Object.keys(normalizeFeedJobs({ jobs: [{ id: 'worker-tick', status: 'queued' }, { status: 'ok' }] })), ['worker-tick']);

  assert.equal(formatRunJobCommand('prod-scout'), 'run-job prod-scout');
  assert.throws(() => formatRunJobCommand('prod-scout; rm -rf'), /invalid job id/);
  assert.throws(() => formatRunJobCommand(''), /invalid job id/);
  for (const id of ['prod-scout', 'worker-tick', 'morning-scan', 'ratchet', 'memory']) assert.ok(isJobRunnable(id), id);
  assert.equal(isJobRunnable('quota'), false);
  assert.equal(isJobRunnable('retro', null), false);
  assert.equal(isJobRunnable('retro', { runnable: true }), true);
});

test('factory schedule defaults use a feed placeholder and preserve job metadata', () => {
  const ids = SCHEDULES.map(j => j.id);
  assert.ok(ids.indexOf('prod-scout') >= 0 && ids.indexOf('prod-scout') <= 1, 'prod-scout is first or right after worker-tick');
  const scout = SCHEDULES.find(j => j.id === 'prod-scout');
  assert.equal(scout.name, '운영 자가 버그 탐지');
  assert.equal(scout.ownerAdvisorId, 'qa');
  assert.equal(scout.enabled, false);
  assert.equal(EN_SCHEDULES['prod-scout'].name, 'Production self-bug scout');
  for (const j of SCHEDULES) {
    assert.equal(j.cadenceSource, 'feed');
    assert.equal(j.cadence, '피드 연동 대기');
    assert.ok(typeof j.desc === 'string' && j.desc.trim().length >= 20, `${j.id} ko desc`);
  }
  for (const [id, translated] of Object.entries(EN_SCHEDULES)) {
    assert.ok(ids.includes(id));
    assert.ok(translated.desc.trim().length >= 20, `${id} en desc`);
  }
  for (const id of ['advisor-brief', 'todo-worker']) assert.ok(ids.includes(id), id);
  for (const id of MANUAL_RUNNABLE_JOBS) assert.ok(ids.includes(id), id);
  assert.ok(defaultState().schedules.some(j => j.id === 'prod-scout'));
});

test('the default workspace has three primary destinations and no board-writing simulation', () => {
  assert.deepEqual(DEFAULT_PREFS.menuOrder.filter(id => !DEFAULT_PREFS.menuHidden.includes(id)), ['inbox','board','automation']);
  const app = readFileSync(new URL('../todo/workspace/app.js', import.meta.url), 'utf8');
  assert.doesNotMatch(app, /advanceGoalStep|stepAutoGoal|createAutoGoalRecord/);
  assert.match(readFileSync(new URL('../todo/workspace/factory-view.mjs', import.meta.url), 'utf8'), /res\.createdId/);
});

test('kanban groups by status by default, the switch leads the bar, and the new copy is translated', () => {
  assert.equal(DEFAULT_PREFS.kanbanGroup, 'status');
  assert.deepEqual(PREF_CHOICES.kanbanGroup, ['status', 'stage']);
  assert.equal(defaultState().prefs.kanbanGroup, 'status');
  const en = new Set(DICT_KEYS.en);
  const ko = new Set(DICT_KEYS.ko);
  assert.deepEqual([...en].filter(k => !ko.has(k)), []);
  assert.deepEqual([...ko].filter(k => !en.has(k)), []);
  for (const key of ['board.priorityOrder', 'board.priorityOrderTitle', 'auto.noteRun', 'auto.running', 'auto.modeScheduled', 'auto.modeManual',
    'auto.jobRunning', 'auto.jobDone', 'auto.jobFailed', 'disc.scanNow', 'toast.jobSent', 'toast.jobSentUnconfirmed', 'toast.jobSendFail', 'toast.jobRequested']) {
    assert.ok(en.has(key) && ko.has(key), key);
    assert.notEqual(wsT('ko', key), wsT('en', key), `${key} is translated`);
  }
  assert.equal(wsT('ko', 'board.priorityOrder'), '우선순위순');
  assert.equal(wsT('en', 'auto.noteRun'), 'Run now');
  assert.equal(wsT('ko', 'auto.noteRun'), '지금 실행');
  assert.equal(wsT('ko', 'auto.modeManual'), '수동 실행만');
  assert.equal(wsT('ko', 'disc.scanNow'), '지금 운영 버그 찾기');
  assert.equal(wsT('ko', 'toast.jobSent', { name: '운영 자가 버그 탐지' }), '운영 자가 버그 탐지 수동 실행을 공장에 요청했어요 (1분 내 시작).');

  const app = readFileSync(new URL('../todo/workspace/app.js', import.meta.url), 'utf8');
  const bar = app.slice(app.indexOf('function renderBoardBar'), app.indexOf('function renderBoard()'));
  assert.ok(bar.indexOf('board-group-switch') < bar.indexOf('class="phase-filter"'), 'status/stage switch comes first');
  assert.match(app, /class="list jobs-list"/);
  assert.match(app, /role="tooltip"/);
  const css = readFileSync(new URL('../todo/workspace/styles.css', import.meta.url), 'utf8');
  assert.match(css, /\.list\.jobs-list\s*\{\s*overflow:\s*visible;/);
});

test('factory-fix humanization: cryptic legacy cards read as plain sentences, originals preserved', () => {
  const JARGON = /\.py\b|OUTPUT_SCHEMA_FAILED|model_refused|[a-z]+_[a-z]+|\b[0-9a-f]{16,}\b|"This content/;
  const cases = [
    ['[공장 수정] sol 작업자가 factory-agent 단독 줄 "This content was flagged for possible cybersecurity risk"로 끝났는데 OUTPUT_SCHEMA_FAILED가 없어 drain.py model_refused가 놓쳐 check',
      'AI 모델이 보안 정책으로 작업을 거절했지만 자동 재시도로 이어지지 않았어요'],
    ['[공장 수정] build brief가 서비스 저장소 pre-commit-gate 훅(검증 영수증 필요)을 안내하지 않아 작업자 커밋이 거부되고 check_base·리뷰가 SKIP됐다',
      '작업 안내에 커밋 사전 검증 조건이 빠져 작업자 커밋이 거부됐어요'],
    ['[공장 수정] preflight_env.py next_step_item이 nextStep=audit-e2e에 audit-kube를 고정으로 붙여, 사용자가 심사계 kube 직접 연결을 금지한 티켓은 env-human이 preflight로 영영 풀리지 않는다',
      '사전 환경 점검이 금지된 직접 연결을 계속 요구해 대기가 풀리지 않았어요'],
    ['[공장 수정] 래칫 unclosed_deliver_slugs: 현재 9, 상한 8', '마무리되지 않은 배포 작업이 상한을 넘었어요 (현재 9건 / 상한 8건)'],
    ['[공장 수정] lost-run: cdd7f7c8f4ba4863975bd2c0a863bfdd', '실행 중이던 작업 연결이 끊겨 복구가 필요해요'],
    ['[공장 수정] lost-lease: PROJ-101 f6eea0c9c9ce4a4f90aa75b3f71c90b2', '작업 잠금(lease)이 만료되어 실행이 중단됐어요'],
  ];
  for (const [title, plain] of cases) {
    const info = cleanDecisionTitle(title, '', 'ko');
    assert.equal(info.text, plain);
    assert.equal(info.originTag, '자동화 오류 수정');
    assert.equal(info.isFactoryFix, true);
    assert.equal(info.wasHumanized, true);
    assert.equal(info.originalText, title, 'exact original kept for tooltips');
    assert.equal(info.rawHeadline, title.replace(/^\[공장 수정\]\s*/, ''));
    assert.doesNotMatch(info.text, JARGON);
    assert.doesNotMatch(info.text, /\bcheck$/, 'no half-cut tail');
    assert.ok(info.text.length <= 75);
  }

  // Already clean titles stay untouched — never mangle a humanized title.
  const clean = '스테이징 클러스터 연결 금지 티켓에서 환경 대기가 안 풀림';
  assert.equal(humanizeFactoryFixText(clean), clean);
  const cleanInfo = cleanDecisionTitle(`[공장 수정] ${clean}`, '', 'ko');
  assert.equal(cleanInfo.text, clean);
  assert.equal(cleanInfo.wasHumanized, false);

  // English portable factory cards share the tag and humanization.
  const enInfo = cleanDecisionTitle('[Factory fix] lost-run: cdd7f7c8f4ba4863975bd2c0a863bfdd', '', 'en');
  assert.equal(enInfo.originTag, 'Automation fix');
  assert.equal(enInfo.text, 'An active worker run lost connection and needs recovery');
  assert.equal(cleanDecisionTitle('[Factory fix] Retry loop keeps stalling', '', 'en').text, 'Retry loop keeps stalling');
  assert.equal(humanizeFactoryFixText('drain.py hit OUTPUT_SCHEMA_FAILED on model_refused', 'en'), 'AI model safety refusal was not routed to automatic retry');

  // Generic fallback strips tokens but keeps the readable Korean; unreadable jargon becomes a clear generic line.
  assert.equal(humanizeFactoryFixText('작업자 세션이 runs/<tt>/PROJ-101.json 결과를 남기지 못하고 factory_drain 단계에서 3번 연속 멈췄다'),
    '작업자 세션이 결과를 남기지 못하고 단계에서 3번 연속 멈췄다');
  assert.equal(humanizeFactoryFixText('SOME_CODE x_y'), '반복되는 자동화 내부 오류를 수정해야 해요');
  assert.equal(humanizeFactoryFixText('SOME_CODE x_y', 'en'), 'Recurring internal automation error needs a fix');

  // Normal (non-factory) titles pass through cleanDecisionTitle unchanged.
  const normal = cleanDecisionTitle('PROJ-101 drain.py 수정', 'PROJ-101', 'ko');
  assert.equal(normal.text, 'drain.py 수정');
  assert.equal(normal.wasHumanized, false);
});

test('factory-fix decision model: plain headline and background, raw text kept in devDetails', () => {
  const rawTitle = '[공장 수정] sol 작업자가 factory-agent 단독 줄 "This content was flagged for possible cybersecurity risk"로 끝났는데 OUTPUT_SCHEMA_FAILED가 없어 drain.py model_refused가 놓쳐 check';
  const rawBackground = '작업자 세션이 runs/<tt>/PROJ-101.json 결과를 남기지 못하고 factory_drain 단계에서 3번 연속 멈췄다';
  const dm = buildDecisionModel({
    item: {
      id: 'ff1',
      title: rawTitle,
      brief: 'factory-fix.md',
      waiting: '공장 수정 필요 — 수정 에이전트에게 맡기거나 보류해 주세요.',
      choices: ['에이전트에게 맡기기', '보류'],
      pick: 1,
    },
    art: { markdown: `# Factory fix\n\n## At a glance\n- **Background:** ${rawBackground}\n` },
    lang: 'ko',
  });
  assert.equal(dm.kind, 'delegate');
  assert.equal(dm.modeTag, '자동화 오류 수정');
  assert.equal(dm.headline, 'AI 모델이 보안 정책으로 작업을 거절했지만 자동 재시도로 이어지지 않았어요');
  assert.equal(dm.listTitle, dm.headline);
  assert.equal(dm.rawTitle, rawTitle);
  assert.equal(dm.contextFacts[0].text, '작업자 세션이 결과를 남기지 못하고 단계에서 3번 연속 멈췄다');
  assert.doesNotMatch(dm.contextFacts.map(f => f.text).join(' '), /factory_drain|\.json/);
  const devTexts = dm.devDetails.map(d => d.text);
  assert.ok(devTexts.includes(rawTitle.replace(/^\[공장 수정\]\s*/, '')), 'raw title kept for engineers');
  assert.ok(devTexts.includes(rawBackground), 'raw background kept for engineers');

  // Legacy brief with only a `## 어떤 문제가 반복됐나요` section is humanized too.
  const legacy = buildDecisionModel({
    item: { id: 'ff2', title: '[공장 수정] 래칫 unclosed_deliver_slugs: 현재 9, 상한 8', brief: 'b.md' },
    art: { markdown: '# Fix\n\n## 어떤 문제가 반복됐나요\nlost-run: cdd7f7c8f4ba4863975bd2c0a863bfdd\n' },
    lang: 'ko',
  });
  assert.equal(legacy.headline, '마무리되지 않은 배포 작업이 상한을 넘었어요 (현재 9건 / 상한 8건)');
  assert.equal(legacy.contextFacts[0].text, '실행 중이던 작업 연결이 끊겨 복구가 필요해요');
  assert.ok(legacy.devDetails.some(d => d.text === 'lost-run: cdd7f7c8f4ba4863975bd2c0a863bfdd'));

  // Clean factory cards add no dev noise.
  const tidy = buildDecisionModel({ item: { id: 'ff3', title: '[공장 수정] 환경 대기가 안 풀림' }, lang: 'ko' });
  assert.equal(tidy.headline, '환경 대기가 안 풀림');
  assert.deepEqual(tidy.devDetails, []);
  assert.equal(tidy.rawTitle, '');
});

test('host telemetry: clamps readings and recommends lanes from cores and memory', () => {
  assert.deepEqual(LANES_RANGE, { min: 1, max: 8, defaultTotal: 3 });
  const m4 = normalizeHostTelemetry({
    cpuModel: 'Apple M4', cpuCores: 10, perfCores: 4, effCores: 6, load1: 6.71, load5: 7.849,
    cpuBusyPct: 53.4, memTotalGb: 32, memAvailableGb: 9.34, memUsedPct: 71,
  });
  assert.deepEqual(m4, {
    cpuModel: 'Apple M4', cpuCores: 10, perfCores: 4, effCores: 6, load1: 6.7, load5: 7.8, cpuBusyPct: 53,
    memTotalGb: 32, memAvailableGb: 9.3, memUsedPct: 71, recommendedLanes: 3, comfortableLanes: 2, maxSafeLanes: 4,
  });
  // 8 cores without a P/E split and 16 GB: cpu floor(8/3)=2, memory floor((16-12)/6)→1, so one lane.
  const small = normalizeHostTelemetry({ cpuCores: 8, memTotalGb: 16 });
  assert.equal(small.recommendedLanes, 1);
  assert.equal(small.comfortableLanes, 1);
  assert.equal(small.maxSafeLanes, 2);
  assert.equal(small.cpuModel, '');
  assert.equal(small.cpuBusyPct, null);
  // Clamping: percentages stay in 0..100, server lane counts stay in 1..8, free memory never exceeds total.
  const wild = normalizeHostTelemetry({ cpuCores: 64, cpuBusyPct: 180, memUsedPct: -5, memTotalGb: 512, memAvailableGb: 900, recommendedLanes: 40 });
  assert.equal(wild.cpuBusyPct, 100);
  assert.equal(wild.memUsedPct, 0);
  assert.equal(wild.memAvailableGb, 512);
  assert.equal(wild.recommendedLanes, 8);
  assert.equal(wild.maxSafeLanes, 8);
  for (const bad of [null, undefined, 'host', [], {}, { cpuCores: 0 }, { cpuCores: 'ten' }, { cpuCores: true }, { cpuCores: NaN }]) {
    assert.equal(normalizeHostTelemetry(bad), null, JSON.stringify(bad));
  }
});

test('parallel lanes come from the feed, or fall back to live board items over the local maximum', () => {
  const feed = { status: { lanes: { busy: 1, total: 5, configured: 5, activeKeys: ['PROJ-101', 'PROJ-101', ''], min: 1, max: 8 } } };
  assert.deepEqual(normalizeParallelLanes(feed, [], 2), {
    busy: 1, total: 5, configured: 5, activeKeys: ['PROJ-101'], min: 1, max: 8, source: 'feed',
  });
  const items = [
    { id: 'a', key: 'PROJ-101', working: { since: '2026-12-07T00:00:00Z' } },
    { id: 'b', title: 'PROJ-102 follow-up', link: { label: 'PROJ-102' }, working: {} },
    { id: 'c', key: 'PROJ-103' },
    { id: 'd', key: 'PROJ-104', done: true, working: {} },
  ];
  assert.deepEqual(normalizeParallelLanes(null, items, 4), {
    busy: 2, total: 4, configured: 4, activeKeys: ['PROJ-101', 'PROJ-102'], min: 1, max: 8, source: 'local',
  });
  assert.equal(normalizeParallelLanes({ status: {} }, items).total, 3, 'default total without a local setting');
  assert.equal(normalizeParallelLanes({ status: { lanes: { busy: 2 } } }, [], 6).source, 'local', 'feed lanes need a total');
  assert.equal(normalizeParallelLanes({ status: { lanes: { busy: -3, total: 40 } } }, []).busy, 0);
  assert.equal(normalizeParallelLanes({ status: { lanes: { busy: 1, total: 40 } } }, []).total, 8);
  assert.equal(normalizeParallelLanes(null, items, null, it => it.id === 'c').busy, 1, 'custom live predicate');
});

test('lanes command is one safe line and the load check flags limits above this machine', () => {
  for (let n = 1; n <= 8; n++) assert.equal(formatLanesCommand(n), `lanes ${n}`);
  assert.equal(formatLanesCommand(' 4 '), 'lanes 4');
  for (const bad of [0, 9, -1, 2.5, NaN, Infinity, '', '3; rm -rf /', '3\npolicy x', 'lanes 3', null, undefined, true, [3]]) {
    assert.throws(() => formatLanesCommand(bad), /invalid lanes count/, String(bad));
  }
  const m4 = normalizeHostTelemetry({ cpuCores: 10, perfCores: 4, effCores: 6, memTotalGb: 32, cpuBusyPct: 40, load1: 3 });
  assert.deepEqual(evaluateLanesLoad({ total: 5 }, m4), { level: 'over', cpuHigh: false, overRecommended: true, overSafe: true });
  assert.deepEqual(evaluateLanesLoad({ total: 4 }, m4), { level: 'high', cpuHigh: false, overRecommended: true, overSafe: false });
  assert.deepEqual(evaluateLanesLoad({ total: 3 }, m4), { level: 'ok', cpuHigh: false, overRecommended: false, overSafe: false });
  assert.equal(evaluateLanesLoad({ total: 3 }, { ...m4, cpuBusyPct: 85 }).cpuHigh, true);
  assert.equal(evaluateLanesLoad({ total: 3 }, { ...m4, load1: 9 }).level, 'high', 'load ≥ 85% of cores is high');
  assert.deepEqual(evaluateLanesLoad({ total: 8 }, null), { level: 'ok', cpuHigh: false, overRecommended: false, overSafe: false });
});

test('settings render the parallel agents section, CSP-clean, with en/ko copy and no colored glow', () => {
  const app = readFileSync(new URL('../todo/workspace/app.js', import.meta.url), 'utf8');
  const css = readFileSync(new URL('../todo/workspace/styles.css', import.meta.url), 'utf8');
  const settings = app.slice(app.indexOf('function renderSettingsContent('), app.indexOf('function switchRow('));
  assert.match(settings, /\$\{parallelSettingsHtml\(\)\}\n\s*\$\{judgePolicySettingsHtml\(\)\}/, 'parallel section sits right above the judge policy');
  const section = app.slice(app.indexOf('/* ───────────── Parallel agent lanes'), app.indexOf('const judgeConfExplain'));
  assert.match(section, /id="set-parallel" data-testid="settings-parallel"/);
  assert.match(section, /data-action="lanes-set" data-id="\$\{n\}" data-testid="lanes-opt-\$\{n\}" aria-pressed=/);
  assert.match(section, /data-action="lanes-apply-recommended"/);
  assert.match(section, /data-action="host-refresh" aria-label="\$\{h\(tr\('host\.refresh'\)\)\}"/);
  assert.match(section, /<progress class="meter metric-bar/);
  assert.doesNotMatch(section, /\sstyle=|\son[a-z]+=/i);
  // Exactly one reply, built by formatLanesCommand, and only from setMaxLanes after a real change.
  const set = section.slice(section.indexOf('async function setMaxLanes('));
  assert.equal((set.match(/sendItemOp\(/g) || []).length, 1);
  assert.match(set, /formatLanesCommand\(value\)/);
  assert.match(set, /n === selectedLanes\(currentLanes\(\)\)\) return;/);
  const render = section.slice(0, section.indexOf('async function setMaxLanes('));
  assert.doesNotMatch(render, /sendItemOp|persistWorkspace/, 'rendering and host refresh never send or save');
  assert.match(app, /'lanes-set': el => setMaxLanes\(Number\(el\.dataset\.id\)\)/);
  assert.match(app, /data-action="open-settings-parallel"/);
  assert.match(app, /'open-settings-parallel': \(\) => \{/);
  assert.match(app, /S\.host = normalizeHostTelemetry\(data\.host\)/);
  assert.match(app, /maxLanes: Number\.isInteger\(saved\.maxLanes\)/);
  assert.equal(defaultState().maxLanes, null);

  const noComments = css.replace(/\/\*[\s\S]*?\*\//g, '');
  const shadows = [...noComments.matchAll(/box-shadow:\s*([^;}]+)/g)].map(m => m[1]);
  // A glow is a blurred shadow in a hue color; 1px inset rings and neutral elevation shadows are fine.
  const glow = /(?:^|,\s*)(?:inset\s+)?-?\d+(?:px)?\s+-?\d+(?:px)?\s+[1-9]\d*px[^;]*?(?:var\(--(?:live|risk|accent-dot|accent-fill|ph-[a-z]+)\)|#F0B429|#34D399|#F87171)/i;
  assert.ok(shadows.length > 0);
  for (const s of shadows) assert.doesNotMatch(s, glow, `no colored glow: ${s}`);
  const laneRules = [...noComments.matchAll(/([^{}]*(?:lane|host-|metric-bar|rec-dot)[^{}]*)\{([^{}]*)\}/g)].map(m => m[2]);
  assert.ok(laneRules.length > 5);
  for (const body of laneRules) assert.doesNotMatch(body, /box-shadow|filter:|text-shadow/);

  const keys = [
    'lanes.title', 'lanes.intro', 'lanes.busy', 'lanes.idle', 'lanes.slotsAria', 'lanes.active', 'lanes.activeChip', 'lanes.more',
    'lanes.sourceFeed', 'lanes.sourceLocal', 'lanes.max', 'lanes.opt', 'lanes.optRec', 'lanes.recMark', 'lanes.noteLive',
    'lanes.noteLocal', 'lanes.pending', 'auto.lanesOpen', 'host.title', 'host.refresh', 'host.cores', 'host.split', 'host.mem',
    'host.cpu', 'host.memUse', 'host.memValue', 'host.na', 'host.rec', 'host.recDetail', 'host.overSafe', 'host.overRec',
    'host.cpuHigh', 'host.apply', 'host.applied', 'host.fallback', 'toast.lanesSent', 'toast.lanesLocal', 'toast.lanesSendFail', 'toast.hostFail',
  ];
  const en = new Set(DICT_KEYS.en);
  const ko = new Set(DICT_KEYS.ko);
  for (const key of keys) {
    assert.ok(en.has(key) && ko.has(key), key);
    assert.notEqual(wsT('ko', key), wsT('en', key), `${key} is translated`);
  }
  assert.equal(wsT('ko', 'lanes.title'), '에이전트 병렬 작업');
  assert.equal(wsT('ko', 'lanes.max'), '최대 동시 작업 수');
  assert.equal(wsT('ko', 'lanes.busy', { busy: 1, total: 5 }), '현재 1 / 5개 작업 중');
  assert.equal(wsT('ko', 'lanes.idle', { total: 5 }), '대기 중 (0 / 5)');
  assert.equal(wsT('ko', 'host.refresh'), '리소스 새로고침');
  assert.equal(wsT('ko', 'host.apply', { n: 3 }), '권장값(3개) 적용');
  assert.equal(wsT('ko', 'host.overSafe', { total: 5, safe: 4 }), '현재 상한(5개)이 이 장비의 안전 상한(4개)보다 높아 빌드 지연·메모리 압박이 생길 수 있어요.');
  assert.equal(wsT('ko', 'toast.lanesSent', { n: 3 }), '최대 동시 작업을 3개로 바꿨어요 · 진행 중인 작업은 유지되고 다음 배정부터 적용돼요.');
  assert.equal(wsT('en', 'lanes.title'), 'Parallel agents');
});

test('evidence helpers badge AS-IS/TO-BE captures, merge sibling briefs without repeats, and drop the dead-text line', () => {
  assert.deepEqual(classifyEvidenceImage('asis-04-question_1_after_click'),
    { kind: 'asis', badge: 'AS-IS', caption: 'asis-04-question_1_after_click', label: 'asis-04-question_1_after_click' });
  assert.deepEqual(classifyEvidenceImage('tobe-02-after_fix.png'),
    { kind: 'tobe', badge: 'TO-BE', caption: 'tobe-02-after_fix', label: 'tobe-02-after_fix.png' });
  assert.equal(classifyEvidenceImage('dev-smoke').badge, 'DEV');
  assert.equal(classifyEvidenceImage('dev-smoke').kind, 'env');
  assert.equal(classifyEvidenceImage('STG_login').badge, 'STG');
  assert.equal(classifyEvidenceImage('asis2_menu').badge, 'AS-IS');
  assert.equal(classifyEvidenceImage('login_tobe').badge, 'TO-BE');
  assert.equal(classifyEvidenceImage('screen', 'shots/page-tobe.png').badge, 'TO-BE', 'falls back to the file name');
  assert.deepEqual(classifyEvidenceImage('plain capture'), { kind: 'capture', badge: '', caption: 'plain capture', label: 'plain capture' });
  assert.equal(classifyEvidenceImage('', 'shots/x/home.jpeg').caption, 'home');
  assert.equal(classifyEvidenceImage('development-notes').badge, '', 'a dev word is not an env prefix');

  const brief = (...links) => `# PROJ-101 brief\n\n## At a glance\n- **Status:** waiting\n- **Evidence:** ${links.map(n => `[${n}](shots/${n}.png)`).join(' ')}\n\n## Background\nText.\n`;
  const decision = { id: 'd1' }, task = { id: 't1' };
  const items = collectEvidenceItems(decision, { markdown: brief('asis-04-question_1_after_click', 'asis-direct-alternate') },
    [{ item: task, art: { markdown: brief('asis-direct-alternate', 'tobe-01-fixed') } }, { item: { id: 'x' }, art: null }]);
  assert.deepEqual(items.map(i => [i.itemId, i.label, i.badge]), [
    ['d1', 'asis-04-question_1_after_click', 'AS-IS'],
    ['d1', 'asis-direct-alternate', 'AS-IS'],
    ['t1', 'tobe-01-fixed', 'TO-BE'],
  ], 'repeated targets keep their first occurrence, order is preserved');
  assert.equal(items[0].target, 'shots/asis-04-question_1_after_click.png');
  assert.deepEqual(collectEvidenceItems(null, null), []);
  assert.deepEqual(collectEvidenceItems({ id: 'a' }, { markdown: '# no glance' }), []);
  const many = Array.from({ length: 3 }, (_, k) => ({ item: { id: `s${k}` }, art: { markdown: brief(...Array.from({ length: 6 }, (_, j) => `cap-${k}-${j}`)) } }));
  assert.equal(EVIDENCE_MAX, 12);
  assert.equal(collectEvidenceItems({ id: 'a' }, null, many).length, 12, 'capped');

  const md = [
    '# PROJ-101', '', '## At a glance', '- **Status:** waiting',
    '- **Evidence:** [asis-04-question_1_after_click](shots/a.png) [asis-direct-alternate](shots/b.png)',
    '- **Next:** reply', '', '## Notes', '- **Evidence:** keep me outside the glance', '```', '## At a glance', '- **Evidence:** fenced', '```',
  ].join('\n');
  const out = stripAtAGlanceEvidenceLine(md);
  assert.doesNotMatch(out.split('## Notes')[0], /Evidence/);
  assert.match(out, /- \*\*Status:\*\* waiting\n- \*\*Next:\*\* reply/);
  assert.match(out, /keep me outside the glance/);
  assert.match(out, /- \*\*Evidence:\*\* fenced/, 'fenced code is untouched');
  assert.equal(out.split('\n').length, md.split('\n').length - 1, 'only one line removed');
  assert.equal(stripAtAGlanceEvidenceLine('plain'), 'plain');
});

test('evidence gallery opens a CSP-clean lightbox; scroll stays put across tabs and re-renders', () => {
  const app = readFileSync(new URL('../todo/workspace/app.js', import.meta.url), 'utf8');
  const html = readFileSync(new URL('../todo/workspace/index.html', import.meta.url), 'utf8');
  const css = readFileSync(new URL('../todo/workspace/styles.css', import.meta.url), 'utf8');
  const flat = css.replace(/\/\*[\s\S]*?\*\//g, '');

  assert.match(html, /<dialog class="lightbox" id="lightbox-dialog" data-testid="evidence-lightbox" aria-labelledby="lightbox-title"><\/dialog>/);
  assert.doesNotMatch(html, /\sstyle=|\son[a-z]+=/i);
  const gallery = app.slice(app.indexOf('function evidenceGalleryHtml('), app.indexOf('function openEvidenceLightbox('));
  assert.match(gallery, /<button type="button" class="ev-card" data-action="open-lightbox" data-ev-idx="\$\{i\}"/);
  assert.match(gallery, /aria-label="\$\{h\(tr\('ev\.openAria', \{ label: img\.caption \}\)\)\}"/);
  const box = app.slice(app.indexOf('function renderLightbox('), app.indexOf('function lightboxItemsFrom('));
  for (const action of ['lightbox-zoom', 'lightbox-prev', 'lightbox-next', 'lightbox-jump', 'close-layer']) assert.match(box, new RegExp(`data-action="${action}"`));
  assert.match(box, /id="lightbox-title"/);
  assert.match(app, /stage\.classList\.toggle\('is-zoomed', S\.lightbox\.zoom\)/, 'zoom is a class, never an inline style');
  assert.match(app, /'open-lightbox': el => openEvidenceLightbox\(/);
  assert.match(app, /lb\?\.open[\s\S]{0,200}ArrowLeft[\s\S]{0,200}lightboxStep/, 'arrow keys page the open lightbox');
  // Decision detail shows the gallery beside the facts and the overview drops the dead-text Evidence line.
  const detail = app.slice(app.indexOf('function renderDecisionDetail('), app.indexOf('function hydrateEvidenceImages('));
  assert.match(detail, /\$\{!dm\.compactContext \? factsHtml : ''\}\n\n\s*\$\{evidenceGalleryHtml\(evImgs/);
  const panel = app.slice(app.indexOf('function renderEvidencePanel('), app.indexOf('const SDLC_PHASES'));
  assert.match(panel, /stripAtAGlanceEvidenceLine\(plain\)/);
  assert.doesNotMatch(panel, /evidence-grid|evidenceGalleryHtml/, 'one gallery per view');
  const task = app.slice(app.indexOf('function renderTaskDetail('), app.indexOf('function renderBotDetail('));
  assert.match(task, /evidenceGalleryHtml\(evImgs, \{ compact: true, heading: tr\('ev\.taskTitle'\) \}\)/);
  assert.match(task, /hydrateEvidenceImages\(host\)/);
  assert.match(app, /if \(sib\.brief\) ensureArtifact\(sib\.id\)/, 'sibling briefs load so their screenshots show');

  // Scroll: preserve() restores the owning scroller, setTab remembers each tab, ev-tab no longer scrolls into view.
  const keep = app.slice(app.indexOf('function preserve('), app.indexOf('function toast('));
  assert.match(keep, /container\.closest\('\.main, dialog'\)/);
  assert.match(keep, /scroller\.scrollTop = outer\.top/);
  assert.match(keep, /getBoundingClientRect\(\)\.top - anchorTop/);
  const setTab = app.slice(app.indexOf('function setTab('), app.indexOf('function viewHead('));
  assert.match(setTab, /S\.tabScroll\[prev\] = main\.scrollTop/);
  assert.match(setTab, /main\.scrollTop = S\.tabScroll\[id\] \?\? 0/);
  assert.doesNotMatch(setTab, /scrollTop = 0;/);
  const evTab = app.slice(app.indexOf("'ev-tab': el =>"), app.indexOf("'open-lightbox':"));
  assert.doesNotMatch(evTab, /scrollIntoView/);
  assert.match(app, /if \(switched\) \$\('#decision-q'\)\?\.scrollIntoView/);

  // One scroller: the document is locked in app-shell mode, #main scrolls on one axis, dialogs never scroll sideways.
  assert.match(flat, /:root:not\(\[data-window\]\), :root:not\(\[data-window\]\) body \{ overflow: hidden; \}/);
  assert.match(flat, /\.main \{[^}]*overflow-y: auto; overflow-x: clip; overscroll-behavior: contain;/);
  assert.doesNotMatch(flat, /\.main \{[^}]*overflow: auto/);
  for (const sel of ['.drawer', '.sheet']) assert.match(flat, new RegExp(`\\${sel} \\{[^}]*overflow-y: auto; overflow-x: clip;`));
  // The advisors panel flows inside #main (no fixed-height clipped grid); only the advice desk sticks beside the reader.
  assert.doesNotMatch(flat, /#panel-advisors[^{,]*\{[^}]*(?:block-size: 100%|overflow: hidden|grid-template-rows)/);
  assert.match(flat, /#panel-advisors \{ container-type: inline-size; \}/);
  // Calm surfaces: no colored glow on the gallery or lightbox.
  for (const m of flat.matchAll(/([^{}]*(?:\.ev-|\.lightbox)[^{}]*)\{([^{}]*)\}/g)) {
    assert.doesNotMatch(m[2], /box-shadow|text-shadow|filter:\s*drop-shadow/, `${m[1].trim()} has no glow`);
    assert.doesNotMatch(m[2], /style=/);
  }

  const keys = ['ev.title', 'ev.taskTitle', 'ev.openAria', 'ev.hint', 'lightbox.fit', 'lightbox.actual', 'lightbox.close', 'lightbox.prev',
    'lightbox.next', 'lightbox.countAria', 'lightbox.stripAria', 'lightbox.loading', 'lightbox.error', 'lightbox.errorDetail', 'lightbox.keys', 'lightbox.keysOne'];
  for (const key of keys) {
    assert.ok(DICT_KEYS.en.includes(key) && DICT_KEYS.ko.includes(key), key);
    assert.notEqual(wsT('ko', key), wsT('en', key), `${key} is translated`);
  }
  assert.equal(wsT('ko', 'ev.taskTitle'), '증빙 캡처');
  assert.equal(wsT('ko', 'lightbox.fit'), '화면 맞춤');
  assert.equal(wsT('ko', 'lightbox.actual'), '원본 크기 (100%)');
});

test('advisors tab is the Variant B split desk reader wired to /api/advisor-briefs, with #goals and direct questions in drawers', () => {
  const app = readFileSync(new URL('../todo/workspace/app.js', import.meta.url), 'utf8');
  const html = readFileSync(new URL('../todo/workspace/index.html', import.meta.url), 'utf8');
  const css = readFileSync(new URL('../todo/workspace/styles.css', import.meta.url), 'utf8');
  const flat = css.replace(/\/\*[\s\S]*?\*\//g, '');
  const between = (from, to) => app.slice(app.indexOf(from), app.indexOf(to));

  // Panel: header band, quiet secondary buttons, sticky desk + raised reader, quiet fold. No chat wall on the tab.
  const panel = between('function renderAdvisors(', 'function paintBriefProgress(');
  assert.match(panel, /<h1 id="h-advisors">\$\{h\(tr\('adv\.title'\)\)\}<\/h1>/);
  assert.doesNotMatch(panel, /id="chat"|chat-layout|renderChat\(/, 'the #goals chat wall is gone from the tab');
  const head = between('function advHeaderButtons(', 'function advNoCliHint(');
  for (const action of ['open-adv-settings', 'open-adv-goals', 'open-adv-ask']) assert.match(head, new RegExp(`data-action="${action}" aria-haspopup="dialog"`));
  const desk = between('function advDesk(', 'function renderAdvisors(');
  assert.match(desk, /<aside class="adv-side"/);
  assert.match(desk, /<article class="adv-reader" id="advb-reader" tabindex="-1"/);
  assert.match(desk, /advQuietFold\(\)/);
  assert.match(between('function adviceGroups(', 'function briefStatusLine('), /\['urgent'[\s\S]*\['suggest'[\s\S]*\['later'/);
  assert.match(between('function advAutoSwitch(', 'function advScanButton('), /role="switch" aria-checked="\$\{on\}" data-action="advb-auto"/);
  const fold = between('function advQuietFold(', 'function advEvidenceCards(');
  assert.match(fold, /<details class="adv-quiet"/);
  assert.match(fold, /data-action="advb-reopen"/);
  assert.match(fold, /scan\.failed\.length/);
  assert.doesNotMatch(between('function advQuietFold(', 'function advEvidenceCards('), /<summary>[^]*?<h\d[^]*?<\/summary>/, 'no heading inside summary');

  // Real APIs: briefs (show/config/update/evidence/scan/follow), /api/items for "Add to to-do", /api/advisor-chat for questions.
  assert.match(app, /api\('\/api\/advisor-briefs'\)/);
  for (const op of ['config', 'update', 'evidence', 'toTodo']) assert.match(app, new RegExp(`'/api/advisor-briefs', \\{ method: 'POST', body: \\{ op: '${op}'`));
  assert.match(app, /JSON\.stringify\(\{ op: 'scan', lang: L\(\), trigger: 'manual' \}\)/);
  assert.match(app, /JSON\.stringify\(\{ op: 'follow', id, text, lang: L\(\)/);
  const todo = between('async function addAdviceToTodo(', 'async function moveAdviceAside(');
  assert.match(todo, /api\('\/api\/advisor-briefs', \{ method: 'POST', body: \{ op: 'toTodo', id, text \} \}\)/);
  assert.doesNotMatch(todo, /\/api\/items', \{ method: 'POST'|updateAdvice\(id, 'markTodo'/, 'one idempotent server call, not add-then-mark');
  assert.match(between('function renderAdvAsk(', 'function renderAdvEvidence('), /renderChat\(\)/);
  assert.match(app, /fetch\('\/api\/advisor-chat'/);

  // Secondary dialogs reuse #layer-drawer / #layer-sheet; no extra dialog chrome or ARIA dialog roles.
  const layer = between('function renderActiveLayer(', 'function renderSettingsHost(');
  for (const kind of ['adv-settings', 'adv-goals', 'adv-ask', 'adv-evidence']) assert.match(layer, new RegExp(`kind === '${kind}'`));
  assert.match(app, /'open-adv-settings': \(\) => \{ openLayerDialog\('drawer', 'adv-settings'\)/);
  assert.match(app, /openLayerDialog\('drawer', 'adv-goals'\)/);
  assert.match(app, /'open-adv-ask': \(\) => \{ openLayerDialog\('sheet', 'adv-ask'\)/);
  assert.match(app, /openLayerDialog\('sheet', 'adv-evidence', id\)/);
  assert.doesNotMatch(app, /role="dialog"|aria-modal/);
  assert.equal((html.match(/<dialog /g) || []).length, 6, 'no new dialog elements');

  // #goals keeps every capability inside its drawer; the Decisions shortcut opens it.
  const goals = between('function renderAdvGoals(', 'function renderAdvAsk(');
  assert.match(goals, /renderGoalsControlPanel\(\)/);
  const control = between('function renderGoalsControlPanel(', 'function renderGoalCard(');
  assert.match(control, /local\.goals\(\)/);
  const factoryUI = readFileSync(new URL('../todo/workspace/factory-view.mjs', import.meta.url), 'utf8');
  for (const hook of ['data-form="auto-goal"', 'data-testid="auto-goal-input"', 'data-testid="auto-goal-submit"', 'data-form="factory-policy"']) assert.ok(factoryUI.includes(hook), hook);
  const card = between('function renderGoalCard(', 'function msgHtml(');
  for (const action of ['goal-pause', 'goal-approve', 'goal-revise', 'open-task']) assert.match(card, new RegExp(`data-action="${action}"`));
  assert.match(app, /data-action="open-adv-goals" aria-haspopup="dialog">\$\{h\(tr\('inbox\.goAdvisors'\)\)\}/);
  // Settings keep the org chart and bot settings one click away; prototypes still list advisor rooms and DMs.
  const settings = between('function renderAdvSettings(', 'function renderAdvGoals(');
  assert.match(settings, /data-action="open-org"/);
  assert.match(settings, /data-action="open-bot"/);
  assert.match(settings, /data-action="advb-schedule"/);
  assert.match(settings, /data-action="advb-project"/);
  assert.match(between('function advisorPrototypeSources(', 'async function revealPrototypeItem('), /room:\$\{room\.id\}[\s\S]*dm:\$\{advisor\.id\}/);
  const ask = between('function renderAdvAsk(', 'function renderAdvEvidence(');
  assert.match(ask, /data-change="adv-ask-target"/);
  assert.match(ask, /value="room:/);
  assert.match(ask, /value="dm:/);

  // Reader: sticky actions, structured sections, evidence viewer, IME-safe follow-up form.
  const reader = between('function advReader(', 'function advFirstRun(');
  for (const key of ['advb.sec.tldr', 'advb.sec.why', 'advb.sec.evidence', 'advb.sec.steps']) assert.ok(reader.includes(key), key);
  const acts = between('function advActions(', 'function advFollowLive(');
  for (const action of ['advb-todo', 'advb-resolve', 'advb-follow', 'advb-snooze', 'advb-unsnooze']) assert.ok(acts.includes(action), action);
  assert.match(between('function advFollow(', 'function advReader('), /data-form="adv-follow"[\s\S]*data-enter="adv-follow"/);
  assert.match(app, /if \(!el \|\| e\.isComposing \|\| e\.keyCode === 229\) return;/, 'Enter waits for the IME');
  assert.match(app, /document\.addEventListener\('compositionend'/);
  assert.match(app, /closest\?\.\('#panel-advisors \.adv-list \.adv-row'\)/, 'arrow keys move only inside the advice list');
  const evidence = between('function renderAdvEvidence(', 'function currentThread(');
  assert.match(evidence, /src\?\.lines\?\.length/);
  assert.match(evidence, /advb\.ev\.fallback\./);

  // Nav badge counts unread advice, falls back to goals; SSE and a due schedule refresh the briefs.
  const nav = between('function renderNav(', 'function setTab(');
  assert.match(nav, /const advisorBadge = unreadAdvice \|\| activeGoals;/);
  assert.match(app, /const briefsMoved = prevBriefsAt !== null && S\.advisorBriefsUpdatedAt !== prevBriefsAt;/);
  assert.match(app, /if \(briefsMoved \|\| \(prevWsAt !== null && S\.workspaceUpdatedAt !== prevWsAt\)\) void loadBriefs\(\);/);
  assert.match(app, /if \(!WINDOW_KIND\) void loadBriefs\(\);/);
  assert.match(between('function isWorkspaceBusy(', 'function tellUnsent('), /S\.briefs\.scanning/);

  // CSS: Quiet Monolith tokens only, rem/clamp type, calm surfaces, CSP-clean markup.
  const section = flat.slice(flat.indexOf('#panel-advisors { container-type'), flat.indexOf('.chat { display: flex;'));
  assert.match(section, /\.adv-desk \{[^}]*grid-template-columns: minmax\(290px, 360px\) minmax\(0, 1fr\)/);
  assert.match(section, /\.adv-side \{[^}]*position: sticky;[^}]*overflow-x: clip;/);
  assert.match(section, /@container \(max-width: 60em\)[\s\S]*\.adv-desk\[data-pane="list"\] \.adv-reader \{ display: none; \}/);
  assert.match(section, /dialog:modal \{ overscroll-behavior: contain; \}/);
  assert.match(section, /dialog::backdrop \{ overscroll-behavior: contain; \}/);
  assert.doesNotMatch(section, /#[0-9a-f]{3,8}\b|rgb\(|hsl\(/i, 'tokens only, no raw colours');
  for (const m of section.matchAll(/font-size:\s*([^;}]+)/g)) {
    assert.match(m[1], /^(?:clamp\(|inherit|[0-9.]+em\b)|^(?:0\.875|0\.9375|1|1\.125)rem$/, `font-size ${m[1]} uses rem/clamp with a 0.875rem floor`);
  }
  for (const m of section.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const shadow = /box-shadow:\s*([^;]+)/.exec(m[2]);
    if (shadow) assert.match(shadow[1].trim(), /^(?:var\(--shadow\)|inset 0 0 0 1px var\(--(?:hair|control)\))$/, `${m[1].trim()} has no glow`);
  }
  assert.match(section, /\.adv-reader \{[^}]*box-shadow: var\(--shadow\)/);
  const markup = between('/* ───────────── Tab 3: Advisors', 'function currentThread(');
  assert.doesNotMatch(markup, /\sstyle=|\son[a-z]+=/i, 'no inline style or handler attributes');
  assert.doesNotMatch(html, /\sstyle=/);

  // i18n: every advisor-brief key exists in both languages and is translated.
  const used = [...new Set([...app.matchAll(/'(advb\.[A-Za-z.]+[A-Za-z])'/g)].map(m => m[1]))];
  const families = { 'advb.sched': ['weekday', 'every4h', 'morning', 'manual'], 'advb.st': ['advice', 'silent', 'pending', 'off', 'failed'],
    'advb.group': ['urgent', 'suggest', 'later'], 'advb.pri': ['urgent', 'suggestion', 'fyi'], 'advb.kind': ['memory', 'ticket', 'code'],
    'advb.ev.fallback': ['outside', 'missing', 'nopath', 'generic'] };
  const keys = [...used, ...Object.entries(families).flatMap(([p, list]) => list.map(k => `${p}.${k}`))];
  assert.ok(keys.length > 100);
  const enKeys = DICT_KEYS.en.filter(k => k.startsWith('advb.'));
  const koKeys = DICT_KEYS.ko.filter(k => k.startsWith('advb.'));
  assert.deepEqual([...enKeys].sort(), [...koKeys].sort(), 'en and ko carry the same advisor-brief keys');
  for (const key of keys) {
    assert.ok(DICT_KEYS.en.includes(key) && DICT_KEYS.ko.includes(key), key);
    assert.notEqual(wsT('ko', key), wsT('en', key), `${key} is translated`);
  }
  assert.equal(wsT('ko', 'advb.statusLine', { at: '09:00', n: 3, s: 4 }), '09:00 점검 · 조언 3건 · 이상 없음 4명');
  assert.equal(wsT('ko', 'advb.paused'), '자동 조언이 멈춰 있어요. 받은 조언은 그대로 읽을 수 있고, 지금 점검으로 한 번씩 실행할 수도 있어요.');
  assert.equal(wsT('ko', 'advb.goalsBtn'), '자동 작업');
});

test('advisor briefs page keeps task links, saved #goals history, carried follow-up drafts, and reports a failed scan', () => {
  const app = readFileSync(new URL('../todo/workspace/app.js', import.meta.url), 'utf8');
  const css = readFileSync(new URL('../todo/workspace/styles.css', import.meta.url), 'utf8');
  const between = (from, to) => app.slice(app.indexOf(from), app.indexOf(to));

  // "Add to to-do" names the item from POST /api/items, and the link survives reopen and unsnooze.
  const todo = between('async function addAdviceToTodo(', 'async function moveAdviceAside(');
  assert.match(todo, /res\?\.itemId/);
  assert.match(todo, /upsertAdvice\(res\.advice\)/);
  // The task link follows the advice:<id> event first, so a renamed or moved task still opens.
  const linked = between('function linkedTodoItem(', 'function advRow(');
  assert.match(linked, /String\(e\?\.what \|\| ''\) === ref/);
  assert.match(linked, /itemById\(a\.todoItemId\)/);
  assert.match(between('function advActions(', 'function advFollowLive('), /const linked = linkedTodoItem\(a\);[\s\S]*data-id="\$\{h\(linked\.id\)\}"/);
  // An update answers with the changed advice only.
  const update = between('async function updateAdvice(', 'function configBriefs(');
  assert.match(update, /if \(out\?\.advice\) upsertAdvice\(out\.advice\);/);
  assert.doesNotMatch(update, /out\.advices/);
  assert.match(todo, /if \(!a \|\| linkedTodoItem\(a\)/);
  assert.match(app, /const adviceInTodo = a => Boolean\(a\?\.todoItemId\) \|\| a\?\.status === 'addedToTodo';/);
  assert.match(between('function advActions(', 'function advFollowLive('), /const todo = linked/);
  assert.match(between('function advRow(', 'function advQuietFold('), /adviceInTodo\(a\) \? tr\('advb\.addedTag'\)/);
  assert.doesNotMatch(between('function advRow(', 'function advFirstRun('), /a\.status === 'addedToTodo'/);

  // #목표 drawer merges the saved /api/advisor-chat thread with the workspace room log.
  const goals = between('function renderAdvGoals(', 'function renderAdvAsk(');
  assert.match(goals, /ensureAdvisorChat\(key\)/);
  assert.match(goals, /const key = `room:\$\{GOAL_ROOM_ID\}`;/);
  assert.match(goals, /mergedThreadMessages\(/);
  assert.doesNotMatch(goals, /\.slice\(-\d+\)/, 'every retained #goals message stays reachable');

  // A briefs revision from either server refreshes the open page; a change during a fetch is fetched again.
  assert.match(app, /advisorBriefsUpdatedAt: null,/);
  const load = between('async function loadBriefs(', 'function briefDayLabel(');
  assert.match(load, /if \(S\.briefs\.loading\) \{ S\.briefs\.again = true; return; \}/);
  assert.match(load, /if \(S\.briefs\.again\) void loadBriefs\(\);/);

  // Follow-up drafts ride in list.drafts (the only place the desktop shell counts typed words) and come back.
  const carry = between('function carryWorkspace(', 'function stashInboxDrafts(');
  assert.match(carry, /drafts\.push\(\[`follow:\$\{id\}`, \{ reply: f\.draft, open: f\.open \}\]\)/);
  const restore = between('function restoreCarry(', 'function askQuitWorkspace(');
  assert.match(restore, /id\.startsWith\('follow:'\)/);
  assert.match(restore, /function applyCarriedFollows\(/);
  assert.match(load, /applyCarriedFollows\(\);/);
  assert.match(between('function isWorkspaceBusy(', 'function tellUnsent('), /S\.carriedDrafts\.followById\.size > 0/);

  // A scan where every advisor failed is not "nothing worth raising".
  const first = between('function briefScanBroken(', 'function advDesk(');
  assert.match(first, /scan\.failed\.length > 0 && !scan\.advised\.length && !scan\.silent\.length/);
  assert.match(first, /if \(briefScanBroken\(d\.lastScan\)\) return advScanFailed\(\);/);
  assert.match(first, /role="alert"/);
  assert.match(first, /advScanButton\('first', tr\('advb\.scanRetry'\)\)/);
  assert.match(app, /advised: list\(scan\.advised\)/);
  assert.match(css, /\.adv-fail \{/);
  for (const key of ['advb.scanFailedTitle', 'advb.scanFailedBody', 'advb.scanFailedMore', 'advb.scanRetry', 'advb.ungrounded']) {
    assert.notEqual(wsT('en', key), key, `en ${key}`);
    assert.notEqual(wsT('ko', key), key, `ko ${key}`);
  }
  assert.match(wsT('en', 'advb.scanFailedBody', { n: 3, at: '09:00' }), /3 failed/);

  // With older advice listed, an all-failed check still shows a banner over the desk and a failure toast.
  const panel = between('function renderAdvisors(', 'function paintBriefProgress(');
  assert.match(panel, /\$\{advScanBrokenBanner\(\)\}\$\{advDesk\(\)\}/);
  const banner = between('function advScanBrokenBanner(', 'function advFirstRun(');
  assert.match(banner, /briefScanBroken\(d\.lastScan\)/);
  assert.match(banner, /role="alert"/);
  assert.match(banner, /advScanButton\('banner', tr\('advb\.scanRetryShort'\)\)/);
  assert.match(css, /\.adv-fail-banner \{/);
  const scan = between('async function runBriefScan(', 'function paintFollowLive(');
  assert.match(scan, /if \(briefScanBroken\(scan\)\) toast\(tr\('advb\.scanAllFailed', \{ n: scan\.failed\.length \}\)\);/);
  assert.equal(wsT('ko', 'advb.scanRetryShort'), '다시 시도');
  assert.match(wsT('en', 'advb.scanAllFailed', { n: 4 }), /all 4 advisors failed/);

  // A manual scan waits for pending config saves and never runs after any save of the batch failed, even when a later
  // sibling save succeeded.
  assert.match(app, /configChain: Promise\.resolve\(\), configPending: 0, configBatchError: '',/);
  const config = between('function configBriefs(', '// One server call adds the task');
  assert.match(config, /const save = S\.briefs\.configChain\.then\(/);
  assert.match(config, /S\.briefs\.configChain = save;/);
  assert.match(config, /if \(S\.briefs\.configPending === 0\) S\.briefs\.configBatchError = '';\n  S\.briefs\.configPending\+\+;/);
  assert.match(config, /if \(!S\.briefs\.configBatchError\) S\.briefs\.configBatchError = detail;/);
  assert.match(config, /finally \{\n      S\.briefs\.configPending--;/);
  const success = config.slice(config.indexOf('then(async () => {'), config.indexOf('return true;'));
  assert.ok(success.length > 0 && !success.includes('configBatchError'), 'a later success never clears the batch error');
  const wait = scan.indexOf('await pending'), post = scan.indexOf("op: 'scan'");
  assert.ok(wait > 0 && wait < post, 'the scan waits before it posts');
  assert.match(scan, /await pending;\n    if \(S\.briefs\.configBatchError\) \{\n      const detail = S\.briefs\.configBatchError;\n      S\.briefs\.configBatchError = '';\n      throw \{ code: 'config', detail \};/);
  assert.doesNotMatch(app, /configFailed/);
  assert.match(app, /if \(code === 'config'\) return `\$\{tr\('advb\.scanConfigFail'\)\}/);
});

test('advisor-brief keeps the page default roster and common skills 1:1 and loads without module detection', t => {
  assert.deepEqual(BUILTIN_ADVISORS, ADVISORS, 'BUILTIN_ADVISORS matches workspace/defaults.js ADVISORS');
  assert.deepEqual(BUILTIN_COMMON_SKILLS, COMMON_SKILLS, 'BUILTIN_COMMON_SKILLS matches workspace/defaults.js COMMON_SKILLS');
  const dir = tempDir(t);
  const script = fileURLToPath(new URL('../todo/advisor-brief.mjs', import.meta.url));
  const run = spawnSync(process.execPath, ['--no-experimental-detect-module', script, 'show', '--file', join(dir, 'todo.md')], { encoding: 'utf8', env: { ...process.env, NODE_OPTIONS: '' } });
  assert.equal(run.status, 0, run.stderr);
  assert.doesNotMatch(run.stderr, /MODULE_TYPELESS_PACKAGE_JSON/);
  assert.equal(run.stderr, '', 'no warnings at all');
  assert.equal(JSON.parse(run.stdout).config.schedule, 'weekday');
});

/* ───────────── Scheduled jobs observability (Automation → Scheduled jobs) ───────────── */
const p2 = n => String(n).padStart(2, '0');
/** Local wall-clock stamp in December 2026 (no zone, so Date.parse reads it as local time). */
const decAt = (day, h, m = 0) => `2026-12-${p2(day)}T${p2(h)}:${p2(m)}:00`;
const decDate = (day, h, m = 0) => new Date(2026, 11, day, h, m);

test('feed freshness: missing, fresh up to 15 minutes, stale after, stale without a usable stamp', () => {
  const now = Date.parse(decAt(8, 11));
  assert.deepEqual(assessFeedFreshness(null, now), { state: 'missing', generatedAt: '', ageSec: null });
  assert.deepEqual(assessFeedFreshness({ generatedAt: decAt(8, 10, 55) }, now), { state: 'fresh', generatedAt: decAt(8, 10, 55), ageSec: 300 });
  assert.equal(assessFeedFreshness({ generatedAt: decAt(8, 10, 45) }, now).state, 'fresh', 'exactly 15 minutes is still fresh');
  assert.equal(assessFeedFreshness({ generatedAt: decAt(8, 10, 40) }, now).state, 'stale');
  assert.equal(assessFeedFreshness({ updatedAt: decAt(8, 10, 59) }, now).ageSec, 60, 'updatedAt is the fallback stamp');
  assert.deepEqual(assessFeedFreshness({}, now), { state: 'stale', generatedAt: '', ageSec: null });
  assert.equal(assessFeedFreshness({ generatedAt: decAt(8, 11, 5) }, now).ageSec, 0, 'a clock skew never gives a negative age');
});

test('job summaries read as plain language in Korean and English and keep every fact', () => {
  const raw = 'result=judge-rejected mode=shadow cap={"daily": 1, "dailyUsed": 0, "weekly": 3, "weeklyUsed": 0}';
  assert.equal(humanizeJobSummary(raw, 'prod-scout', 'ko'), '판정 반려 · 기록만 모드 · 일일 0/1 · 주간 0/3');
  assert.equal(humanizeJobSummary(raw, 'prod-scout', 'en'), 'Judge rejected · shadow mode · daily 0/1 · weekly 0/3');
  assert.equal(humanizeJobSummary("result=filed mode=live cap={'daily': 2, 'dailyUsed': 1}", 'prod-scout', 'ko'), '티켓 등록 · 실제 등록 모드 · 일일 1/2', 'Python dict caps too');
  assert.equal(humanizeJobSummary('foo=bar result=none', 'x', 'en'), 'foo bar · No findings', 'unknown keys pass through');
  assert.equal(humanizeJobSummary('result=brand-new', 'x', 'ko'), 'brand-new', 'unknown values pass through');
  assert.equal(humanizeJobSummary('Job completed.', 'memory', 'ko'), '작업 완료');
  assert.equal(humanizeJobSummary('Job completed', 'memory', 'en'), 'Job completed');
  assert.equal(humanizeJobSummary('Job was interrupted.', 'memory', 'ko'), '실행 중 중단됨');
  assert.equal(humanizeJobSummary('Job was interrupted.', 'memory', 'en'), 'Job was interrupted');
  assert.equal(humanizeJobSummary('  scanning   logs\nsecond line', 'x', 'ko'), 'scanning logs', 'plain text: first line, spaces collapsed');
  assert.equal(humanizeJobSummary('', 'x'), '');
  assert.equal(humanizeJobSummary(null, 'x'), '');
  assert.equal(humanizeJobSummary('result=ok', 'x', 'fr'), '정상', 'unknown language falls back to Korean');
});

test('job schedules: weekday, weekend and Friday rollovers find the next real slot', () => {
  const tue = decDate(8, 11);
  assert.equal(tue.getDay(), 2, '2026-12-08 is a Tuesday');
  const scan = jobScheduleSpec('morning-scan');
  assert.deepEqual(slotsForDate(scan, decDate(12, 0)), [], 'no weekday job on Saturday');
  assert.deepEqual(slotsForDate(jobScheduleSpec('worker-tick'), decDate(13, 0)), [], 'no worker tick on Sunday');
  assert.equal(slotsForDate(jobScheduleSpec('worker-tick'), tue).length, 22, 'worker tick every 30 minutes 08:00–18:30');
  assert.deepEqual(slotsForDate(jobScheduleSpec('retro'), tue), [], 'retro only on Friday');
  assert.equal(jobScheduleSpec('unknown-job'), null);
  assert.deepEqual(jobScheduleSpec('advisor-brief', 'every4h'), { days: [0, 1, 2, 3, 4, 5, 6], times: [], everyMin: 240 }, 'every4h is anchored to the last scan, never fixed clock slots');
  assert.deepEqual(jobScheduleSpec('advisor-brief', 'bogus').times, [540, 840], 'unknown brief schedule means weekday');

  const at = (spec, now, enabled = true) => {
    const n = computeNextRun(spec, now, enabled);
    return n.at ? [n.at.getDate(), n.labelHHMM, n.isToday, n.inMin] : null;
  };
  assert.deepEqual(at(scan, decDate(11, 9)), [14, '08:00', false, 2 * 24 * 60 + 23 * 60], 'Friday after the scan → Monday 08:00');
  assert.deepEqual(at(jobScheduleSpec('worker-tick'), decDate(11, 19))?.slice(0, 3), [14, '08:00', false], 'Friday evening tick → Monday');
  assert.deepEqual(at(scan, decDate(12, 10))?.slice(0, 3), [14, '08:00', false], 'Saturday → Monday');
  assert.deepEqual(at(jobScheduleSpec('prod-scout'), decDate(12, 16))?.slice(0, 3), [13, '10:00', false], 'every-day job runs on Sunday');
  assert.deepEqual(at(jobScheduleSpec('retro'), decDate(11, 16, 59)), [11, '17:00', true, 1], 'Friday retro later today');
  assert.deepEqual(at(jobScheduleSpec('retro'), decDate(11, 17))?.slice(0, 3), [18, '17:00', false], 'a slot at now is not next; next Friday');
  assert.deepEqual(at(jobScheduleSpec('worker-tick'), decDate(8, 11, 10))?.slice(1), ['11:30', true, 20]);
  assert.equal(at(scan, tue, false), null, 'disabled jobs have no next run');
  assert.equal(at(jobScheduleSpec('advisor-brief', 'manual'), tue), null, 'manual briefings never run on a timer');
  assert.equal(at(null, tue), null);
});

function observabilityFixture(overrides = {}) {
  return {
    schedules: [
      { id: 'worker-tick', ownerAdvisorId: 'cto', enabled: true },
      { id: 'prod-scout', ownerAdvisorId: 'qa', enabled: false },
      { id: 'morning-scan', ownerAdvisorId: 'pm', enabled: true },
      { id: 'ratchet', ownerAdvisorId: 'cto', enabled: true },
      { id: 'quota', ownerAdvisorId: 'cfo', enabled: true },
      { id: 'retro', ownerAdvisorId: 'ceo', enabled: true },
      { id: 'Bad Id', enabled: true },
    ],
    feed: {
      generatedAt: decAt(8, 10, 55),
      status: { state: 'running', lanes: { activeKeys: ['PROJ-1', 'PROJ-2', 'PROJ-1'] }, nextRunAt: decAt(8, 11, 30) },
      jobs: {
        'prod-scout': {
          status: 'ok', startedAt: decAt(8, 10), finishedAt: decAt(8, 10, 2),
          summary: 'result=judge-rejected mode=shadow cap={"daily": 1, "dailyUsed": 0, "weekly": 3, "weeklyUsed": 0}',
        },
      },
      runs: [{ label: 'worker PROJ-1', key: 'PROJ-1', startedAt: decAt(8, 10, 30), endedAt: decAt(8, 10, 34), outcome: 'ok' }],
      health: [{ title: '래칫', rows: [{ label: 'lint warnings', value: '12 > 10', level: 'bad' }, { label: 'tsc errors', value: '0', level: 'ok' }] }],
    },
    quotas: [{ provider: 'claude', status: 'ok', windowWeeklyPct: 41.6, window5hPct: 12 }],
    briefs: {
      enabled: true, schedule: 'weekday', scanning: false, lastScanAt: decAt(8, 9, 1), lastError: '',
      advised: 2, silent: 3, failed: 0, activeAdvice: 1, nextRunAt: decAt(8, 14),
    },
    now: decDate(8, 11),
    lang: 'ko',
    ...overrides,
  };
}

test('job observability: real states, honest marks and counts from live inputs only', () => {
  const { jobs, counts } = buildJobObservability(observabilityFixture());
  const by = Object.fromEntries(jobs.map(j => [j.id, j]));
  assert.deepEqual(jobs.map(j => j.id), ['worker-tick', 'prod-scout', 'morning-scan', 'ratchet', 'quota', 'retro', 'advisor-brief'], 'invalid ids dropped, board timer appended');

  const w = by['worker-tick'];
  assert.equal(w.status, 'idle', 'feed.status.state running is active factory work, not the tick itself');
  assert.equal(w.factoryActive, true);
  assert.equal(w.runner, 'factory');
  assert.deepEqual(w.activeKeys, ['PROJ-1', 'PROJ-2'], 'active keys are de-duplicated');
  assert.equal(w.liveStep, 'PROJ-1 외 1건 실행 중');
  assert.equal(w.summary, 'PROJ-1 외 1건 실행 중', 'active factory work is shown as context');
  assert.equal(w.next.labelHHMM, '11:30');
  assert.equal(w.next.inMin, 30);
  assert.equal(w.scheduleSource, 'status', 'the factory status reports the next tick');
  assert.equal(w.scheduleConfirmed, false, 'an external cron schedule is not known slot by slot');
  assert.deepEqual(w.missedSlots, [], 'no missed verdict without a confirmed schedule');
  assert.equal(w.runCount, 0, 'feed.runs work units are not tick runs');
  assert.equal(w.activityCount, 1);
  assert.equal(w.activityRuns[0].source, 'feed.runs');
  assert.deepEqual(w.todayMarks.map(m => [m.min, m.kind]), [[630, 'act'], [690, 'next']], 'one reported next tick, no invented recurring slots, no fake running tick');

  const s = by['prod-scout'];
  assert.equal(s.status, 'ok', 'the workspace switch is a preference: the factory job verdict decides');
  assert.equal(s.scheduleSource, 'preference');
  assert.equal(s.nextKnown, false, 'the real next run is not reported');
  assert.equal(s.summary, '판정 반려 · 기록만 모드 · 일일 0/1 · 주간 0/3');
  assert.match(s.rawSummary, /^result=judge-rejected/, 'the raw text is kept for the drawer');
  assert.equal(s.durationSec, 120);
  assert.equal(s.next.at, null, 'no invented next run from the reference cadence');
  assert.deepEqual(s.todayMarks.map(m => [m.min, m.kind]), [[600, 'ok']]);
  assert.equal(s.recentRuns[0].source, 'feed.jobs.prod-scout');

  const m = by['morning-scan'];
  assert.equal(m.status, 'idle', 'an external cron job with no records is idle, never "missed" from a hardcoded cadence');
  assert.deepEqual(m.missedSlots, []);
  assert.equal(m.cause, '');
  assert.equal(m.runCount, 0);
  assert.deepEqual(m.todayMarks, [], 'no fake 08:00 slot');

  const r = by.ratchet;
  assert.equal(r.status, 'fail');
  assert.equal(r.failReason, '품질 지표 1/2개 기준선 초과');
  assert.equal(r.summary, r.failReason);
  assert.equal(r.cause, 'lint warnings 12 > 10');
  assert.ok(r.rawSources.some(x => x.label === 'feed.health · 래칫'));

  const q = by.quota;
  assert.equal(q.status, 'ok');
  assert.equal(q.runner, 'board');
  assert.equal(q.summary, 'claude · 주간 42% · 5시간 12%');
  assert.deepEqual(q.missedSlots, [], 'the quota cache has no read times, so its slots are never judged missed');
  assert.equal(q.runCount, 0);

  const retro = by.retro;
  assert.equal(retro.status, 'unwired');
  assert.equal(retro.wired, false);
  assert.equal(retro.next.at, null);
  assert.deepEqual(retro.todayMarks, [], 'Tuesday: no retro slot and no invented runs');

  const b = by['advisor-brief'];
  assert.equal(b.status, 'ok');
  assert.equal(b.boardTimer, true);
  assert.equal(b.runner, 'board');
  assert.equal(b.ownerAdvisorId, 'ceo');
  assert.equal(b.summary, '조언 2건 · 이상 없음 3명 · 읽을 조언 1건');
  assert.deepEqual(b.missedSlots, [], 'the 09:01 scan covers the 09:00 slot');
  assert.equal(b.next.labelHHMM, '14:00');
  assert.equal(b.scheduleSource, 'board');
  assert.equal(b.scheduleConfirmed, true);
  assert.deepEqual(b.todayMarks.map(x => [x.min, x.kind]), [[541, 'ok'], [840, 'next']]);

  for (const j of jobs) {
    assert.ok(j.todayMarks.every(x => x.min >= 0 && x.min < 1440), `${j.id} marks stay inside the day`);
    assert.ok(j.recentRuns.every(x => Number.isFinite(x.atMs)), `${j.id} runs carry real timestamps`);
  }
  assert.deepEqual(counts, { all: 7, running: 0, issue: 1, ok: 3, unwired: 1, manual: 0, idle: 2 });
});

test('job observability: quota auth errors, brief states and English copy', () => {
  const auth = buildJobObservability(observabilityFixture({
    quotas: [{ provider: 'claude', status: 'auth_error' }, { provider: 'codex', status: 'ok', windowWeeklyPct: 10, window5hPct: null }],
  })).jobs.find(j => j.id === 'quota');
  assert.equal(auth.status, 'fail');
  assert.equal(auth.failReason, 'claude 인증 오류 · 한도를 읽지 못했어요');
  assert.match(auth.rawSources[0].label, /^quotas$/);

  const noBriefs = buildJobObservability(observabilityFixture({ briefs: null })).jobs.find(j => j.id === 'advisor-brief');
  assert.equal(noBriefs.status, 'idle', 'not loaded yet: no verdict');
  assert.equal(noBriefs.enabled, false);
  const manual = buildJobObservability(observabilityFixture({ briefs: { enabled: true, schedule: 'manual' } })).jobs.find(j => j.id === 'advisor-brief');
  assert.equal(manual.status, 'manual');
  assert.equal(manual.next.at, null);
  assert.equal(manual.enabled, false, 'the switch shows off for a manual schedule');
  assert.equal(manual.switchDisabled, true, 'and is disabled: it would only flip config.enabled');
  assert.equal(buildJobObservability(observabilityFixture()).jobs.find(j => j.id === 'advisor-brief').switchDisabled, false);
  const failed = buildJobObservability(observabilityFixture({
    briefs: { enabled: true, schedule: 'weekday', lastScanAt: decAt(8, 9), advised: 0, silent: 0, failed: 4 },
  })).jobs.find(j => j.id === 'advisor-brief');
  assert.equal(failed.status, 'fail');
  assert.equal(failed.failReason, '자문 4명 점검 실패');
  const scanning = buildJobObservability(observabilityFixture({ briefs: { enabled: true, scanning: true } })).jobs.find(j => j.id === 'advisor-brief');
  assert.equal(scanning.status, 'running');

  const inFlight = buildJobObservability(observabilityFixture({ jobRuns: new Set(['ratchet']) })).jobs.find(j => j.id === 'ratchet');
  assert.equal(inFlight.status, 'running', 'a manual run in flight wins over an old failure');

  const ratchetOkToday = buildJobObservability(observabilityFixture({
    feed: { ...observabilityFixture().feed, jobs: { ratchet: { status: 'ok', startedAt: decAt(8, 10), finishedAt: decAt(8, 10, 1) } } },
  })).jobs.find(j => j.id === 'ratchet');
  assert.equal(ratchetOkToday.status, 'fail', 'a same-day pass never hides an unstamped bad ratchet row (it may be a later regression)');

  const noFeed = buildJobObservability(observabilityFixture({ feed: null }));
  const scan = noFeed.jobs.find(j => j.id === 'morning-scan');
  assert.equal(scan.status, 'unwired', 'without a feed nothing runs factory jobs');
  assert.deepEqual(scan.missedSlots, [], 'and nothing is called missed');

  const en = buildJobObservability(observabilityFixture({ lang: 'en' })).jobs;
  const enBy = Object.fromEntries(en.map(j => [j.id, j]));
  assert.equal(enBy['worker-tick'].liveStep, 'PROJ-1 and 1 more running');
  assert.equal(enBy['prod-scout'].summary, 'Judge rejected · shadow mode · daily 0/1 · weekly 0/3');
  assert.equal(enBy.ratchet.failReason, '1/2 quality metrics over baseline');
  assert.equal(enBy.quota.summary, 'claude · weekly 42% · 5h 12%');
  assert.equal(enBy['advisor-brief'].summary, '2 advice · 3 all clear · 1 advice to read');

  assert.deepEqual(buildJobObservability(), { jobs: buildJobObservability().jobs, counts: buildJobObservability().counts });
  assert.equal(buildJobObservability().jobs.length, 1, 'no input: only the board timer, idle');
  assert.equal(buildJobObservability().jobs[0].status, 'idle');
});

/** One job against a bare feed at 2026-12-08 (Tuesday) `now`; schedules default to that single job. */
const obsJob = (id, { feed = null, briefs = null, now = decDate(8, 11), enabled = true } = {}) =>
  buildJobObservability({ schedules: [{ id, ownerAdvisorId: 'cto', enabled }], feed, briefs, now, lang: 'ko' }).jobs.find(j => j.id === id);

test('job observability: only a confirmed scheduler source produces missed slots and recurring future marks', () => {
  // External cron with no published schedule: real runs only, honest unknown next run, never "missed".
  const idle = obsJob('morning-scan', { feed: { generatedAt: decAt(8, 10, 55), jobs: { 'morning-scan': { status: 'idle' } } } });
  assert.equal(idle.status, 'idle');
  assert.equal(idle.scheduleSource, 'preference');
  assert.equal(idle.nextKnown, false);
  assert.deepEqual(idle.todayMarks, []);
  const off = obsJob('morning-scan', { feed: { generatedAt: decAt(8, 10, 55), jobs: { 'morning-scan': { status: 'idle' } } }, enabled: false });
  assert.equal(off.status, 'idle', 'the workspace switch does not claim to control the system cron');

  const noNext = obsJob('worker-tick', { feed: { generatedAt: decAt(8, 10, 55), status: { state: 'idle', nextRunAt: null } } });
  assert.equal(noNext.nextKnown, false, 'a null nextRunAt is reported as unknown');
  assert.equal(noNext.next.at, null);
  assert.deepEqual(noNext.todayMarks, [], 'no ticks invented from the 30-minute reference cadence');

  const feedNext = obsJob('memory', { feed: { generatedAt: decAt(8, 10, 55), jobs: { memory: { status: 'ok', finishedAt: decAt(8, 2, 10), nextRunAt: decAt(8, 14) } } } });
  assert.equal(feedNext.scheduleSource, 'feed');
  assert.equal(feedNext.scheduleConfirmed, false, 'nextRunAt alone confirms the next run, not past slots');
  assert.deepEqual(feedNext.todayMarks.map(m => [m.min, m.kind]), [[130, 'ok'], [840, 'next']]);

  // A schedule the factory publishes is authoritative.
  const published = obsJob('morning-scan', { feed: { generatedAt: decAt(8, 10, 55), jobs: { 'morning-scan': { status: 'idle', slots: ['08:00', '12:00'], history: [] } } } });
  assert.equal(published.scheduleSource, 'feed');
  assert.equal(published.scheduleConfirmed, true);
  assert.equal(published.status, 'missed');
  assert.deepEqual(published.missedSlots, [480]);
  assert.equal(published.cause, '08:00 예약 뒤 15분이 지났는데 실행 기록이 없어요.');
  assert.deepEqual(published.todayMarks.map(m => [m.min, m.kind]), [[480, 'missed'], [720, 'next']]);
  assert.equal(published.next.labelHHMM, '12:00');
  const weekly = obsJob('retro', { feed: { generatedAt: decAt(8, 10, 55), jobs: { retro: { status: 'idle', schedule: { days: [2], times: ['09:00'] }, history: [] } } } });
  assert.deepEqual(weekly.missedSlots, [540], 'schedule { days, times } works too');
  const paused = obsJob('retro', { feed: { generatedAt: decAt(8, 10, 55), jobs: { retro: { status: 'idle', schedule: { enabled: false, times: ['09:00'] } } } } });
  assert.equal(paused.status, 'manual', 'only a scheduler-reported pause is "manual only"');
  assert.deepEqual(paused.missedSlots, []);
});

test('job observability: each run satisfies at most one slot inside a bounded window', () => {
  const feed = (slots, startedAt) => ({ generatedAt: decAt(8, 10, 55), jobs: { 'morning-scan': { status: 'ok', slots, startedAt, finishedAt: startedAt, history: [] } } });
  const late = obsJob('morning-scan', { feed: feed(['08:00', '10:30'], decAt(8, 10, 30)) });
  assert.deepEqual(late.missedSlots, [480], 'a 10:30 run does not clear the 08:00 miss');
  const lateOnly = obsJob('morning-scan', { feed: feed(['08:00'], decAt(8, 10, 30)) });
  assert.deepEqual(lateOnly.missedSlots, [480], 'a run long after the grace window is not that slot');
  const shared = obsJob('morning-scan', { feed: feed(['08:00', '08:05'], decAt(8, 8, 2)) });
  assert.deepEqual(shared.missedSlots, [485], 'one run is consumed by one slot');
  const early = obsJob('morning-scan', { feed: feed(['08:00'], decAt(8, 7, 51)) });
  assert.deepEqual(early.missedSlots, [], 'a run up to 10 minutes early counts');
  const graceEdge = obsJob('morning-scan', { feed: feed(['08:00'], decAt(8, 8, 15)) });
  assert.deepEqual(graceEdge.missedSlots, [], 'a run at the end of the grace window counts');
});

test('job observability: a slot is missed only when the feed covers its whole grace window', () => {
  const at = (generatedAt, now) => obsJob('morning-scan', { now, feed: { generatedAt, jobs: { 'morning-scan': { status: 'idle', slots: ['08:00'], history: [] } } } });
  assert.deepEqual(at(decAt(8, 7, 55), decDate(8, 8, 30)).missedSlots, [], 'feed stopped before the slot: outcome unknown');
  assert.equal(at(decAt(8, 7, 55), decDate(8, 8, 30)).status, 'idle');
  assert.deepEqual(at(decAt(8, 8, 10), decDate(8, 8, 30)).missedSlots, [], 'feed ends inside the grace window: still unknown');
  assert.deepEqual(at(decAt(8, 8, 15), decDate(8, 8, 30)).missedSlots, [480], 'coverage through slot + 15 min');
  assert.deepEqual(at(decAt(8, 8, 15), decDate(8, 8, 14)).missedSlots, [], 'never before the grace window ends');
  assert.deepEqual(at('', decDate(8, 8, 30)).missedSlots, [], 'no usable feed stamp: no verdict');
});

test('job observability: advisor every4h anchors to the last scan, fixed schedules keep advisor-brief.mjs slots', () => {
  const every4h = (now, extra = {}) => obsJob('advisor-brief', { now, briefs: { enabled: true, schedule: 'every4h', lastScanAt: decAt(8, 9), ...extra } });
  const before = every4h(decDate(8, 12, 30), { nextRunAt: decAt(8, 13) });
  assert.deepEqual(before.missedSlots, [], 'no fixed 12:00 slot after a 09:00 scan');
  assert.equal(before.next.labelHHMM, '13:00');
  assert.deepEqual(before.todayMarks.map(m => [m.min, m.kind]), [[540, 'ok'], [780, 'next'], [1020, 'next'], [1260, 'next']]);
  assert.equal(every4h(decDate(8, 12, 30)).next.labelHHMM, '13:00', 'lastScanAt + 4h without a server nextRunAt');
  const due = every4h(decDate(8, 13, 20), { nextRunAt: decAt(8, 13, 20), scheduleActiveSince: decAt(8, 0) });
  assert.equal(due.status, 'missed', 'the anchored slot passed its grace window with no scan');
  assert.deepEqual(due.missedSlots, [780]);
  assert.ok(!due.todayMarks.some(m => m.kind === 'next'), 'no future marks invented after a miss');
  assert.deepEqual(every4h(decDate(8, 13, 10)).missedSlots, [], 'inside the grace window');

  const morning = obsJob('advisor-brief', { now: decDate(8, 8), briefs: { enabled: true, schedule: 'morning', lastScanAt: decAt(7, 8, 30) } });
  assert.equal(morning.next.labelHHMM, '08:30');
  const preferServer = obsJob('advisor-brief', { now: decDate(8, 8), briefs: { enabled: true, schedule: 'weekday', nextRunAt: decAt(8, 9, 5) } });
  assert.equal(preferServer.next.labelHHMM, '09:05', 'the server nextRunAt wins');
  assert.deepEqual(preferServer.todayMarks.map(m => [m.min, m.kind]), [[540, 'next'], [545, 'next'], [840, 'next']]);
});

test('job observability: work units and the guard tick stamp never become a worker-tick verdict', () => {
  const base = {
    generatedAt: decAt(8, 10, 55), status: { state: 'idle', nextRunAt: null },
    runs: [{ label: 'worker PROJ-1', key: 'PROJ-1', startedAt: decAt(8, 10, 30), endedAt: decAt(8, 10, 34), outcome: 'ok' }],
    health: [{ title: 'Last tick', rows: [{ label: 'Time', value: '12-08 10:50' }] }],
  };
  const quiet = obsJob('worker-tick', { feed: base });
  assert.equal(quiet.status, 'idle', '"Last tick" alone is not an ok run');
  assert.equal(quiet.runCount, 0);
  assert.equal(quiet.lastTickAt, '2026-12-08T10:50:00');
  assert.equal(quiet.summary, '마지막 점검 10:50');
  assert.deepEqual(quiet.todayMarks.map(m => [m.min, m.kind]), [[630, 'act']], 'work units are context marks');
  const guard = { level: 'bad', text: 'Guard check failed', since: decAt(8, 10, 50) };
  const failed = obsJob('worker-tick', { feed: { ...base, alerts: [guard] } });
  assert.equal(failed.status, 'fail');
  assert.equal(failed.failReason, '가드 점검 실패: Guard check failed');
  assert.ok(failed.rawSources.some(s => s.label === 'feed.alerts'));
  const recovered = obsJob('worker-tick', { feed: { ...base, alerts: [guard], jobs: { 'worker-tick': { status: 'ok', startedAt: decAt(8, 10, 52), finishedAt: decAt(8, 10, 53) } } } });
  assert.equal(recovered.status, 'ok', 'a newer ok worker-tick job proves recovery');
  const stale = obsJob('worker-tick', { feed: { ...base, alerts: [guard], jobs: { 'worker-tick': { status: 'ok', startedAt: decAt(8, 10, 40), finishedAt: decAt(8, 10, 41) } } } });
  assert.equal(stale.status, 'fail', 'an older ok run does not hide the guard failure');
  assert.equal(obsJob('worker-tick', { feed: { ...base, alerts: [{ level: 'warn', text: 'Guard slow' }] } }).status, 'idle', 'only bad guard alerts fail');
});

test('job observability: discovery events never count as scout runs', () => {
  const feed = {
    generatedAt: decAt(8, 10, 55),
    jobs: { 'prod-scout': { status: 'fail', startedAt: decAt(8, 10), finishedAt: decAt(8, 10, 1), summary: 'result=error' } },
    runs: [{ label: 'prod-scout', startedAt: decAt(8, 10, 30), outcome: 'ok' }],
    discoveries: { mode: 'shadow', lastScanAt: decAt(8, 10, 45), recent: [{ id: 'd1', at: decAt(8, 10, 40), title: 'Slow page' }] },
  };
  const s = obsJob('prod-scout', { feed });
  assert.equal(s.status, 'fail', 'a later candidate event does not hide the failed scout job');
  assert.equal(s.runCount, 1);
  assert.deepEqual(s.recentRuns.map(r => r.source), ['feed.jobs.prod-scout']);
  assert.ok(s.rawSources.some(x => x.label === 'feed.discoveries'), 'discoveries stay as drawer context');
});

test('job observability: a ratchet regression stays visible unless its row is provably older than the pass', () => {
  const feed = (sectionAt, finishedAt) => ({
    generatedAt: decAt(8, 10, 55),
    jobs: { ratchet: { status: 'ok', startedAt: finishedAt, finishedAt } },
    health: [{ title: 'Ratchet', ...(sectionAt ? { at: sectionAt } : {}), rows: [{ label: 'lint warnings', value: '12 > 10', level: 'bad' }] }],
  });
  assert.equal(obsJob('ratchet', { feed: feed('', decAt(8, 9)) }).status, 'fail', 'no stamp: the bad row wins');
  assert.equal(obsJob('ratchet', { feed: feed(decAt(8, 10), decAt(8, 9)) }).status, 'fail', 'a later automatic check regressed');
  assert.equal(obsJob('ratchet', { feed: feed(decAt(8, 8), decAt(8, 9)) }).status, 'ok', 'the pass is newer than the stamped bad row');
});

test('job status filter buckets match the counts', () => {
  assert.deepEqual(JOB_FILTERS, ['all', 'running', 'issue', 'ok', 'idle', 'unwired', 'manual']);
  assert.ok(jobMatchesFilter('fail', 'issue'));
  assert.ok(jobMatchesFilter('missed', 'issue'));
  assert.ok(!jobMatchesFilter('ok', 'issue'));
  assert.ok(jobMatchesFilter('ok', 'ok'));
  assert.ok(!jobMatchesFilter('ok', 'running'));
  assert.ok(jobMatchesFilter('manual', 'all'));
  assert.ok(jobMatchesFilter('manual', 'bogus'), 'an unknown filter shows everything');
  const { jobs, counts } = buildJobObservability(observabilityFixture());
  for (const f of JOB_FILTERS) assert.equal(jobs.filter(j => jobMatchesFilter(j.status, f)).length, counts[f], f);
});

test('scheduled jobs board: every obs.* key has English/Korean parity and the markup stays CSP-clean', () => {
  const en = new Set(DICT_KEYS.en);
  const ko = new Set(DICT_KEYS.ko);
  const obsEn = [...en].filter(k => k.startsWith('obs.'));
  assert.deepEqual(obsEn.filter(k => !ko.has(k)), []);
  assert.deepEqual([...ko].filter(k => k.startsWith('obs.') && !en.has(k)), []);
  const dynamic = [
    ...['running', 'fail', 'missed', 'ok', 'idle', 'unwired', 'manual'].flatMap(s => [`obs.st.${s}`, `obs.verdict.${s}`]),
    ...JOB_FILTERS.map(f => `obs.filter.${f}`),
    ...['ok', 'fail', 'missed', 'running', 'next', 'off', 'unwired', 'unknown', 'act'].map(k => `obs.mk.${k}`),
    ...['factory', 'board', 'none'].map(r => `obs.runner.${r}`),
    'obs.feedFresh', 'obs.feedStale',
  ];
  const app = readFileSync(new URL('../todo/workspace/app.js', import.meta.url), 'utf8');
  const literal = [...app.matchAll(/\btr\(\s*'(obs\.[\w.-]+)'/g)].map(m => m[1]);
  for (const key of new Set([...dynamic, ...literal])) {
    assert.ok(en.has(key) && ko.has(key), key);
    if (key !== 'obs.tlRange') assert.notEqual(wsT('ko', key), wsT('en', key), `${key} is translated`);
  }
  assert.equal(wsT('ko', 'obs.now', { at: '11:00' }), '지금 11:00');
  assert.equal(wsT('ko', 'obs.st.missed'), '누락');
  assert.equal(wsT('en', 'obs.filter.issue'), 'Needs attention');

  for (const action of ['obs-filter', 'job-history', 'feed-refresh', 'job-toggle', 'job-run']) {
    assert.match(app, new RegExp(`'${action}': `), `${action} is handled`);
  }
  assert.match(app, /else if \(kind === 'job'\) renderJobDetail\(host, id\);/);
  assert.match(app, /role="group" aria-label="\$\{h\(tr\('obs\.filterAria'\)\)\}"/);
  assert.match(app, /aria-pressed="\$\{S\.jobFilter === f\}"/);
  assert.match(app, /\}, OBS_TICK_MS\);/, 'a 30-second live clock');
  assert.match(app, /setInterval\(\(\) => \{\s*if \(WINDOW_KIND \|\| document\.visibilityState !== 'visible'\) return;\s*tickObsClock\(\);\s*\}, OBS_TICK_MS\);/,
    'the clock tick updates clock nodes in place instead of re-rendering the panel and drawer');
  const tick = app.slice(app.indexOf('function tickObsClock()'), app.indexOf('}, OBS_TICK_MS);'));
  assert.match(tick, /if \(today !== obsClockDay\) \{/, 'only a new local day re-renders');
  assert.equal((tick.match(/renderAutomation\(\)|renderActiveLayer\(/g) || []).length, 2, 'both re-renders sit in the day-rollover branch');
  for (const node of ['data-obs-clock="now"', 'data-obs-clock="age"', 'data-obs-next=']) assert.ok(app.includes(node), node);
  assert.match(app, /<summary id="obs-\$\{kind\}-sum-\$\{h\(sid\)\}">/, 'run-history summaries keep a stable id for focus');
  assert.match(app, /<summary id="obs-raw-\$\{h\(rec\.id\)\}-0">/);
  // Run now on quota refreshes the quota cache only; it must never replace S.ws (unsaved switch edits).
  const quota = app.slice(app.indexOf('async function refreshQuotasOnly()'), app.indexOf('function applyPayload('));
  assert.match(quota, /S\.quotas = Array\.isArray\(data\?\.quotas\) \? data\.quotas : \[\];/);
  assert.doesNotMatch(quota, /S\.ws\b|mergeWorkspace|loadWorkspace/);
  assert.match(app, /try \{ await refreshQuotasOnly\(\); \}/);
  // Refresh rereads GET /api/feed and reports a read error or a missing file honestly.
  const refresh = app.slice(app.indexOf("'feed-refresh': async"), app.indexOf("'job-run': async"));
  assert.match(refresh, /await api\('\/api\/feed'\)/);
  assert.doesNotMatch(refresh, /\/api\/items/);
  assert.match(refresh, /S\.feedError \? tr\('obs\.feedRefreshFail'[^)]*\) : !S\.feed \? tr\('obs\.feedNone'\) : tr\('obs\.feedRefreshed'\)/);
  // The advisor switch is disabled with a reason while Advisors choose the manual schedule; disabled switches do nothing.
  assert.match(app, /\$\{rec\.switchDisabled \? ' disabled aria-disabled="true"' : ''\}/);
  assert.match(app, /'job-toggle': el => \{[^}]*if \(el\.disabled \|\| el\.getAttribute\('aria-disabled'\) === 'true'\) return;/);
  assert.equal(wsT('ko', 'obs.switchManualHint'), '조언자 설정에서 수동으로 지정됨');
  assert.equal(wsT('en', 'obs.nextUnknown'), 'Next run not reported');
  assert.equal(wsT('ko', 'obs.nextUnknown'), '다음 예정 시각 미확인');
  assert.doesNotMatch(app, /\sstyle=/, 'positions go in through CSSOM, not style attributes');

  const css = readFileSync(new URL('../todo/workspace/styles.css', import.meta.url), 'utf8');
  const start = css.indexOf('/* ───────────── 예약 실행 관측');
  const block = css.slice(start, css.indexOf('.disc-strip', start));
  assert.ok(start > 0 && block.length > 1000, 'observability block exists');
  assert.doesNotMatch(block, /#[0-9a-f]{3,8}\b/i, 'tokens only, no hex colours');
  assert.doesNotMatch(block, /border-(left|right|inline-start|inline-end)\s*:/, 'no side accent stripes');
  assert.doesNotMatch(block, /font-size:\s*(0\.(?:[0-7]\d*|8[0-6]\d*)rem|1[0-3]px)/, 'no text under 14px');
  assert.match(block, /\.tl-row\.is-dim \{ opacity: 0\.35; \}/);
  assert.match(block, /\.job-card-foot \{[^}]*margin-block-start: auto;/);
  assert.match(block, /\.tl-now-line \{/);
  assert.match(block, /@media \(prefers-reduced-motion: no-preference\) \{\s*\.job-run-fold \{ interpolate-size/);
  assert.match(css, /\.list\.jobs-list\s*\{\s*overflow:\s*visible;/);
  assert.match(css, /dialog:modal \{ overscroll-behavior: contain; \}/);
  assert.match(css, /dialog::backdrop \{ overscroll-behavior: contain; \}/);
  assert.match(css, /dialog::backdrop \{ overflow: hidden; \}/);
  assert.doesNotMatch(block, /\d\.\dpx/, 'rings are whole pixels');
});

test('job observability v3.21 r2: latest-only advisor history never invents misses before its last scan', () => {
  const brief = briefs => buildJobObservability(observabilityFixture({ briefs, now: decDate(8, 16) })).jobs.find(j => j.id === 'advisor-brief');
  const afternoon = brief({ enabled: true, schedule: 'weekday', lastScanAt: decAt(8, 14, 1), advised: 1, silent: 0, failed: 0, nextRunAt: decAt(9, 9) });
  assert.deepEqual(afternoon.missedSlots, [], 'the 14:00 scan replaced the 09:00 record: 09:00 stays unverified, not missed');
  assert.equal(afternoon.status, 'ok');
  const stale = buildJobObservability(observabilityFixture({
    briefs: { enabled: true, schedule: 'weekday', lastScanAt: decAt(7, 14), advised: 1, silent: 0, failed: 0, nextRunAt: decAt(8, 14), scheduleActiveSince: decAt(1, 0) },
    now: decDate(8, 10),
  })).jobs.find(j => j.id === 'advisor-brief');
  assert.deepEqual(stale.missedSlots, [540], 'a slot after the latest recorded run can still be missed');
});

test('job observability v3.21 r2: active factory work is context, never the worker-tick verdict', () => {
  const base = observabilityFixture().feed;
  const guard = { ...base, alerts: [{ level: 'bad', text: 'Guard check failed', since: decAt(8, 10) }] };
  const w = buildJobObservability(observabilityFixture({ feed: guard })).jobs.find(j => j.id === 'worker-tick');
  assert.equal(w.status, 'fail', 'state=running never hides "Guard check failed"');
  assert.equal(w.factoryActive, true);
  assert.match(w.summary, /^가드 점검 실패: Guard check failed/);
  assert.ok(!w.todayMarks.some(m => m.kind === 'running'), 'no fake running tick on the timeline');
  const tickRunning = buildJobObservability(observabilityFixture({
    feed: { ...base, jobs: { 'worker-tick': { status: 'running', startedAt: decAt(8, 10, 58) } } },
  })).jobs.find(j => j.id === 'worker-tick');
  assert.equal(tickRunning.status, 'running', 'feed.jobs worker-tick running is the tick itself');
  const inFlight = buildJobObservability(observabilityFixture({ jobRuns: new Set(['worker-tick']) })).jobs.find(j => j.id === 'worker-tick');
  assert.equal(inFlight.status, 'running');
});

test('job observability v3.21 r2: ratchet needs positive measured evidence before ok', () => {
  const ratchet = (rows, jobs = {}) => buildJobObservability(observabilityFixture({
    feed: { ...observabilityFixture().feed, jobs, health: [{ title: 'Ratchet', rows }] },
  })).jobs.find(j => j.id === 'ratchet');
  const uninit = ratchet([{ label: 'Uninitialized', value: 'no baseline yet' }]);
  assert.equal(uninit.status, 'idle', 'Uninitialized measured nothing');
  assert.notEqual(uninit.summary, '품질 지표 1개 모두 기준선 안');
  const ko = ratchet([{ label: '미초기화', value: '' }]);
  assert.equal(ko.status, 'idle');
  const failed = ratchet([{ label: 'lint warnings', value: 'Measurement failed', level: 'warn' }]);
  assert.equal(failed.status, 'fail', 'a warn row is never "all metrics within baseline"');
  assert.match(failed.cause, /Measurement failed/);
  const failText = ratchet([{ label: 'Measurement failed', value: 'exit 2' }]);
  assert.equal(failText.status, 'fail');
  const measured = ratchet([{ label: 'tsc errors', value: '0', level: 'ok' }]);
  assert.equal(measured.status, 'ok', 'a metric named "errors" with an ok level is a measurement');
  assert.equal(measured.summary, '품질 지표 1개 모두 기준선 안');
  const explicit = ratchet([{ label: 'Uninitialized', value: '' }], { ratchet: { status: 'ok', startedAt: decAt(8, 7, 40), finishedAt: decAt(8, 7, 41) } });
  assert.equal(explicit.status, 'idle', 'factory-ratchet check exits 0 on an unmeasured report: its ok never vouches for Uninitialized rows');
});

test('job observability v3.21 r2: the advisor timer keeps its due-now state', () => {
  const brief = b => buildJobObservability(observabilityFixture({ briefs: { lastScanAt: decAt(8, 9, 1), advised: 1, silent: 0, failed: 0, ...b } })).jobs.find(j => j.id === 'advisor-brief');
  const due = brief({ enabled: true, schedule: 'weekday', nextRunAt: decAt(8, 10, 59) });
  assert.equal(due.dueNow, true, 'a reported next run already past means "due now", not "no next run"');
  assert.equal(brief({ enabled: true, schedule: 'weekday', nextRunAt: decAt(8, 14) }).dueNow, false);
  assert.equal(brief({ enabled: true, schedule: 'weekday', scanning: true, nextRunAt: decAt(8, 10, 59) }).dueNow, false, 'a running scan is not due');
  assert.equal(brief({ enabled: true, schedule: 'manual', nextRunAt: decAt(8, 10, 59) }).dueNow, false);
  assert.equal(brief({ enabled: false, schedule: 'weekday', nextRunAt: decAt(8, 10, 59) }).dueNow, false);
  assert.equal(wsT('ko', 'obs.dueNow'), '곧 실행 예정');
  assert.equal(wsT('en', 'obs.dueNow'), 'Due now');
});

test('job observability v3.21 r2: a run just before midnight satisfies a 00:00 slot; next marks carry their time', () => {
  const feed = {
    generatedAt: decAt(8, 0, 59),
    jobs: { memory: { status: 'ok', startedAt: decAt(7, 23, 55), finishedAt: decAt(7, 23, 56), schedule: { times: ['00:00', '02:10'] } } },
  };
  const mem = buildJobObservability(observabilityFixture({
    schedules: [{ id: 'memory', ownerAdvisorId: 'cto', enabled: true }], feed, now: decDate(8, 1),
  })).jobs.find(j => j.id === 'memory');
  assert.deepEqual(mem.missedSlots, [], 'the 23:55 run is inside the 10-minute early window of 00:00');
  assert.ok(!mem.todayMarks.some(m => m.kind === 'ok'), "yesterday's run is not drawn on today's lane");
  const next = mem.todayMarks.find(m => m.kind === 'next');
  assert.equal(next.atMs, new Date(2026, 11, 8, 2, 10).getTime(), 'the 02:10 marker carries its epoch time for the live clock');
});

test('scheduled jobs board v3.21 r2: switch labels, live clock, focus return, pending state and advisor CLI', () => {
  const app = readFileSync(new URL('../todo/workspace/app.js', import.meta.url), 'utf8');
  const web = readFileSync(new URL('../todo/web.mjs', import.meta.url), 'utf8');
  const sw = app.slice(app.indexOf('function obsSwitchHtml'), app.indexOf('function obsTitleHtml'));
  assert.match(sw, /const pref = !rec\.boardTimer;/, 'every factory switch is a preference, whatever the feed publishes');
  assert.match(app, /if \(rec\.dueNow\) return tr\('obs\.dueNow'\);/);
  assert.match(app, /m\.kind === 'next' && Number\.isFinite\(m\.atMs\) \? ` data-at-ms="\$\{m\.atMs\}"`/);
  assert.match(app, /markElapsedSlots\(host, now\.getTime\(\)\);/);
  assert.match(app, /el\.classList\.add\('is-elapsed'\);/);
  assert.match(app, /S\.jobOpener = \{ key: el\.dataset\.testid \|\| `obs-lane-\$\{id\}`, id \};/);
  assert.match(app, /\[data-testid="obs-lane-\$\{CSS\.escape\(opener\.id\)\}"\]`\) \|\| \$\('#atab-jobs'\)/);
  const run = app.slice(app.indexOf("'job-run': async"), app.indexOf("'skill-view':"));
  assert.match(run, /S\.jobRuns\.delete\(j\.id\);\s*renderAutomation\(\);\s*if \(S\.layer\.kind === 'job' && S\.layer\.id === j\.id\) renderOpenDetail\(\);/);
  assert.match(run, /if \(!briefData\(\)\.engines\.length\) \{ toast\(tr\('obs\.briefNoCli'\)\); return; \}/);
  assert.match(app, /const noCli = rec\.id === 'advisor-brief' && Boolean\(S\.briefs\.data\) && !\(S\.briefs\.data\.engines \|\| \[\]\)\.length;/);
  assert.match(wsT('en', 'obs.briefNoCli'), /claude.*codex/);
  // GET /api/feed rereads the file without writing over the watcher-owned snapshot.
  const feedRoute = web.slice(web.indexOf("url.pathname === '/api/feed'"), web.indexOf("url.pathname === '/api/workspace'"));
  assert.match(feedRoute, /json\(200, readFeed\(feed\)\)/);
  assert.doesNotMatch(feedRoute, /feedState\s*=/);
  const css = readFileSync(new URL('../todo/workspace/styles.css', import.meta.url), 'utf8');
  assert.match(css, /\.mk-next\.is-elapsed \{/);
});

test('job observability v3.21 r3: ratchet is healthy only on verified level "ok" rows', () => {
  const okJob = { ratchet: { status: 'ok', startedAt: decAt(8, 7, 40), finishedAt: decAt(8, 7, 41) } };
  const ratchet = (rows, jobs = okJob) => obsJob('ratchet', {
    feed: { generatedAt: decAt(8, 10, 55), jobs, ...(rows ? { health: [{ title: 'Ratchet', rows }] } : {}) },
  });
  const unknown = ratchet([{ label: 'lint warnings', value: 'Unknown', level: null }, { label: 'tsc errors', value: 'Unknown', level: null }]);
  assert.equal(unknown.status, 'idle', 'unmeasured rows are never healthy, even when the ratchet job exited ok');
  assert.notEqual(unknown.summary, '품질 지표 2개 모두 기준선 안');
  assert.equal(ratchet([{ label: 'Uninitialized', value: 'Uninitialized', level: null }]).status, 'idle');
  const mixed = ratchet([{ label: 'lint warnings', value: '3', level: 'ok' }, { label: 'tsc errors', value: 'Unknown', level: null }]);
  assert.equal(mixed.status, 'idle', 'one unknown metric keeps the verdict open');
  const all = ratchet([{ label: 'lint warnings', value: '3', level: 'ok' }, { label: 'tsc errors', value: '0', level: 'ok' }]);
  assert.equal(all.status, 'ok');
  assert.equal(all.summary, '품질 지표 2개 모두 기준선 안');
  assert.equal(ratchet([{ label: 'lint warnings', value: '3', level: 'ok' }, { label: 'tsc errors', value: 'Measurement failed', level: 'warn' }]).status, 'fail');
  assert.equal(ratchet([{ label: 'lint warnings', value: '12 > 10', level: 'bad' }]).status, 'fail');
  assert.equal(ratchet(null).status, 'ok', 'no metric rows at all: the job status is the only evidence');
  assert.equal(ratchet(null, {}).status, 'idle');
});

test('job observability v3.21 r3: the advisor timer never backfills misses from the current schedule', () => {
  const brief = (extra, now = decDate(8, 15, 30)) => obsJob('advisor-brief', { now, briefs: { enabled: true, schedule: 'weekday', advised: 0, silent: 0, failed: 0, ...extra } });
  const fresh = brief({ nextRunAt: decAt(8, 15, 20) });
  assert.deepEqual(fresh.missedSlots, [], 'just enabled with no prior scan: 09:00 and 14:00 stay unconfirmed');
  assert.notEqual(fresh.status, 'missed');
  assert.equal(fresh.dueNow, true, 'a past server nextRunAt still reads "due now"');
  assert.deepEqual(brief({ scheduleActiveSince: decAt(8, 15) }).missedSlots, [], 'activated after both slots');
  assert.deepEqual(brief({ scheduleActiveSince: decAt(8, 10) }).missedSlots, [840], 'only slots after activation');
  assert.deepEqual(brief({ config: { updatedAt: decAt(8, 8) } }).missedSlots, [540, 840], 'config.updatedAt proves activation too');
  const stale = brief({ lastScanAt: decAt(5, 14), scheduleActiveSince: decAt(8, 12) });
  assert.deepEqual(stale.missedSlots, [840], 'a scan predating a schedule change never backfills earlier slots');
});

test('job observability v3.21 r3: a run in flight keeps its potential slot unconfirmed', () => {
  const brief = extra => obsJob('advisor-brief', { now: decDate(8, 9, 30), briefs: { enabled: true, schedule: 'weekday', scheduleActiveSince: decAt(1, 0), ...extra } });
  assert.deepEqual(brief({}).missedSlots, [540], 'control: no scan and no run in flight');
  const scanning = brief({ scanning: true });
  assert.equal(scanning.status, 'running');
  assert.deepEqual(scanning.missedSlots, [], 'the active scan may be the 09:00 run');
  assert.ok(!scanning.todayMarks.some(m => m.kind === 'missed'));
  assert.deepEqual(brief({ scanning: true, scanStartedAt: decAt(8, 9, 2) }).missedSlots, [], 'matched by its start time');

  const feed = { generatedAt: decAt(8, 10, 55), jobs: { 'morning-scan': { status: 'idle', slots: ['08:00'], history: [] } } };
  assert.deepEqual(obsJob('morning-scan', { feed }).missedSlots, [480], 'control');
  const inFlight = buildJobObservability({ schedules: [{ id: 'morning-scan', ownerAdvisorId: 'cto', enabled: true }], feed, jobRuns: new Set(['morning-scan']), now: decDate(8, 11) })
    .jobs.find(j => j.id === 'morning-scan');
  assert.equal(inFlight.status, 'running');
  assert.deepEqual(inFlight.missedSlots, [], 'a manual run with no start time: nothing judged until it settles');
  const running = obsJob('morning-scan', { feed: { ...feed, jobs: { 'morning-scan': { status: 'running', slots: ['08:00', '10:30'], history: [], startedAt: decAt(8, 10, 31) } } } });
  assert.deepEqual(running.missedSlots, [480], 'a running run with a start time satisfies only its own slot');
});

test('job observability v3.21 r3: a feed slot is missed only with run-history coverage', () => {
  const job = extra => obsJob('morning-scan', { feed: { generatedAt: decAt(8, 10, 55), jobs: { 'morning-scan': { status: 'ok', slots: ['08:00', '10:30'], startedAt: decAt(8, 10, 1), finishedAt: decAt(8, 10, 2), ...extra } } } });
  const latestOnly = job({});
  assert.deepEqual(latestOnly.missedSlots, [], 'one latest run per job proves nothing about earlier slots');
  assert.equal(latestOnly.status, 'ok');
  const bounded = job({ history: [{ status: 'ok', startedAt: decAt(8, 9), finishedAt: decAt(8, 9, 1) }] });
  assert.deepEqual(bounded.missedSlots, [630], 'a bounded history vouches only from its oldest entry: 08:00 unjudged, 10:30 missed');
  assert.equal(bounded.runCount, 2, 'history entries are real runs too');
  assert.ok(bounded.recentRuns.some(r => r.source === 'feed.jobs.morning-scan.history'));
  assert.deepEqual(job({ history: [{ status: 'ok', startedAt: decAt(8, 9) }], historySince: decAt(8, 0) }).missedSlots, [480, 630], 'historySince extends coverage');
  assert.deepEqual(job({ historySince: decAt(8, 9) }).missedSlots, [630], 'historySince alone covers slots from that time');
  assert.deepEqual(job({ recentRuns: [] }).missedSlots, [480, 630], 'recentRuns counts as history');
});

test('job observability v3.21 r3: quota stays unknown until a limit is read', () => {
  const quota = quotas => buildJobObservability({ schedules: [{ id: 'quota', ownerAdvisorId: 'cto', enabled: true }], quotas, now: decDate(8, 11) }).jobs.find(j => j.id === 'quota');
  const unread = quota([{ provider: 'claude', status: '', window5hPct: null, windowWeeklyPct: null }]);
  assert.equal(unread.status, 'idle', 'a configured provider with no readings is not healthy');
  assert.equal(quota([{ provider: 'claude', status: '', window5hPct: 12, windowWeeklyPct: null }]).status, 'ok');
  assert.equal(quota([{ provider: 'claude', status: 'ok', window5hPct: null, windowWeeklyPct: null }]).status, 'ok');
  assert.equal(quota([{ provider: 'claude', status: 'auth_error' }, { provider: 'codex', status: '', windowWeeklyPct: 3 }]).status, 'fail');
});

test('job observability v3.21 r3: one run satisfies one slot across midnight', () => {
  const mem = (times, extra = {}) => obsJob('memory', {
    now: decDate(8, 1),
    feed: { generatedAt: decAt(8, 0, 59), jobs: { memory: { status: 'ok', startedAt: decAt(7, 23, 55), finishedAt: decAt(7, 23, 56), schedule: { times }, history: [], ...extra } } },
  });
  const both = mem(['23:50', '00:00']);
  assert.deepEqual(both.missedSlots, [0], "the 23:55 run satisfies yesterday's 23:50 slot, so today's 00:00 is missed");
  assert.deepEqual(mem(['00:00']).missedSlots, [], 'without a 23:50 slot the run belongs to 00:00');
  assert.deepEqual(mem(['22:00']).missedSlots, [], "yesterday's misses never appear on today's lane");
});

test('scheduled jobs board v3.21 r3: live feed wins over a slow refresh, drawer follows runs, ids follow run identity', () => {
  const app = readFileSync(new URL('../todo/workspace/app.js', import.meta.url), 'utf8');
  const payload = app.slice(app.indexOf('function applyPayload('), app.indexOf('const prevWsAt'));
  assert.match(payload, /if \('feed' in data\) \{[^}]*liveFeedSeq\+\+;[^}]*S\.feedError = typeof data\.feedError === 'string' \? data\.feedError : '';/,
    'a live snapshot bumps the sequence and clears a stale manual-refresh error');
  assert.match(app, /^let liveFeedSeq = 0;$/m);
  const refresh = app.slice(app.indexOf("'feed-refresh': async"), app.indexOf("'job-run': async"));
  assert.ok(refresh.indexOf('const seqBefore = liveFeedSeq;') >= 0 && refresh.indexOf('const seqBefore = liveFeedSeq;') < refresh.indexOf("await api('/api/feed')"));
  assert.match(refresh, /const older = Number\.isFinite\(got\) && Number\.isFinite\(have\) && got < have;/);
  assert.match(refresh, /if \(liveFeedSeq === seqBefore && !older\) \{\s*S\.feed = data\?\.feed \?\? null;\s*S\.feedError = data\?\.error \|\| '';\s*\}/);

  const run = app.slice(app.indexOf("'job-run': async"), app.indexOf("'skill-view':"));
  assert.match(run, /S\.jobRuns\.add\('quota'\);\s*renderAutomation\(\);\s*if \(S\.layer\.kind === 'job' && S\.layer\.id === 'quota'\) renderOpenDetail\(\);/);
  assert.match(run, /S\.jobRuns\.add\(j\.id\);\s*renderAutomation\(\);\s*if \(S\.layer\.kind === 'job' && S\.layer\.id === j\.id\) renderOpenDetail\(\);/);
  assert.match(run, /finally \{ S\.jobRuns\.delete\('quota'\); renderAutomation\(\); renderOpenDetail\(\); \}/);

  const row = app.slice(app.indexOf('function obsRunRowHtml('), app.indexOf('const humanizeRunSummary'));
  assert.match(row, /const keepKey = `obs-\$\{kind\}:\$\{sid\}`;/);
  assert.match(row, /<summary id="obs-\$\{kind\}-sum-\$\{h\(sid\)\}">/);
  assert.doesNotMatch(row, /\$\{i\}/, 'no list position in ids');
  const src = app.slice(app.indexOf('function runStableId('), app.indexOf('function obsRunRowHtml('));
  const runStableId = new Function(`${src}; return runStableId;`)();
  const a = { at: decAt(8, 9), endAt: '', label: 'scan', key: '', outcome: 'ok', source: 'feed.runs' };
  const b = { ...a, at: decAt(8, 10) };
  assert.equal(runStableId('memory', a), runStableId('memory', { ...a }), 'same facts, same id wherever it sits');
  assert.notEqual(runStableId('memory', a), runStableId('memory', b));
  assert.match(runStableId('memory', a), /^[\w-]+$/);
  const seen = new Map();
  const ids = [a, b, { ...a }].map(r => runStableId('memory', r, seen));
  assert.deepEqual(ids, [runStableId('memory', a), runStableId('memory', b), `${runStableId('memory', a)}-1`], 'suffix only for identical duplicates');

  const tick = app.slice(app.indexOf('function tickObsClock()'), app.indexOf('}, OBS_TICK_MS);'));
  assert.match(tick, /lane\.setAttribute\('aria-label', obsLaneLabel\(rec, obsDisplay\(rec\)\.name\)\);/, 'lane labels follow the clock');
  assert.ok(tick.indexOf('setAttribute') > tick.indexOf('if (today !== obsClockDay)'), 'in place, not in the rollover repaint');
});

test('wiki menu: registered in menu ids, icon, labels, and both i18n dictionaries', async () => {
  const { MENU_IDS, MENU_ICON, MENU_LABEL, PINNED_MENUS } = await import('../todo/workspace/defaults.js');
  const { icon } = await import('../todo/workspace/icons.js');
  assert.deepEqual(MENU_IDS, ['inbox', 'board', 'wiki', 'advisors', 'prototypes', 'fullqa', 'automation', 'skills']);
  assert.equal(MENU_ICON.wiki, 'wiki');
  assert.equal(MENU_LABEL.wiki, '위키');
  assert.ok(!PINNED_MENUS.includes('wiki'), 'wiki can be hidden like other optional menus');
  assert.match(icon('wiki'), /<path d="M2 4h6a4 4 0 0 1 4 4v13/);
  assert.doesNotMatch(icon('wiki'), /style=/);
  assert.ok(DICT_KEYS.en.includes('menu.wiki') && DICT_KEYS.ko.includes('menu.wiki'));
  assert.equal(wsT('en', 'menu.wiki'), 'Wiki');
  assert.equal(wsT('ko', 'menu.wiki'), '위키');
  assert.deepEqual([...DICT_KEYS.en].sort(), [...DICT_KEYS.ko].sort(), 'EN and KO keys stay in parity');
  assert.ok(DEFAULT_PREFS.menuOrder.includes('wiki'), 'default menu order shows the wiki');
});

test('wiki menu: shell markup and app wiring', () => {
  const read = rel => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8');
  const html = read('../todo/workspace/index.html');
  const app = read('../todo/workspace/app.js');
  assert.doesNotMatch(html, /\/workspace\/(?:wiki|prototypes|fullqa)\.css/);
  for (const name of ['wiki','prototypes','fullqa']) assert.ok(app.includes("import('./" + name + ".js')"));
  assert.match(html, /<section class="panel" id="panel-wiki" role="tabpanel" aria-labelledby="h-wiki" data-view="wiki" hidden><\/section>/);
  assert.match(app, /readyPanels\.get\(S\.tab\)/);
  assert.match(app, /wikiUpdatedAt: null/);
  assert.match(app, /const wikiMoved = prevWikiAt !== null && S\.wikiUpdatedAt !== prevWikiAt;/);
  assert.match(app, /if \(wikiMoved && S\.tab === 'wiki' && wikiView && !wikiView\.hasUnsaved\(\) && !wikiView\.isBusy\(\)\) void wikiView\.refresh\(\{ silent: true \}\);/);
  assert.match(app, /wikiView \|\|= createWikiView\(\$\('#panel-wiki'\), \{/);
  assert.match(app, /authToken: \(\) => AUTH_TOKEN/);
  assert.match(app, /Boolean\(wikiView\?\.hasUnsaved\(\) \|\| wikiView\?\.isBusy\(\)\)/);
});

test('wiki helpers: safe links, traversal guard, escaped HTML, token and slug format', async () => {
  const { renderMarkdown } = await import('../todo/page/markdown.js');
  const { renderWikiMarkdown, resolveWikiPath, fmtTokens, kebab, stripFrontmatter, stripLeadingTitleAndSummary, formatInline, truncateMapLabel } = await import('../todo/workspace/wiki.js');
  const h = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  assert.equal(resolveWikiPath('docs/a.md', '../b.md'), 'b.md');
  assert.equal(resolveWikiPath('docs/a.md', './c.md#top'), 'docs/c.md');
  assert.equal(resolveWikiPath('a.md', '../x.md'), '', '../ past the wiki root is blocked');
  const html = renderWikiMarkdown(
    'See [B](../b.md#x), [Up](../../x.md), [J](javascript:alert(1)) <script>alert(1)</script> [verified: src/a.js @ 1234567] `[source: in-code]` [unconfirmed]',
    'docs/a.md', renderMarkdown, h);
  assert.match(html, /<button type="button" class="wiki-link" data-wiki-link="b\.md">B<\/button>/);
  assert.match(html, /<span class="wiki-link-out">Up<\/span>/);
  assert.match(html, /<span class="wiki-basis" data-basis="verified">verified: src\/a\.js @ 1234567<\/span>/);
  assert.match(html, /<span class="wiki-basis" data-basis="unconfirmed">unconfirmed<\/span>/);
  assert.match(html, /<code>\[source: in-code\]<\/code>/, 'basis tags inside code spans stay raw');
  assert.doesNotMatch(html, /javascript:/i);
  assert.doesNotMatch(html, /<script/i);
  assert.match(html, /&lt;script&gt;/);
  assert.equal(stripFrontmatter('---\ntitle: X\n---\n# X\nBody\n'), '# X\nBody\n');
  assert.equal(stripLeadingTitleAndSummary('# My Page\n\nSummary: Short line\n\n## Next\n', 'My Page', 'Short line'), '## Next\n');
  assert.equal(formatInline('Keep `jobs.py` **safe** <x>', h), 'Keep <code>jobs.py</code> <strong>safe</strong> &lt;x&gt;');
  assert.equal(truncateMapLabel('Short Hub'), 'Short Hub');
  assert.equal(truncateMapLabel('VeryLongHubLabelName'), 'VeryLongHubLabe…');
  assert.equal(truncateMapLabel('결제 시스템'), '결제 시스템');
  assert.equal(truncateMapLabel('결제 시스템 장애 대응 절차 가이드'), '결제 시스템 장…');
  assert.equal(fmtTokens(950), '950');
  assert.equal(fmtTokens(1234), '1.2k');
  assert.equal(fmtTokens(12345), '12k');
  assert.equal(fmtTokens(-5), '0');
  assert.equal(kebab('Hello  World! Ünï'), 'hello-world-uni');
});

test('terminal card: hides Open Terminal and promotes Copy command when canOpenTerminal is false (#83)', () => {
  const read = rel => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8');
  const app = read('../todo/workspace/app.js');
  const fnStart = app.indexOf('function renderTerminalCard(');
  const fnEnd = app.indexOf('\nfunction ', fnStart + 1);
  const body = app.slice(fnStart, fnEnd);
  assert.match(body, /\$\{canOpenTerminal \? `<button type="button" class="btn\$\{primaryCls\}" data-testid="btn-open-terminal"/);
  assert.match(body, /class="btn\$\{preferRun && !canOpenTerminal \? primaryCls : ' btn-quiet'\}" data-testid="btn-copy-cmd"/);
  assert.match(body, /const step1Label = \(\(preferRun && canOpenTerminal\) \|\| isTerminalExec\)/);
  for (const lang of ['en', 'ko']) {
    assert.ok(!wsT(lang, 'cmd.copyCmd').includes('⌘'));
    assert.ok(!wsT(lang, 'cmd.openTerminal').includes('⌘'));
  }
});

test('manual action card leads with the task and explains both buttons after a refused answer', () => {
  const model = buildDecisionModel({
    item: {
      id: 'p123aa',
      title: '[PROJ-123] 운영 로그에 노출된 비밀값을 별도 보안 건으로 추적해요',
      waiting: "공장 대기 — 받은 답 '접근이 제한된 보안 추적 공간 [이름'은(는) 공장이 할 수 없어요 [보안 건 등록은 공장 허용 쓰기 밖이고, 답에 등록할 공간 이름·링크가 없음(RUNBOOK §0·§0-3)] — 할 일: 이 건을 보안 추적 공간에 직접 등록하거나, 등록할 공간 이름·링크를 알려 주세요 · 하신 뒤 했다고 답해 주세요",
      choices: ['했어요', '아직이에요'],
      pick: null,
    },
    lang: 'ko',
  });
  assert.equal(model.kind, 'action');
  assert.equal(model.askText, '이 건을 보안 추적 공간에 직접 등록하거나, 등록할 공간 이름·링크를 알려 주세요');
  assert.match(model.askHint, /^이전 답 '접근이 제한된 보안 추적 공간 \[이름…'은\(는\) 공장이 처리하지 못했어요: 보안 건 등록은 공장 허용 쓰기 밖이고, 답에 등록할 공간 이름·링크가 없음\./);
  assert.doesNotMatch(model.askHint, /RUNBOOK/);
  assert.match(model.askHint, /'직접 답변' 칸/);
  assert.deepEqual(model.choiceButtons.map(c => [c.value, c.label]), [['했어요', '직접 했어요'], ['아직이에요', '아직 못 했어요']]);

  const terse = buildDecisionModel({
    item: { id: 'p123ab', title: 'PROJ-124 x', waiting: "공장 대기 — 받은 답 '네'은(는) 공장이 할 수 없어요 [권한이 없어요.] — 할 일: 값을 알려 주세요", choices: ['했어요', '아직이에요'] },
    lang: 'ko',
  });
  assert.match(terse.askHint, /^이전 답 '네'은\(는\) 공장이 처리하지 못했어요: 권한이 없어요\. /);
});

test('decision card filters raw machine log notes, compacts env-action cards, dedupes Why, and exposes stage progress', () => {
  const brief = [
    '# PROJ-201 채점 뒤 필기창을 열고 닫으면 답이 사라짐',
    '',
    '## At a glance',
    '- **Your call:** VPN을 audit(으)로 연결해 주세요. 카드의 [명령 실행]을 누르면 터미널이 열려요. OTP를 입력해 주세요.',
    '- **What changes:** 하려는 것(TO-BE): 채점 뒤 필기해도 답을 유지한다.',
    '- **Phase:** deliver',
    '- **Background:** 지금(AS-IS): 필기 저장이 챕터를 덮어쓴다.',
    '- **Why:** 요청: PROJ-201 채점 뒤 필기창을 열고 닫으면 답이 사라짐',
  ].join('\n');
  const model = buildDecisionModel({
    item: {
      id: 'env201',
      brief: '/tmp/ticket-PROJ-201.brief.md',
      title: 'PROJ-201 채점 뒤 필기창을 열고 닫으면 답이 사라짐',
      waiting: '공장 대기 — env-human: [2026-12-09T11:41:06+09:00 tt=0883c05b todo] 사용자 답(todo:b291d4:6849db632b) 완료 답 → sideAction 삭제',
      suggest: '조치했어요',
      exec: { argv: ['open', '-a', 'Terminal', '/tmp/audit.command'], cwd: '/tmp', why: 'VPN을 audit(으)로 연결' },
      choices: [],
    },
    art: { markdown: brief },
    ticketLabel: 'PROJ-201',
    lang: 'ko',
  });
  assert.equal(model.cardVariant, 'env');
  assert.equal(model.compactContext, true);
  assert.doesNotMatch(model.askText, /tt=0883c05b|sideAction/);
  assert.match(model.askText, /VPN을 audit\(으\)로 연결해 주세요/);
  assert.ok(model.devDetails.some(d => /sideAction 삭제/.test(d.text)));
  assert.equal(model.suggestButtonLabel, "'조치했어요' 보내기");
  assert.equal(model.actionButtonLabel, '심사계(audit) VPN 연결했어요');
  assert.ok(!model.contextFacts.some(f => f.label === '필요한 이유'));
  assert.equal(model.stageProgress?.phase, 'deliver');
  assert.deepEqual(
    model.stageProgress?.steps.map(s => [s.id, s.state]),
    [['intent', 'done'], ['plan', 'done'], ['build', 'done'], ['evidence', 'done'], ['deliver', 'current']],
  );
});

test('judge humanNeeded renders always visible outside collapsed judge-fold and verdict details', () => {
  const app = readFileSync(new URL('../todo/workspace/app.js', import.meta.url), 'utf8');
  const css = readFileSync(new URL('../todo/workspace/styles.css', import.meta.url), 'utf8');
  assert.match(app, /function judgeHumanNeededHtml\(v\)[\s\S]*?data-testid="judge-human-needed"/);
  assert.match(app, /function verdictItemHtml\(v, idx\)[\s\S]*?\$\{judgeHumanNeededHtml\(v\)\}[\s\S]*?\$\{verdictFoldHtml\(v, keepKey, \{ skipHumanNeeded: true \}\)\}/);
  assert.match(app, /function judgeFoldHtml\(item, scope\)[\s\S]*?const humanHtml = judgeHumanNeededHtml\(v\);[\s\S]*?return humanHtml \? `<div class="judge-block" data-testid="judge-block">\$\{humanHtml\}\$\{detailsHtml\}<\/div>` : detailsHtml;/);
  assert.match(app, /const hasJudgeHumanNeeded = Boolean\(judgeVerdictsForKey\(S\.feed, jKey\)\[0\]\?\.humanNeeded\);/);
  assert.match(app, /\$\{!dm\.compactContext \|\| hasJudgeHumanNeeded \? jFoldHtml : ''\}/);
  assert.match(css, /\.judge-human-needed\s*\{/);
  assert.doesNotMatch(css, /1\.5px/);
});

test('automation schedule renames jargon defaults and migrates saved legacy names', () => {
  const app = readFileSync(new URL('../todo/workspace/app.js', import.meta.url), 'utf8');
  const defs = readFileSync(new URL('../todo/workspace/defaults.js', import.meta.url), 'utf8');
  assert.match(defs, /\['worker-tick', '할 일 자동 진행'/);
  assert.match(defs, /\['ratchet', '일일 품질 기준선 점검'/);
  assert.match(defs, /\['quota', 'AI 사용량·한도 확인'/);
  assert.match(defs, /\['todo-worker', '대기 작업 실행'/);
  assert.match(app, /const LEGACY_SCHED_NAMES\s*=\s*\{[\s\S]*?'워커 틱'[\s\S]*?'일일 메트릭 래칫 점검'[\s\S]*?'구독 한도 폴링'/);
  assert.match(defs, /하루 사람 결정 수·무진전 실행 비율/);
  assert.match(app, /function ratchetTipLines\(rec\)/);
  assert.match(app, /obs\.ratchetTipHead/);
  const css = readFileSync(new URL('../todo/workspace/styles.css', import.meta.url), 'utf8');
  assert.match(css, /\.job-tip\s*\{[\s\S]*?white-space:\s*pre-line/);
});

test('a reply or choice card with no recommendation offers an AI suggestion; the answer parses into one line', () => {
  const ask = extra => buildDecisionModel({ item: { id: 'a1', title: '영어 종료일 티켓 등록', status: 'waiting', waiting: 'PROJ 버그 티켓 한 건을 등록해도 될까요?', choices: [], ...extra }, lang: 'ko' });
  assert.equal(ask({}).needsSuggestion, true);
  assert.equal(ask({ suggest: '네, 등록해 주세요' }).needsSuggestion, false);
  assert.equal(ask({ choices: ['등록', '보류'] }).needsSuggestion, true);
  assert.equal(ask({ choices: ['등록', '보류'], pick: 1 }).needsSuggestion, false);
  assert.equal(ask({ run: 'open -a Terminal /tmp/x.command' }).needsSuggestion, false);
  assert.equal(ask({ status: 'blocked' }).needsSuggestion, false);
  // A brief's AI pick on a reply card is a label with nothing to send: the card still offers the suggestion.
  const brief = { markdown: '## At a glance\n- **AI pick:** Jira에서 답하기 — factory는 답 없이 진행하지 않음\n' };
  const withPick = extra => buildDecisionModel({ item: { id: 'a2', title: 'Jira 댓글 답변 필요', status: 'waiting', waiting: 'Jira 댓글에 어떻게 답할까요?', choices: [], ...extra }, art: brief, lang: 'ko' });
  assert.equal(withPick({}).recommendation.label, 'Jira에서 답하기');
  assert.equal(withPick({}).needsSuggestion, true);
  assert.equal(withPick({ suggest: '네, 진행해 주세요' }).needsSuggestion, false);
  assert.equal(withPick({ choices: ['Jira에서 답하기', '보류'] }).needsSuggestion, false);

  const question = 'PROJ 버그 티켓 한 건을   등록해도 될까요?';
  const prompt = suggestionPrompt('ko', ['등록', '보류'], question);
  assert.ok(isSuggestionPrompt(prompt));
  assert.match(prompt, /^질문: PROJ 버그 티켓 한 건을 등록해도 될까요\?$/m);
  assert.match(prompt, /권장 답: <그대로 보낼 한 줄, 100자 이내>/);
  assert.match(prompt, /등록 \| 보류/);
  assert.ok(isSuggestionPrompt(suggestionPrompt('en')));
  assert.equal(isSuggestionPrompt('무슨 일인가요'), false);

  assert.deepEqual(parseSuggestion('**권장 답:** "네, 등록해 주세요"\n**이유:** 범위가 확인됐어요.'),
    { answer: '네, 등록해 주세요', why: '범위가 확인됐어요.', hasBlank: false });
  assert.equal(parseSuggestion('권장 답: 보안 티켓 키는 [키]입니다\n이유: 사용자만 알아요.').hasBlank, true);
  assert.equal(parseSuggestion('Reply: Approve\nWhy: tests pass').answer, 'Approve');
  assert.equal(parseSuggestion('권장 답: OOO 님께 전달해 주세요').hasBlank, true);
  assert.equal(parseSuggestion('권장 답: 등록 처리(A→S/F)로 맞춰 주세요').hasBlank, false);
  assert.equal(suggestionValue('**등록**.', ['등록', '보류']), '등록');
  assert.equal(suggestionValue('등록해 주세요', ['등록', '보류']), '');
  assert.equal(suggestionValue('네, 진행해 주세요', []), '네, 진행해 주세요');
  assert.equal(parseSuggestion('그냥 설명만 있어요'), null);

  const messages = [
    { role: 'you', text: '무슨 일인가요' }, { role: 'ai', text: '설명' },
    { role: 'you', text: prompt }, { role: 'ai', text: '권장 답: 등록\n이유: 회귀 시나리오가 준비됐어요.' },
  ];
  assert.equal(latestSuggestion(messages, question).answer, '등록');
  assert.equal(latestSuggestion(messages.slice(0, 2), question), null);
  // A new question on the same card (or another card of the ticket) does not reuse the old suggestion.
  assert.equal(latestSuggestion(messages, '수정할 저장소는 어디인가요?'), null);
  const loose = latestSuggestion([...messages.slice(0, 3), { role: 'ai', text: '정하기 어려워요.' }], question);
  assert.equal(loose.unparsed, true);
  assert.equal(loose.text, '정하기 어려워요.');

  const app = readFileSync(new URL('../todo/workspace/app.js', import.meta.url), 'utf8');
  assert.match(app, /dm\.needsSuggestion \? renderSuggestionBox\(item\)/);
  assert.match(app, /'ask-suggestion': el =>/);
  assert.match(app, /latestSuggestion\(msgs, item\.waiting\)/);
  assert.match(app, /const oneClick = Boolean\(value\) && !found\.hasBlank && !alreadySent;/);
  assert.match(app, /promptAsks\(entry\.lastAsked, item\.waiting\)/);
  assert.equal(promptAsks(prompt, question), true);
  assert.equal(promptAsks(prompt, '다른 질문'), false);
  assert.match(app, /suggestionPrompt\(L\(\), item\.choices, item\.waiting\)/);
});

test('a card says which AI answers on this computer, or why none can, before anyone clicks', () => {
  assert.deepEqual(aiLink(undefined), { state: 'checking', reason: '', names: '' });
  assert.deepEqual(aiLink({ loaded: true, engines: [{ id: 'claude', label: 'Claude' }, { id: 'codex', label: 'Codex' }] }),
    { state: 'ready', reason: '', names: 'Claude · Codex' });
  for (const off of ['config', 'missing', 'invalid']) assert.equal(aiLink({ loaded: true, engines: [], off }).reason, off);
  assert.equal(aiLink({ loaded: true, engines: [], loadError: 'HTTP 500' }).reason, 'error');
  assert.equal(aiLink({ loaded: true, engines: [] }).state, 'off');
  for (const lang of ['en', 'ko']) for (const key of ['ai.checking', 'ai.ready', 'ai.off.config', 'ai.off.missing', 'ai.off.invalid', 'ai.off.error', 'ai.recheck', 'inbox.suggest.off', 'inbox.suggest.offHelp'])
    assert.notEqual(wsT(lang, key), key, `${lang} ${key}`);

  const app = readFileSync(new URL('../todo/workspace/app.js', import.meta.url), 'utf8');
  // No question goes to a program this computer does not have (it used to fall back to claude).
  assert.doesNotMatch(app, /entry\.engines\?\.\[0\]\?\.id \|\| 'claude'/);
  assert.match(app, /if \(aiLink\(entry\)\.state !== 'ready'\) \{ renderInbox\(\); return false; \}/);
  // A question typed while the check runs waits for it; a failed recheck drops what the last check said.
  assert.match(app, /if \(entry\.loading && entry\.pending\) return entry\.pending;/);
  assert.match(app, /entry\.off = '';\s*entry\.offDetail = '';\s*entry\.loadError = err\.message;/);
  assert.match(app, /if \(await askAi\(it, text\) === false\)/);
  assert.match(app, /const box = S\.inbox\.id === it\.id \? \$\('#inbox-ask-input'\) : null;/);
  assert.match(app, /S\.carriedDrafts\.askById\.set\(it\.id, text\);\s*tellUnsent\(\);/);
  assert.match(app, /if \(off\) \{\s*return `<div class="pick" data-testid="suggestion-box">\s*<p class="pick-kicker">\$\{h\(tr\('inbox\.suggest\.off'\)\)\}/);
  assert.match(app, /'ai-recheck': el =>/);
  assert.match(app, /aiLink\(S\.asks\.get\(it\.id\)\)\.state === 'off'\) return;/);
});

test('judge outcomeAlert, feed system flags, and health warn tone are normalized and wired', () => {
  const jAlert = normalizeFeedJudge({ judge: { mode: 'on', accuracy: { decided: 3, agree: 3, minDecided: 10, outcomeAlert: true } } });
  assert.equal(jAlert.accuracy.outcomeAlert, true);
  const jOk = normalizeFeedJudge({ judge: { mode: 'on', accuracy: { decided: 3, agree: 3, minDecided: 10 } } });
  assert.equal(jOk.accuracy.outcomeAlert, false);

  assert.deepEqual(normalizeFeedFlags(null), []);
  const flags = normalizeFeedFlags({
    system: {
      flags: [
        {
          id: 'auto-triage',
          label: 'Comment triage',
          value: 'enforce',
          description: 'Skip informational noise automatically.',
          options: [{ id: 'shadow', label: 'Shadow' }, { id: 'enforce', label: 'Enforce' }],
        },
        { id: '../bad', label: 'Bad', value: 'on', options: [{ id: 'on', label: 'On' }, { id: 'off', label: 'Off' }] },
        { id: 'single-opt', label: 'One', value: 'on', options: [{ id: 'on', label: 'On' }] },
      ],
    },
  });
  assert.equal(flags.length, 1);
  assert.equal(flags[0].id, 'auto-triage');
  assert.equal(flags[0].value, 'enforce');
  assert.deepEqual(flags[0].options.map(o => o.id), ['shadow', 'enforce']);
  assert.equal(formatFactoryFlagCommand('auto-triage', 'enforce'), 'flag auto-triage=enforce');
  assert.equal(formatFactoryFlagCommand('../bad', 'on'), '');
  assert.equal(formatFactoryFlagCommand('auto-triage', 'on; rm -rf'), '');

  const app = readFileSync(new URL('../todo/workspace/app.js', import.meta.url), 'utf8');
  assert.match(app, /data-testid="judge-outcome-alert"/);
  assert.match(app, /function factoryFlagsSettingsHtml\(\)/);
  assert.match(app, /'factory-flag-set': async el =>/);
  assert.match(app, /r\.level === 'warn' \? 'tone-warn'/);
  const css = readFileSync(new URL('../todo/workspace/styles.css', import.meta.url), 'utf8');
  assert.match(css, /--warn:\s*light-dark\(/);
});

test('placeholder/meta-instruction reply guard, repeat-reply loop detector, and flags shortcut', () => {
  assert.equal(hasReplyPlaceholder('[실제 이슈 키]'), true);
  assert.equal(hasReplyPlaceholder('기존 제한 티켓을 사용합니다. 이 문장을 해당 화면에서 복사한 실제 이슈 키로 바꿔 주세요.'), true);
  assert.equal(hasReplyPlaceholder('실제 이슈 키만 답변에 붙여 주세요.'), true);
  assert.equal(hasReplyPlaceholder('Replace this sentence with the actual ticket key.'), true);
  assert.equal(hasReplyPlaceholder('진행해 주세요'), false);
  assert.equal(hasReplyPlaceholder('Approve'), false);

  assert.equal(
    parseSuggestion('권장 답: 이 문장을 실제 이슈 키로 바꿔 주세요.\n이유: 사람만 알아요.').hasBlank,
    true,
  );

  const stuckSame = analyzeReplyLoop({
    status: 'waiting',
    waiting: 'Confirm ticket creation?',
    events: [
      { who: 'human', what: 'reply — Approve ticket creation.' },
      { who: 'agent', what: 'read replies' },
      { who: 'agent', what: 'Recorded reply as note; still awaiting chat approval.' },
      { who: 'human', what: 'reply —   approve ticket creation. ' },
      { who: 'agent', what: 'read replies' },
      { who: 'agent', what: 'Needs explicit approval in chat before filing.' },
    ],
  });
  assert.equal(stuckSame.stuck, true);
  assert.equal(stuckSame.sameReplyCount, 2);
  assert.equal(stuckSame.latestAgentNote, 'Needs explicit approval in chat before filing.');

  const stuckMany = analyzeReplyLoop({
    status: 'waiting',
    waiting: 'Need key',
    events: [
      { who: 'human', what: 'reply — first' },
      { who: 'human', what: 'reply — second' },
      { who: 'human', what: 'reply — third' },
      { who: 'agent', what: 'Still missing the actual key.' },
    ],
  });
  assert.equal(stuckMany.stuck, true);
  assert.equal(stuckMany.totalReplies, 3);

  const resetCycle = analyzeReplyLoop({
    status: 'waiting',
    waiting: 'Next step?',
    events: [
      { who: 'human', what: 'reply — Approve' },
      { who: 'human', what: 'reply — Approve' },
      { who: 'agent', what: 'resumed — unblocked' },
      { who: 'human', what: 'reply — Approve' },
    ],
  });
  assert.equal(resetCycle.stuck, false);
  assert.equal(resetCycle.sameReplyCount, 1);

  const doneItem = analyzeReplyLoop({
    done: true,
    status: 'done',
    events: [
      { who: 'human', what: 'reply — Approve' },
      { who: 'human', what: 'reply — Approve' },
    ],
  });
  assert.equal(doneItem.stuck, false);

  const app = readFileSync(new URL('../todo/workspace/app.js', import.meta.url), 'utf8');
  assert.match(app, /data-testid="reply-loop-warn"/);
  assert.match(app, /data-testid="suggestion-already-sent"/);
  assert.match(app, /data-testid="reply-placeholder-warn"/);
  assert.match(app, /'flags-open': \(\) =>/);
  const css = readFileSync(new URL('../todo/workspace/styles.css', import.meta.url), 'utf8');
  assert.match(css, /\.loop-warn\s*\{/);
});

test('an unrepresented factory setting can never appear in sync', () => {
  const extra = { ...DEFAULT_JUDGE_POLICY, autoFactoryFix: true };
  assert.equal(judgePoliciesMatch(DEFAULT_JUDGE_POLICY, normalizeFeedJudge({ judge: { policy: extra } }).policy), false);
  assert.equal(formatJudgePolicyCommand({ ...DEFAULT_JUDGE_POLICY, lowRiskChoices: false }, DEFAULT_JUDGE_POLICY),
    'policy lowRiskChoices=off');
});

test('the theme saved for first paint matches the workspace and native UI scheme', async () => {
  const {runInNewContext} = await import('node:vm');
  const boot = readFileSync(new URL('../todo/workspace/boot.js',import.meta.url),'utf8');
  const choices = {bone:'light', obsidian:'dark', cyberpunk:'dark', system:'light dark'};
  assert.deepEqual(PREF_CHOICES.theme, Object.keys(choices));
  for (const theme of [...Object.keys(choices), 'unknown']) {
    const root = {dataset:{}};
    let scheme;
    const document = {documentElement:root, querySelector:()=>({setAttribute:(_,v)=>{scheme=v;}})};
    runInNewContext(boot, {document, location:{search:'?window=settings'}, URLSearchParams,
      localStorage:{getItem:()=>JSON.stringify({theme})}});
    const expected = theme === 'unknown' ? 'bone' : theme;
    assert.equal(root.dataset.theme,expected);
    assert.equal(scheme,choices[expected]);
    assert.equal(root.dataset.window,'settings');
    for (const lang of ['ko','en']) assert.ok(DICT_KEYS[lang].includes('set.theme.'+expected));
  }
});
