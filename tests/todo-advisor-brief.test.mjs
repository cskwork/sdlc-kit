// Proactive advisor briefs: schedule math, advisor JSON parsing, state ops, confined evidence reads, read-only scans and
// follow-ups through fake CLIs, and Node/Rust HTTP parity for /api/advisor-briefs.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as brief from '../todo/advisor-brief.mjs';
import * as core from '../todo/core.mjs';
import { startWeb as startNodeWeb } from '../todo/web.mjs';
import { rustServer, startRustWeb } from './rust-server.mjs';

const startWeb = rustServer ? startRustWeb : startNodeWeb;
const posix = { skip: process.platform === 'win32' && 'fake CLI scripts use POSIX shebangs' };
const scratch = t => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'sdlc-advisor-brief-')));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
};
const writeScript = (dir, name, body) => {
  mkdirSync(dir, { recursive: true });
  const file = join(dir, process.platform === 'win32' ? `${name}.exe` : name);
  writeFileSync(file, `#!${process.execPath}\n${body}`, { mode: 0o755 });
};

// The fake answers by mode and advisor: @ceo advises (fenced JSON), @pm stays silent, @qa answers malformed text.
const fakeClaude = `const fs = require('node:fs');
const input = fs.readFileSync(0, 'utf8');
const args = process.argv.slice(2);
fs.appendFileSync(process.env.CHAT_LOG, JSON.stringify({ name: 'claude', args, input }) + '\\n');
const say = v => process.stdout.write(JSON.stringify(v) + '\\n');
const system = args[args.indexOf('--append-system-prompt') + 1] || '';
say({ type: 'system', subtype: 'init', tools: ['Read', 'Grep', 'Glob'], mcp_servers: [] });
say({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 'r1', name: 'Read', input: { file_path: process.env.BRIEF_FILE } }] } });
say({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'r1' }] } });
let result;
if (system.includes('follow-up question')) result = '후속 답변이에요: 테스트를 먼저 추가하세요.';
else if (system.includes('(@ceo)')) {
  const advice = { hasAdvice: true, priority: 'urgent', category: '우선순위', project: 'example-repo', ticketKey: 'PROJ-123', ticketTitle: 'Sample item',
    headline: process.env.BRIEF_VARIANT === '2' ? '배포 전에 롤백 경로를 정하세요' : '결제 재시도 로직에 테스트가 없어요',
    tldr: '재시도 경로가 검증되지 않았어요.', whyNow: 'run-' + (process.env.BRIEF_RUN || '1'),
    evidence: [{ kind: 'code', label: 'app.js', path: process.env.BRIEF_FILE, line: 20, hl: [20, 21], snippet: 'line 20' }],
    recommendations: ['재시도 테스트 추가', 'run-' + (process.env.BRIEF_RUN || '1')], beforeAfter: { before: '없음', after: '테스트 3개' } };
  if (process.env.BRIEF_VARIANT === 'factory') {
    advice.evidence = [{ kind: 'factory', path: 'todo-feed.json', snippet: input.split('\\n').find(line => line.startsWith('Ratchet regressions')) }];
  }
  result = '검토 결과예요.\\n\`\`\`json\\n' + JSON.stringify(advice) + '\\n\`\`\`';
} else if (system.includes('(@pm)')) result = JSON.stringify({ hasAdvice: false, silentNote: '지금은 조용히 있을게요.' });
else result = '이건 JSON이 아니에요';
say({ type: 'result', result });`;

const ADVISORS = [
  { id: 'ceo', name: '총괄 CEO', handle: '@ceo', model: 'Claude Opus 5.5', effort: 'high', specialty: '우선순위' },
  { id: 'pm', name: '기획 PM', handle: '@pm', model: 'Claude Opus 5.5', effort: 'medium', specialty: '요구사항' },
  { id: 'qa', name: 'QA', handle: '@qa', model: 'Claude Opus 5.5', effort: 'medium', specialty: '품질' },
];

const savedEnv = Object.fromEntries(['PATH', 'CHAT_LOG', 'BRIEF_FILE', 'BRIEF_VARIANT', 'BRIEF_RUN', 'BRIEF_PROJECT', 'SDLC_TODO_AGENT', 'SDLC_TODO_WORKSPACE', 'SDLC_TODO_NO_AUTO_ADVISOR', 'SDLC_TODO_FEED', 'CLAUDECODE'].map(k => [k, process.env[k]]));
test.afterEach(() => {
  for (const [k, v] of Object.entries(savedEnv)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
});

function setupEnv(t) {
  const root = scratch(t), bin = join(root, 'bin'), project = join(root, 'example-repo'), listDir = join(root, 'list');
  const file = join(listDir, 'todo.md'), log = join(root, 'calls.log'), source = join(project, 'src', 'app.js');
  mkdirSync(join(project, 'src'), { recursive: true });
  mkdirSync(join(project, '.sdlc', 'memory'), { recursive: true });
  mkdirSync(join(project, 'docs', 'adr'), { recursive: true });
  mkdirSync(listDir, { recursive: true });
  writeFileSync(source, Array.from({ length: 40 }, (_, i) => `const line${i + 1} = ${i + 1};`).join('\n') + '\n');
  writeFileSync(join(project, '.env'), 'TOKEN=do-not-leak\n');
  writeFileSync(join(root, 'outside.txt'), 'outside secret\n');
  writeFileSync(join(project, '.sdlc', 'memory', 'INDEX.md'), '# Memory\n- payment retry decided\n');
  writeFileSync(join(project, 'GLOSSARY.md'), '# Glossary\nRetry: a second attempt\n');
  writeFileSync(join(project, 'docs', 'adr', '0001-retry.md'), '# ADR 1: Retry policy\n');
  writeFileSync(file, `## Open\n\n- [ ] Sample item\n  - project: ${project}\n\n## Done\n\n`);
  writeFileSync(join(listDir, 'todo-agent.json'), JSON.stringify({ ask: { engines: [{ id: 'claude', model: 'claude-opus-5-5', effort: 'medium' }], read: [project], deny: ['**/secret*.yml'] } }));
  writeScript(bin, 'claude', fakeClaude);
  process.env.PATH = [bin, dirname(process.execPath), ...(process.platform === 'win32' ? [] : ['/usr/bin', '/bin'])].join(delimiter);
  process.env.CHAT_LOG = log;
  process.env.BRIEF_FILE = source;
  process.env.SDLC_TODO_NO_AUTO_ADVISOR = '1';
  delete process.env.BRIEF_VARIANT;
  delete process.env.BRIEF_RUN;
  delete process.env.SDLC_TODO_AGENT;
  delete process.env.SDLC_TODO_WORKSPACE;
  delete process.env.SDLC_TODO_FEED;
  process.env.CLAUDECODE = '1';
  return {
    root, bin, project, file, listDir, source,
    calls: () => (existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').map(l => JSON.parse(l)) : []),
  };
}

function seedAdvice(env, evidence) {
  const dir = brief.advisorBriefDir(env.file);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'briefs.json'), JSON.stringify({
    version: 1,
    advices: [{ id: 'adv-1', advisorId: 'ceo', priority: 'fyi', headline: 'h', status: 'unread', fresh: true, evidence, followUps: [] }],
  }));
}

const after = (args, flag) => args[args.indexOf(flag) + 1];
const local = (y, mo, d, h, mi = 0) => new Date(y, mo - 1, d, h, mi);

test('isScheduleDue and nextScheduledRun follow weekday, every4h, morning and manual slots', () => {
  const monday = local(2026, 12, 7, 10);
  assert.equal(monday.getDay(), 1);
  const weekday = { schedule: 'weekday' };
  assert.equal(brief.isScheduleDue(weekday, { at: '' }, monday), true);
  assert.equal(brief.isScheduleDue(weekday, { at: local(2026, 12, 7, 9, 30).toISOString() }, monday), false);
  assert.equal(brief.isScheduleDue(weekday, { at: local(2026, 12, 7, 9, 30).toISOString() }, local(2026, 12, 7, 14, 5)), true);
  assert.equal(brief.nextScheduledRun(weekday, { at: local(2026, 12, 7, 9, 30).toISOString() }, monday), local(2026, 12, 7, 14).toISOString());
  // Saturday after Friday's 14:00 scan: nothing until Monday 09:00.
  const saturday = local(2026, 12, 12, 10);
  assert.equal(saturday.getDay(), 6);
  const friday = { at: local(2026, 12, 11, 14, 30).toISOString() };
  assert.equal(brief.isScheduleDue(weekday, friday, saturday), false);
  assert.equal(brief.nextScheduledRun(weekday, friday, saturday), local(2026, 12, 14, 9).toISOString());
  // Friday's 14:00 slot was missed (last scan 09:30): the weekend still never scans; Monday 09:00 does.
  const missedFriday = { at: local(2026, 12, 11, 9, 30).toISOString() };
  const sunday = local(2026, 12, 13, 18);
  assert.equal(sunday.getDay(), 0);
  assert.equal(brief.isScheduleDue(weekday, missedFriday, saturday), false, 'no weekday scan on Saturday');
  assert.equal(brief.isScheduleDue(weekday, missedFriday, sunday), false, 'no weekday scan on Sunday');
  assert.equal(brief.isScheduleDue(weekday, { at: '' }, sunday), false, 'not even the first scan');
  assert.equal(brief.nextScheduledRun(weekday, missedFriday, sunday), local(2026, 12, 14, 9).toISOString());
  assert.equal(brief.isScheduleDue(weekday, missedFriday, local(2026, 12, 14, 9, 1)), true);

  const every4h = { schedule: 'every4h' };
  assert.equal(brief.isScheduleDue(every4h, { at: '' }, monday), true);
  assert.equal(brief.isScheduleDue(every4h, { at: new Date(monday - 3 * 3600e3).toISOString() }, monday), false);
  assert.equal(brief.isScheduleDue(every4h, { at: new Date(monday - 4 * 3600e3).toISOString() }, monday), true);
  assert.equal(brief.nextScheduledRun(every4h, { at: new Date(monday - 3 * 3600e3).toISOString() }, monday), new Date(monday.getTime() + 3600e3).toISOString());

  const morning = { schedule: 'morning' };
  const yesterday = { at: local(2026, 12, 6, 8, 31).toISOString() };
  assert.equal(brief.isScheduleDue(morning, yesterday, local(2026, 12, 7, 8)), false);
  assert.equal(brief.isScheduleDue(morning, yesterday, local(2026, 12, 7, 8, 31)), true);
  assert.equal(brief.nextScheduledRun(morning, yesterday, local(2026, 12, 7, 8)), local(2026, 12, 7, 8, 30).toISOString());

  assert.equal(brief.isScheduleDue({ schedule: 'manual' }, { at: '' }, monday), false);
  assert.equal(brief.nextScheduledRun({ schedule: 'manual' }, { at: '' }, monday), '');
});

test('parseAdvisorJson reads plain, fenced and silent answers and rejects malformed ones', () => {
  const plain = brief.parseAdvisorJson(JSON.stringify({ hasAdvice: true, priority: 'urgent', headline: '헤드라인', evidence: [{ kind: 'code', path: '/x.js', line: 3 }], recommendations: ['a'] }));
  assert.equal(plain.hasAdvice, true);
  assert.equal(plain.priority, 'urgent');
  assert.deepEqual(plain.evidence[0].hl, [3]);
  assert.equal(plain.beforeAfter, null);

  const fenced = brief.parseAdvisorJson('먼저 살펴봤어요.\n```json\n{"hasAdvice": true, "priority": "weird", "headline": "A {brace} \\"q\\"", "beforeAfter": {"before": "b", "after": "a"}}\n```');
  assert.equal(fenced.headline, 'A {brace} "q"');
  assert.equal(fenced.priority, 'suggestion');
  assert.deepEqual(fenced.beforeAfter, { before: 'b', after: 'a' });

  const prefixed = brief.parseAdvisorJson('Result: {"hasAdvice": false, "silentNote": "조용"} done');
  assert.deepEqual(prefixed, { hasAdvice: false, silentNote: '조용' });

  assert.equal(brief.parseAdvisorJson('not json at all'), null);
  assert.equal(brief.parseAdvisorJson('{"hasAdvice": true}'), null, 'advice needs a headline');
  assert.equal(brief.parseAdvisorJson('{"foo": 1}'), null);
  assert.equal(brief.parseAdvisorJson(''), null);
});

test('show, updateConfig and updateAdvice keep private atomic state beside todo.md', t => {
  const env = setupEnv(t);
  const first = brief.show(env.file);
  assert.equal(first.config.enabled, false);
  assert.equal(first.config.schedule, 'weekday');
  assert.deepEqual(first.config.selectedAdvisors, ['ceo', 'pm', 'design', 'it', 'qa', 'finops']);
  assert.equal(first.nextRunAt, '');
  assert.equal(first.busy, false);
  assert.deepEqual(first.projects, [{ name: 'example-repo', path: env.project }]);
  assert.equal(first.engines[0].id, 'claude');
  assert.equal(existsSync(join(env.listDir, 'todo-advisors')), false, 'show writes nothing');

  assert.throws(() => brief.updateConfig(env.file, { schedule: 'hourly' }), err => err.status === 400);
  assert.throws(() => brief.updateConfig(env.file, { enabled: 'yes' }), err => err.status === 400);
  assert.throws(() => brief.updateConfig(env.file, { selectedAdvisors: ['../x'] }), err => err.status === 400);
  const next = brief.updateConfig(env.file, { enabled: true, schedule: 'every4h', sources: { tickets: false }, enabledProjects: ['example-repo'] });
  assert.equal(next.config.enabled, true);
  assert.deepEqual(next.config.sources, { knowledge: true, tickets: false, projects: true, factory: true });
  assert.throws(() => brief.updateConfig(env.file, { sources: { factory: 'yes' } }), /invalid sources.factory/);
  assert.ok(next.nextRunAt, 'enabled schedule has a next run');
  const dir = join(env.listDir, 'todo-advisors');
  assert.equal(existsSync(dir), true, 'todo-advisors dir sits beside todo.md');
  assert.equal(existsSync(join(dir, 'briefs.json')), true, 'briefs.json sits inside todo-advisors');
  if (process.platform !== 'win32') {
    assert.equal(statSync(dir).mode & 0o777, 0o700);
    assert.equal(statSync(join(dir, 'briefs.json')).mode & 0o777, 0o600);
  }
  assert.equal(brief.updateConfig(env.file, { schedule: 'manual' }).nextRunAt, '');

  seedAdvice(env, []);
  assert.throws(() => brief.updateAdvice(env.file, { id: 'missing', op: 'read' }), err => err.status === 404);
  assert.throws(() => brief.updateAdvice(env.file, { id: 'adv-1', op: 'explode' }), err => err.status === 400);
  assert.equal(brief.updateAdvice(env.file, { id: 'adv-1', op: 'read' }).advice.status, 'read');
  assert.equal(brief.updateAdvice(env.file, { id: 'adv-1', op: 'snooze' }).advice.status, 'snoozed');
  const marked = brief.updateAdvice(env.file, { id: 'adv-1', op: 'markTodo', todoItemId: 'sample-item' });
  assert.equal(marked.advice.status, 'addedToTodo');
  assert.equal(marked.advice.todoItemId, 'sample-item');
  assert.equal(brief.updateAdvice(env.file, { id: 'adv-1', op: 'resolve' }).advice.status, 'resolved');
  const reopened = brief.updateAdvice(env.file, { id: 'adv-1', op: 'reopen' });
  assert.equal(reopened.advice.status, 'read');
  assert.equal(reopened.advices, undefined, 'an update answers with the changed advice only');
});

test('update replies stay small and the stored state stays far below the 4 MiB output cap', t => {
  const env = setupEnv(t);
  const dir = brief.advisorBriefDir(env.file);
  mkdirSync(dir, { recursive: true });
  const big = 'x'.repeat(40 * 1024);
  writeFileSync(join(dir, 'briefs.json'), JSON.stringify({
    version: 1,
    advices: Array.from({ length: 60 }, (_, i) => ({ id: `adv-${i}`, advisorId: 'ceo', headline: `h${i}`, status: 'unread', evidence: [], followUps: [{ id: `f${i}`, at: '2026-12-01', a: big }] })),
  }));
  const reply = brief.updateAdvice(env.file, { id: 'adv-0', op: 'read' });
  assert.ok(Buffer.byteLength(JSON.stringify(reply)) < 64 * 1024, 'one advice, not the list');
  assert.ok(statSync(join(dir, 'briefs.json')).size <= brief.STATE_BYTES_MAX + 1);
  assert.ok(Buffer.byteLength(JSON.stringify(brief.show(env.file))) < 2 * 1024 * 1024, 'show stays far below 4 MiB');
});

test('readEvidence shows real lines inside read roots and never leaks denied or outside files', t => {
  const env = setupEnv(t);
  seedAdvice(env, [
    { kind: 'code', label: 'app', path: env.source, line: 20, hl: [20], snippet: 'stored' },
    { kind: 'code', label: 'up', path: join(env.project, '..', 'outside.txt'), line: 1, snippet: 'stored-outside' },
    { kind: 'code', label: 'env', path: join(env.project, '.env'), line: 1, snippet: 'stored-env' },
    { kind: 'code', label: 'rel', path: 'src/app.js', line: 2, snippet: '' },
    { kind: 'memory', label: 'none', path: '', line: 0, snippet: 'only stored' },
  ]);
  const ok = brief.readEvidence(env.file, { id: 'adv-1', index: 0 }).evidence;
  assert.equal(ok.snippet, 'stored');
  assert.equal(ok.source.start, 8);
  assert.equal(ok.source.end, 32);
  assert.deepEqual(ok.source.lines.find(l => l.n === 20), { n: 20, text: 'const line20 = 20;', hl: true });

  const outside = brief.readEvidence(env.file, { id: 'adv-1', index: 1 }).evidence;
  assert.equal(outside.source, null);
  assert.equal(outside.sourceError, 'outside');
  assert.equal(outside.snippet, 'stored-outside');

  const denied = brief.readEvidence(env.file, { id: 'adv-1', index: 2 }).evidence;
  assert.equal(denied.source, null);
  assert.equal(denied.sourceError, 'denied');
  assert.ok(!JSON.stringify(denied).includes('do-not-leak'));

  const rel = brief.readEvidence(env.file, { id: 'adv-1', index: 3 }).evidence;
  assert.equal(rel.source.start, 1);
  assert.equal(rel.source.lines[1].hl, true);

  assert.equal(brief.readEvidence(env.file, { id: 'adv-1', index: 4 }).evidence.sourceError, 'no-path');
  assert.throws(() => brief.readEvidence(env.file, { id: 'adv-1', index: 9 }), err => err.status === 404);
  assert.throws(() => brief.readEvidence(env.file, { id: 'nope', index: 0 }), err => err.status === 404);
  assert.throws(() => brief.readEvidence(env.file, { id: 'adv-1', index: -1 }), err => err.status === 400);
});

test('runScan uses read-only CLIs, records silent and failed advisors, dedupes and rotates fresh', posix, async t => {
  const env = setupEnv(t);
  const events = [];
  const out = await brief.runScan(env.file, { advisors: ADVISORS, lang: 'ko' }, ev => events.push(ev));

  const calls = env.calls();
  assert.equal(calls.length, 3);
  for (const call of calls) {
    assert.equal(after(call.args, '--tools'), 'Read,Grep,Glob');
    assert.ok(call.args.includes('--restricted') && call.args.includes('--safe-mode'));
    const deny = JSON.parse(after(call.args, '--settings')).permissions.deny;
    assert.ok(deny.includes('Read(**/todo-advisors/**)'));
    assert.ok(deny.includes('Read(**/todo-advisor-chat/**)'));
    assert.ok(deny.includes('Read(**/secret*.yml)'));
    assert.equal(after(call.args, '--add-dir'), env.project);
    assert.match(call.input, /<tickets>[\s\S]*Sample item[\s\S]*<\/tickets>/);
    assert.match(call.input, /<knowledge>[\s\S]*payment retry decided[\s\S]*0001-retry\.md — ADR 1: Retry policy[\s\S]*<\/knowledge>/);
  }

  assert.deepEqual(events[0], { started: { total: 3, advisorIds: ['ceo', 'pm', 'qa'] } });
  assert.ok(events.some(e => e.advisorStart?.advisorId === 'ceo' && e.advisorStart.engine === 'claude'));
  assert.ok(events.some(e => e.step?.kind === 'read' && e.step.name === 'app.js'));
  assert.ok(events.some(e => e.silent?.advisorId === 'pm'));
  assert.ok(events.some(e => e.advisorError?.advisorId === 'qa' && e.advisorError.code === 'format'));

  assert.equal(out.advices.length, 1, 'silent and failed advisors add no advice');
  const [advice] = out.advices;
  assert.equal(advice.advisorId, 'ceo');
  assert.equal(advice.priority, 'urgent');
  assert.equal(advice.ticketKey, 'PROJ-123');
  assert.equal(advice.status, 'unread');
  assert.equal(advice.fresh, true);
  assert.equal(advice.engine, 'claude');
  assert.deepEqual(advice.followUps, []);
  assert.equal(out.lastScan.trigger, 'manual');
  assert.deepEqual(out.lastScan.checked, ['ceo', 'pm', 'qa']);
  assert.deepEqual(out.lastScan.advised, ['ceo']);
  assert.deepEqual(out.lastScan.silent, [{ advisorId: 'pm', note: '지금은 조용히 있을게요.' }]);
  assert.equal(out.lastScan.failed[0].advisorId, 'qa');
  assert.equal(out.lastScan.sourcesUsed.tickets, 1);
  assert.equal(out.lastScan.sourcesUsed.knowledge, 3);
  assert.deepEqual(out.lastScan.sourcesUsed.projects, ['example-repo']);
  assert.equal(out.busy, false);

  // Same headline again: refreshed in place, not duplicated, and no longer new.
  process.env.BRIEF_RUN = '2';
  const again = await brief.runScan(env.file, { advisors: [ADVISORS[0]] });
  assert.equal(again.advices.length, 1);
  assert.equal(again.advices[0].id, advice.id);
  assert.equal(again.advices[0].fresh, false);
  assert.equal(again.advices[0].whyNow, 'run-2');
  assert.equal(again.advices[0].scanAt, again.lastScan.at);

  // A new headline is inserted first and fresh; older ones rotate out of fresh.
  process.env.BRIEF_VARIANT = '2';
  const third = await brief.runScan(env.file, { advisors: [ADVISORS[0]] });
  assert.equal(third.advices.length, 2);
  assert.equal(third.advices[0].headline, '배포 전에 롤백 경로를 정하세요');
  assert.equal(third.advices[0].fresh, true);
  assert.equal(third.advices[1].fresh, false);

  // Custom mode without a workspace roster uses the built-in advisors filtered by the selection.
  brief.updateConfig(env.file, { advisorMode: 'custom', selectedAdvisors: ['pm', 'qa'] });
  const custom = await brief.runScan(env.file, {});
  assert.deepEqual(custom.lastScan.checked, ['pm', 'qa']);
});

test('factory telemetry uses the published feed, keeps signal and redacts private fields', posix, async t => {
  const env = setupEnv(t);
  const feed = join(env.listDir, 'todo-feed.json');
  const briefFile = join(brief.advisorBriefDir(env.file), 'briefs.json');
  mkdirSync(dirname(briefFile));
  writeFileSync(briefFile, JSON.stringify({ version: 1, config: { sources: { knowledge: false, projects: false } } }));
  assert.equal(brief.loadState(env.file).config.sources.factory, true, 'an older config uses the new default');
  const missing = await brief.runScan(env.file, { advisors: [ADVISORS[1]] });
  assert.equal(missing.lastScan.sourcesUsed.factory, false);
  assert.doesNotMatch(env.calls().at(-1).input, /factory_telemetry/);

  writeFileSync(feed, JSON.stringify({
    version: 1,
    generatedAt: '2026-12-08T12:00:00+09:00',
    runs: [{ startedAt: '2026-12-08T09:00:00+09:00', costUsd: 1.25 }, { startedAt: '2026-12-08T10:00:00+09:00', costUsd: null }],
    health: [
      { title: 'Ratchets', rows: [
        { label: 'Unclosed deliver slugs', value: '9 / 8', level: 'bad' },
        { label: 'Failed runs', value: '1 / 4', level: 'ok' },
      ] },
      { title: 'Monitoring', rows: [
        { label: 'Intake', value: 'Unavailable · ignored detail', level: 'bad' },
        { label: '/outside/private-feed', level: 'bad' },
      ] },
      { title: 'Lessons', rows: [
        { label: 'Verification failure', value: '9' }, { label: 'Open fixes', value: '2' },
        { label: 'Worker failure', value: '1' },
      ] },
      { title: "Today's inference", rows: [
        { label: 'Known cost', value: '$1.25' }, { label: 'Unknown-cost units', value: '2', level: 'warn' },
        { label: 'Judge cost', value: '$0.01' },
      ] },
      { title: "Today's runs", rows: [{ label: 'Work units', value: '2' }] },
    ],
    judge: {
      mode: 'shadow', accuracy: { rate: 0.75, decided: 4 }, stats: { escalated: 2, applied: 1 },
      recent: [{ decision: 'escalate', kind: 'human-risk', key: 'PROJ-123', why: 'private@example.test' }],
    },
    fixes: [{ class: 'worker-failure', cause: 'stale-lock', count: 4 }, { class: 'ghp_demoSecretValue', count: 99 }],
    jobs: { 'prod-scout': { status: 'fail', summary: 'not for the prompt' } },
    discoveries: { mode: 'on', cap: { dailyUsed: 1, daily: 3 }, recent: [{ title: 'leave out private details' }] },
  }));
  writeFileSync(briefFile, JSON.stringify({ version: 1, config: { sources: { knowledge: false, projects: false, tickets: false } } }));
  assert.equal(brief.loadState(env.file).config.sources.factory, false, 'preserves an explicit opt-out of every legacy source');
  const optedOut = await brief.runScan(env.file, { advisors: [ADVISORS[0]] });
  assert.equal(optedOut.lastScan.sourcesUsed.factory, false);
  assert.doesNotMatch(env.calls().at(-1).input, /factory_telemetry/);

  brief.updateConfig(env.file, { sources: { factory: true } });
  process.env.BRIEF_VARIANT = 'factory';
  const design = { ...ADVISORS[1], id: 'design', handle: '@design' };
  const out = await brief.runScan(env.file, { advisors: [ADVISORS[0], design] });
  assert.deepEqual(out.lastScan.sourcesUsed, { knowledge: 0, tickets: 0, projects: [], factory: true });
  const calls = env.calls().slice(-2);
  const digest = brief.readFactoryTelemetry(env.file);
  assert.ok(calls.find(call => after(call.args, '--append-system-prompt').includes('(@ceo)')).input.includes(digest));
  assert.doesNotMatch(calls.find(call => after(call.args, '--append-system-prompt').includes('(@design)')).input, /factory_telemetry/);
  for (const signal of [
    'Unclosed deliver slugs 9 / 8', 'Unclosed delivery slugs: 9', 'Judge mode: shadow', 'rate=0.75', 'escalated=2', 'escalations: 1 (human-risk)',
    "Today's known cost: $1.25", "Today's judge cost: $0.01", 'Unknown-cost units: 2', 'Intake (bad)',
    'work units (known / unknown cost): 1 / 1',
    'Verification failure (9)', 'worker-failure / stale-lock (4)', 'Failing jobs: prod-scout', 'discoveries=1', 'dailyUsed=1',
  ]) assert.ok(digest.includes(signal), signal);
  assert.doesNotMatch(digest, /Failed runs|Worker failure|ignored detail|private|ghp_|PROJ-123|not for the prompt/);

  assert.equal(out.advices.length, 1);
  const [evidence] = out.advices[0].evidence;
  assert.equal(evidence.kind, 'factory');
  assert.equal(evidence.path, 'todo-feed.json');
  assert.equal(evidence.resolvedPath, undefined);
  assert.equal(brief.isGrounded({ evidence: [{ ...evidence, snippet: 'invented' }] }, { factory: digest }), false);
  const detail = brief.readEvidence(env.file, { id: out.advices[0].id, index: 0 }).evidence;
  assert.deepEqual(detail.source.lines, [{ n: evidence.line, text: evidence.snippet }]);

  brief.updateConfig(env.file, { sources: { factory: false } });
  const disabled = await brief.runScan(env.file, { advisors: [ADVISORS[1]] });
  assert.equal(disabled.lastScan.sourcesUsed.factory, false);
  assert.doesNotMatch(env.calls().at(-1).input, /factory_telemetry/);
});

test('factory telemetry caps whole UTF-8 lines and handles explicit, environment and invalid feeds', t => {
  const env = setupEnv(t);
  const feed = join(env.listDir, 'todo-feed.json'), override = join(env.root, 'override.json');
  const fixture = {
    ratchet: { regressions: [{ metric: '미해결 배포', current: 9, ceiling: 8 }] },
    usage: { known: 7, unknown: 2, todayCostUsd: 1.5 },
    unclosedSlugs: ['never-print-this-slug'],
    monitoring: { sources: { upstream: { status: 'degraded' } } },
  };
  writeFileSync(feed, JSON.stringify(fixture));
  const original = brief.readFactoryTelemetry(env.file);
  assert.match(original, /미해결 배포 9 \/ 8/);
  assert.match(original, /Usage units \(known \/ unknown\): 7 \/ 2/);
  assert.match(original, /Unclosed delivery slugs: 1/);
  assert.match(original, /upstream \(degraded\)/);
  assert.doesNotMatch(original, /never-print/);
  for (const maxBytes of [0, 30, 40, 48, 66, 90, 120, 4096]) {
    const digest = brief.readFactoryTelemetry(env.file, { maxBytes });
    assert.ok(Buffer.byteLength(digest) <= maxBytes);
    if (!digest) continue;
    assert.match(digest, /^<factory_telemetry>\n[\s\S]+\n<\/factory_telemetry>$/);
    for (const line of digest.split('\n')) assert.ok(original.split('\n').includes(line), 'only whole lines survive');
  }
  process.env.SDLC_TODO_FEED = override;
  assert.equal(brief.readFactoryTelemetry(env.file), original);
  writeFileSync(override, 'invalid JSON');
  assert.equal(brief.readFactoryTelemetry(env.file), original);
  writeFileSync(override, JSON.stringify({ judge: { mode: 'on' } }));
  assert.match(brief.readFactoryTelemetry(env.file), /Judge mode: on/);
  assert.equal(brief.readFactoryTelemetry(env.file, { feedFile: feed }), original);
  writeFileSync(override, ' '.repeat(1024 * 1024 + 1));
  assert.equal(brief.readFactoryTelemetry(env.file), original);
  writeFileSync(feed, '[]');
  assert.equal(brief.readFactoryTelemetry(env.file), '');
});

test('runScan refuses a second concurrent scan with busy', posix, async t => {
  const env = setupEnv(t);
  const dir = brief.advisorBriefDir(env.file);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'scan.lock'), String(process.pid));
  assert.equal(brief.show(env.file).busy, true);
  await assert.rejects(brief.runScan(env.file, { advisors: ADVISORS }), err => err.code === 'busy' && err.status === 409);
  // A stale lock from a dead process does not block.
  writeFileSync(join(dir, 'scan.lock'), '999999');
  assert.equal(brief.show(env.file).busy, false);
  await brief.runScan(env.file, { advisors: [ADVISORS[1]] });
});

test('runFollow streams a grounded answer and keeps it in advice.followUps', posix, async t => {
  const env = setupEnv(t);
  const scanned = await brief.runScan(env.file, { advisors: [ADVISORS[0]] });
  const id = scanned.advices[0].id;
  await assert.rejects(brief.runFollow(env.file, { id, text: '   ' }), err => err.status === 400);
  await assert.rejects(brief.runFollow(env.file, { id: 'nope', text: 'q' }), err => err.status === 404);
  const events = [];
  const out = await brief.runFollow(env.file, { id, text: '어떤 테스트부터 쓸까요?' }, ev => events.push(ev));
  assert.equal(out.followUp.q, '어떤 테스트부터 쓸까요?');
  assert.equal(out.followUp.a, '후속 답변이에요: 테스트를 먼저 추가하세요.');
  assert.deepEqual(out.followUp.read, ['app.js']);
  assert.ok(events.some(e => e.text === out.followUp.a));
  const call = env.calls().at(-1);
  assert.match(call.input, /<advice>[\s\S]*결제 재시도[\s\S]*<\/advice>/);
  assert.ok(JSON.parse(after(call.args, '--settings')).permissions.deny.includes('Read(**/todo-advisors/**)'));
  const kept = brief.show(env.file).advices[0];
  assert.equal(kept.followUps.length, 1);
  assert.equal(kept.status, 'read');
});

test('tick runs only when enabled and due, or when forced', posix, async t => {
  const env = setupEnv(t);
  assert.deepEqual(await brief.tick(env.file), { ran: false, reason: 'disabled', nextRunAt: '' });
  brief.updateConfig(env.file, { enabled: true, schedule: 'manual', advisorMode: 'custom', selectedAdvisors: ['pm'] });
  assert.equal((await brief.tick(env.file)).reason, 'not-due');
  assert.equal(env.calls().length, 0, 'no tokens spent when not due');
  const forced = await brief.tick(env.file, { force: true });
  assert.equal(forced.ran, true);
  assert.equal(forced.lastScan.trigger, 'scheduled');
  brief.updateConfig(env.file, { schedule: 'every4h' });
  assert.equal((await brief.tick(env.file)).reason, 'not-due', 'a scan just ran');
});

test('tick --json runs from an external working directory with one JSON line and a scheduler exit status', posix, t => {
  const env = setupEnv(t);
  const script = fileURLToPath(new URL('../todo/advisor-brief.mjs', import.meta.url));
  const run = (...flags) => {
    const result = spawnSync(process.execPath, [script, 'tick', '--file', env.file, '--json', ...flags], {
      cwd: env.root, encoding: 'utf8', timeout: 10000,
      env: { HOME: env.root, PATH: [env.bin, '/usr/bin', '/bin'].join(delimiter), CHAT_LOG: process.env.CHAT_LOG, BRIEF_FILE: env.source },
    });
    assert.ifError(result.error);
    assert.equal(result.stderr, '');
    assert.match(result.stdout, /^\{[^\r\n]*\}\n$/);
    const out = JSON.parse(result.stdout);
    assert.ok(Number.isFinite(Date.parse(out.at)));
    return { status: result.status, out };
  };
  const summary = ({ status, out: { ok, ran, skipped, reason, advisedCount, failedCount } }) =>
    [status, ok, ran, skipped, reason, advisedCount, failedCount];

  assert.deepEqual(summary(run()), [0, true, false, true, 'disabled', 0, 0]);
  assert.equal(env.calls().length, 0);
  brief.updateConfig(env.file, { enabled: true, schedule: 'every4h', advisorMode: 'custom', selectedAdvisors: ['ceo', 'qa'] });
  const dir = brief.advisorBriefDir(env.file), lock = join(dir, 'scan.lock');
  writeFileSync(lock, process.pid + ':live-scan');
  assert.deepEqual(summary(run()), [0, true, false, true, 'busy', 0, 0]);
  writeFileSync(lock, '99999999:dead-scan');

  const due = run('--lang', 'en');
  assert.deepEqual(summary(due), [0, true, true, false, '', 1, 1]);
  assert.equal(due.out.lastScan.trigger, 'scheduled');
  assert.equal(existsSync(lock), false);
  assert.equal(existsSync(lock + '.reclaim'), false);
  assert.match(after(env.calls().at(-1).args, '--append-system-prompt'), /English/);
  assert.deepEqual(summary(run()), [0, true, false, true, 'not-due', 0, 0]);

  brief.updateConfig(env.file, { enabled: false, selectedAdvisors: ['pm'] });
  assert.deepEqual(summary(run('--force', '--lang', 'ko')), [0, true, true, false, '', 0, 0]);
  assert.match(after(env.calls().at(-1).args, '--append-system-prompt'), /Korean/);

  writeScript(env.bin, 'claude', 'process.exit(2)');
  assert.deepEqual(summary(run('--force')), [1, false, true, false, 'error', 0, 1]);
  const configFile = join(dir, 'briefs.json');
  writeFileSync(configFile, 'broken JSON');
  const bad = run();
  assert.deepEqual(summary(bad), [1, false, false, false, 'error', 0, 0]);
  assert.equal(bad.out.error.code, 'invalid');
  assert.equal(readFileSync(configFile, 'utf8'), 'broken JSON');
});

function req(url, { method = 'GET', headers = {}, body } = {}) {
  return new Promise((resolveReq, reject) => {
    const r = http.request(url, { method, headers }, res => {
      let data = '';
      res.setEncoding('utf8');
      res.on('data', chunk => { data += chunk; });
      res.on('end', () => resolveReq({ status: res.statusCode, headers: res.headers, body: data }));
    });
    r.on('error', reject);
    if (body !== undefined) r.write(body);
    r.end();
  });
}
const frames = body => body.split('\n').filter(l => l.trim()).map(l => JSON.parse(l));

test('HTTP /api/advisor-briefs enforces auth and origin and serves every op identically on Node and Rust', posix, async t => {
  const env = setupEnv(t);
  const kit = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  const srv = await startWeb({ file: env.file, kit, feed: join(env.root, 'feed.json'), lang: 'ko', onUrl() {}, searchPath: process.env.PATH });
  t.after(() => srv.close());
  const base = srv.url.split('#')[0].replace(/\/$/, '');
  const token = new URLSearchParams(srv.url.split('#')[1] || '').get('t') || '';
  const auth = { 'X-Todo-Token': token };
  const postAuth = { ...auth, Origin: base, 'Content-Type': 'application/json' };
  const post = body => req(`${base}/api/advisor-briefs`, { method: 'POST', headers: postAuth, body: JSON.stringify(body) });

  assert.equal((await req(`${base}/api/advisor-briefs`)).status, 403);
  const otherOrigin = base.replace('127.0.0.1', 'localhost');
  const wrongOrigin = await req(`${base}/api/advisor-briefs`, { method: 'POST', headers: { ...postAuth, Origin: otherOrigin }, body: JSON.stringify({ op: 'config' }) });
  assert.equal(wrongOrigin.status, 403, 'exact-origin POST check');
  assert.equal((await post({ op: 'explode' })).status, 400);
  assert.equal((await post({ op: 7 })).status, 400);
  assert.equal((await post({})).status, 400);

  const shown = await req(`${base}/api/advisor-briefs`, { headers: auth });
  assert.equal(shown.status, 200);
  const shownJson = JSON.parse(shown.body);
  assert.equal(shownJson.config.enabled, false);
  assert.deepEqual(shownJson.projects, [{ name: 'example-repo', path: env.project }]);

  // Both servers carry a briefs revision in the list payload, and it moves when briefs.json is written.
  const items = () => req(`${base}/api/items`, { headers: auth }).then(r => JSON.parse(r.body));
  const rev0 = (await items()).advisorBriefsUpdatedAt;
  assert.equal(typeof rev0, 'number');
  // POST /api/items names the item it created.
  const added = await req(`${base}/api/items`, { method: 'POST', headers: postAuth, body: JSON.stringify({ text: 'From advice' }) });
  assert.equal(added.status, 200);
  const addedJson = JSON.parse(added.body);
  assert.equal(typeof addedJson.createdId, 'string');
  assert.equal(addedJson.items.find(i => i.id === addedJson.createdId)?.title, 'From advice');

  const badConfig = await post({ op: 'config', schedule: 'hourly' });
  assert.equal(badConfig.status, 400);
  const config = await post({ op: 'config', enabled: true, schedule: 'manual' });
  assert.equal(config.status, 200);
  assert.equal(JSON.parse(config.body).config.enabled, true);
  assert.ok((await items()).advisorBriefsUpdatedAt > rev0, 'a config write moves the briefs revision');
  // A write by another process (a scheduled tick, another tab's CLI) is seen by the file watch.
  const rev1 = (await items()).advisorBriefsUpdatedAt;
  brief.updateConfig(env.file, { schedule: 'morning' });
  for (let i = 0; i < 40 && (await items()).advisorBriefsUpdatedAt === rev1; i++) await new Promise(r => setTimeout(r, 100));
  assert.ok((await items()).advisorBriefsUpdatedAt > rev1, 'the watcher notices briefs.json changing on disk');
  brief.updateConfig(env.file, { schedule: 'manual' });

  const scan = await post({ op: 'scan', advisors: ADVISORS, lang: 'ko' });
  assert.equal(scan.status, 200);
  assert.match(scan.headers['content-type'], /application\/x-ndjson/);
  const scanFrames = frames(scan.body);
  assert.ok(scanFrames.some(f => f.started?.total === 3));
  assert.ok(scanFrames.some(f => f.advice?.advisorId === 'ceo'));
  assert.ok(scanFrames.some(f => f.silent?.advisorId === 'pm'));
  const done = scanFrames.find(f => f.done);
  assert.ok(done, 'scan ends with a done frame');
  assert.equal(done.advices.length, 1);
  const id = done.advices[0].id;

  assert.equal((await post({ op: 'update', id, action: 'explode' })).status, 400);
  const missing = await post({ op: 'update', id: 'nope', action: 'read' });
  assert.equal(missing.status, 404);
  assert.equal(JSON.parse(missing.body).error, 'advice not found');
  const read = await post({ op: 'update', id, action: 'read' });
  assert.equal(read.status, 200);
  assert.equal(JSON.parse(read.body).advice.status, 'read');
  assert.equal((await post({ op: 'evidence', id: 'nope', index: 0 })).status, 404);

  const evidence = await post({ op: 'evidence', id, index: 0 });
  assert.equal(evidence.status, 200);
  const ev = JSON.parse(evidence.body).evidence;
  assert.equal(ev.source.start, 8);
  assert.equal(ev.source.lines.find(l => l.n === 20).hl, true);

  const follow = await post({ op: 'follow', id, text: '무엇부터 할까요?' });
  assert.equal(follow.status, 200);
  const followDone = frames(follow.body).find(f => f.done);
  assert.equal(followDone.followUp.a, '후속 답변이에요: 테스트를 먼저 추가하세요.');
  assert.equal(followDone.advice.followUps.length, 1);

  const followBad = frames((await post({ op: 'follow', id, text: '' })).body).find(f => f.error);
  assert.equal(followBad.error.code, 'invalid');

  // toTodo adds one task, links it by advice:<id>, and answers the same task when asked again.
  assert.equal((await post({ op: 'toTodo', id: 'nope', text: 'x' })).status, 404);
  const toTodo = () => post({ op: 'toTodo', id, text: '[PROJ-123] From the advisor' });
  const firstTodo = JSON.parse((await toTodo()).body);
  assert.equal(firstTodo.alreadyExisted, false);
  assert.equal(firstTodo.advice.status, 'addedToTodo');
  assert.equal(firstTodo.advice.todoItemId, firstTodo.itemId);
  assert.equal(firstTodo.advice.todoRef, `advice:${id}`);
  const secondTodo = JSON.parse((await toTodo()).body);
  assert.equal(secondTodo.alreadyExisted, true);
  assert.equal(secondTodo.itemId, firstTodo.itemId);
  const listed = (await items()).items.filter(i => i.title === '[PROJ-123] From the advisor');
  assert.equal(listed.length, 1, 'one task, however often it is asked for');
  assert.ok(listed[0].events.some(e => e.what === `advice:${id}`));
});

test('parallel update processes never lose each other\'s changes (briefs.lock)', posix, async t => {
  const env = setupEnv(t);
  const dir = brief.advisorBriefDir(env.file);
  mkdirSync(dir, { recursive: true });
  const ids = Array.from({ length: 8 }, (_, i) => `adv-${i}`);
  writeFileSync(join(dir, 'briefs.json'), JSON.stringify({
    version: 1,
    advices: ids.map(id => ({ id, advisorId: 'ceo', priority: 'fyi', headline: id, status: 'unread', evidence: [], followUps: [] })),
  }));
  const script = fileURLToPath(new URL('../todo/advisor-brief.mjs', import.meta.url));
  const update = id => new Promise((done, fail) => {
    const child = spawn(process.execPath, [script, 'update', '--file', env.file], { stdio: ['pipe', 'pipe', 'inherit'] });
    let out = '';
    child.stdout.on('data', chunk => { out += chunk; });
    child.once('error', fail);
    child.once('close', () => done(JSON.parse(out)));
    child.stdin.end(`${JSON.stringify({ id, op: 'resolve' })}\n`);
  });
  const results = await Promise.all(ids.map(update));
  for (const result of results) assert.equal(result.ok, true, JSON.stringify(result));
  const saved = brief.loadState(env.file).advices;
  assert.deepEqual(saved.map(a => a.status), ids.map(() => 'resolved'), 'every process kept its change');
  assert.equal(existsSync(join(dir, 'briefs.lock')), false, 'the lock is released');
  // A lock left by a dead process is taken over, in the old and the new "<pid>:<token>" form.
  writeFileSync(join(dir, 'briefs.lock'), '999999');
  assert.equal(brief.updateAdvice(env.file, { id: 'adv-0', op: 'reopen' }).advice.status, 'read');
  writeFileSync(join(dir, 'briefs.lock'), '999999:dead-token');
  assert.equal(brief.updateAdvice(env.file, { id: 'adv-1', op: 'reopen' }).advice.status, 'read');
  assert.equal(existsSync(join(dir, 'briefs.lock')), false);
});

test('a lock is released only by its owner, and reaping never deletes a lock another writer just took', t => {
  const dir = scratch(t);
  const lock = join(dir, 'briefs.lock');
  const mine = brief.tryLock(lock);
  assert.match(mine, new RegExp(`^${process.pid}:[0-9a-f-]{36}$`));
  assert.equal(readFileSync(lock, 'utf8'), mine);
  assert.equal(brief.tryLock(lock), '', 'a held lock is not taken twice');
  // Another writer reaped this lock (it looked stale) and took its own: the first owner's release leaves it alone.
  writeFileSync(lock, '424242:other-token');
  brief.releaseLock(lock, mine);
  assert.equal(readFileSync(lock, 'utf8'), '424242:other-token');
  // A reaper that saw the old stale content leaves the new owner's lock alone.
  assert.equal(brief.reapLock(lock, '999999:stale'), false);
  assert.equal(readFileSync(lock, 'utf8'), '424242:other-token');
  // The stale lock it saw is removed; a lock that is already gone is not an error.
  assert.equal(brief.reapLock(lock, '424242:other-token'), true);
  assert.equal(existsSync(lock), false);
  assert.equal(brief.reapLock(lock, 'anything'), false);
  assert.deepEqual(readdirSync(dir), [], 'no reclaim files are left behind');
  const again = brief.tryLock(lock);
  brief.releaseLock(lock, again);
  assert.equal(existsSync(lock), false);
});

test('a stale scan.lock is reaped and the scan releases only its own lock', posix, async t => {
  const env = setupEnv(t);
  const dir = brief.advisorBriefDir(env.file);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'scan.lock'), '999999:dead-scan');
  await brief.runScan(env.file, { advisors: [ADVISORS[1]] });
  assert.equal(existsSync(join(dir, 'scan.lock')), false);
  assert.deepEqual(readdirSync(dir).filter(n => n.includes('.reclaim')), []);
});

test('turning Projects off hands the CLI no folder at all, and keeps the knowledge excerpts in the prompt', posix, async t => {
  const env = setupEnv(t);
  brief.updateConfig(env.file, { sources: { projects: false, knowledge: true } });
  await brief.runScan(env.file, { advisors: [ADVISORS[1]] });
  const [call] = env.calls();
  assert.ok(!call.args.includes('--add-dir'), `folders passed: ${call.args.join(' ')}`);
  assert.ok(!call.args.some(arg => arg.includes(env.project) && !arg.startsWith('{')), 'no project path in the CLI arguments');
  assert.match(call.input, /No project folders are open for reading/);
  assert.match(call.input, /<knowledge>[\s\S]*payment retry decided[\s\S]*0001-retry\.md[\s\S]*<\/knowledge>/, 'knowledge excerpts stay in the prompt');
  assert.doesNotMatch(call.input, /Project folders in scope/);
  const cfg = brief.loadState(env.file).config;
  assert.deepEqual(brief.sourceRoots({ config: { read: [env.project], deny: [] }, cfg, file: env.file, projects: [{ name: 'example-repo', path: env.project }] }), []);

  brief.updateConfig(env.file, { sources: { projects: false, knowledge: false } });
  await brief.runScan(env.file, { advisors: [ADVISORS[1]] });
  assert.ok(!env.calls().at(-1).args.includes('--add-dir'), 'no folders at all with both sources off');
});

const addDirs = call => call.args.flatMap((arg, i, all) => (arg === '--add-dir' ? [all[i + 1]] : []));

test('a knowledge-only scan refuses docs/adr linked into project code: no excerpt and no tool root', posix, async t => {
  const env = setupEnv(t);
  writeFileSync(join(env.project, 'src', 'PLAN.md'), '# Secret source plan\n');
  rmSync(join(env.project, 'docs', 'adr'), { recursive: true });
  symlinkSync(join('..', 'src'), join(env.project, 'docs', 'adr'));
  brief.updateConfig(env.file, { sources: { projects: false, knowledge: true } });
  const projects = [{ name: 'example-repo', path: env.project }];
  const knowledge = brief.knowledgeContext(projects, []);
  assert.doesNotMatch(knowledge.text, /PLAN\.md|Secret source plan|docs\/adr/);
  assert.ok(!knowledge.files.some(f => f.includes(`${join(env.project, 'src')}`)), knowledge.files.join(', '));
  assert.deepEqual(knowledge.rels, ['.sdlc/memory/INDEX.md', 'GLOSSARY.md']);
  const out = await brief.runScan(env.file, { advisors: [ADVISORS[1]] });
  const [call] = env.calls();
  assert.deepEqual(addDirs(call), [], 'toolRoots is empty');
  assert.doesNotMatch(call.input, /PLAN\.md|Secret source plan/);
  assert.equal(out.lastScan.sourcesUsed.knowledge, 2);
});

test('a knowledge-only scan refuses docs/adr linked outside the project: no excerpt and no tool root', posix, async t => {
  const env = setupEnv(t);
  const outside = join(env.root, 'outside-dir');
  mkdirSync(outside);
  writeFileSync(join(outside, '0009-outside.md'), '# Outside decision\n');
  rmSync(join(env.project, 'docs', 'adr'), { recursive: true });
  symlinkSync(outside, join(env.project, 'docs', 'adr'));
  brief.updateConfig(env.file, { sources: { projects: false, knowledge: true } });
  const knowledge = brief.knowledgeContext([{ name: 'example-repo', path: env.project }], []);
  assert.doesNotMatch(knowledge.text, /0009-outside|Outside decision/);
  await brief.runScan(env.file, { advisors: [ADVISORS[1]] });
  const [call] = env.calls();
  assert.deepEqual(addDirs(call), []);
  assert.doesNotMatch(call.input, /0009-outside|Outside decision/);
  // A single ADR file that links out of docs/adr is refused too.
  rmSync(join(env.project, 'docs', 'adr'));
  mkdirSync(join(env.project, 'docs', 'adr'));
  symlinkSync(join(env.project, 'src', 'app.js'), join(env.project, 'docs', 'adr', '0002-code.md'));
  assert.doesNotMatch(brief.knowledgeContext([{ name: 'example-repo', path: env.project }], []).text, /0002-code/);
});

test('.sdlc/memory is read only inside the project store, or inside a linked .sdlc store kept outside every project', posix, t => {
  const env = setupEnv(t);
  const projects = [{ name: 'example-repo', path: env.project }];
  // .sdlc/memory itself linked elsewhere: refused.
  const elsewhere = join(env.root, 'memory-elsewhere');
  mkdirSync(elsewhere);
  writeFileSync(join(elsewhere, 'INDEX.md'), '# Memory\n- linked memory folder\n');
  rmSync(join(env.project, '.sdlc', 'memory'), { recursive: true });
  symlinkSync(elsewhere, join(env.project, '.sdlc', 'memory'));
  assert.doesNotMatch(brief.knowledgeContext(projects, []).text, /linked memory folder/);
  // .sdlc linked to a store outside the project: its memory folder is read.
  const store = join(env.root, 'store');
  mkdirSync(join(store, 'memory'), { recursive: true });
  writeFileSync(join(store, 'memory', 'INDEX.md'), '# Memory\n- kept in the linked store\n');
  rmSync(join(env.project, '.sdlc'), { recursive: true });
  symlinkSync(store, join(env.project, '.sdlc'));
  const linked = brief.knowledgeContext(projects, []);
  assert.match(linked.text, /kept in the linked store/);
  assert.ok(linked.files.includes(join(store, 'memory', 'INDEX.md')));
  // A deny rule on the knowledge folder, by its project-relative name, closes it.
  assert.doesNotMatch(brief.knowledgeContext(projects, ['**/.sdlc/**']).text, /kept in the linked store/);
  // A store inside another chosen project is that project's code: refused.
  const other = join(env.root, 'other-repo');
  mkdirSync(join(other, 'memory'), { recursive: true });
  writeFileSync(join(other, 'memory', 'INDEX.md'), '# Memory\n- other project file\n');
  rmSync(join(env.project, '.sdlc'));
  symlinkSync(other, join(env.project, '.sdlc'));
  assert.doesNotMatch(brief.knowledgeContext([...projects, { name: 'other-repo', path: other }], []).text, /other project file/);
});

test('with Projects on, deny rules stay relative to the whole project root', posix, async t => {
  const env = setupEnv(t);
  writeFileSync(join(env.listDir, 'todo-agent.json'), JSON.stringify({ ask: { engines: [{ id: 'claude', model: 'claude-opus-5-5', effort: 'medium' }], read: [env.project], deny: ['docs/adr/0001-*', 'GLOSSARY.md'] } }));
  brief.updateConfig(env.file, { sources: { projects: true, knowledge: true } });
  const out = await brief.runScan(env.file, { advisors: [ADVISORS[1]] });
  const [call] = env.calls();
  assert.deepEqual(addDirs(call), [env.project], 'the project root is the tool root');
  assert.match(call.input, /payment retry decided/);
  assert.doesNotMatch(call.input, /0001-retry|Retry: a second attempt/);
  assert.equal(out.lastScan.sourcesUsed.knowledge, 1);
});

test('knowledge never lists an ADR alias a deny rule names, even when it points at an allowed file', posix, async t => {
  const env = setupEnv(t);
  symlinkSync(join(env.project, 'docs', 'adr', '0001-retry.md'), join(env.project, 'docs', 'adr', '0003-private.md'));
  writeFileSync(join(env.listDir, 'todo-agent.json'), JSON.stringify({ ask: { engines: [{ id: 'claude', model: 'claude-opus-5-5', effort: 'medium' }], read: [env.project], deny: ['**/docs/adr/0003-*'] } }));
  brief.updateConfig(env.file, { sources: { projects: true, knowledge: true } });
  const out = await brief.runScan(env.file, { advisors: [ADVISORS[1]] });
  const [call] = env.calls();
  assert.match(call.input, /0001-retry\.md/);
  assert.doesNotMatch(call.input, /0003-private/);
  assert.equal(out.lastScan.sourcesUsed.knowledge, 3, 'the denied alias is not counted');
});

test('knowledge never names an ADR file the guard refuses', posix, async t => {
  const env = setupEnv(t);
  symlinkSync(join(env.root, 'outside.txt'), join(env.project, 'docs', 'adr', '0002-escape.md'));
  brief.updateConfig(env.file, { sources: { projects: true, knowledge: true } });
  const out = await brief.runScan(env.file, { advisors: [ADVISORS[1]] });
  const [call] = env.calls();
  assert.match(call.input, /0001-retry\.md/);
  assert.doesNotMatch(call.input, /0002-escape/);
  assert.equal(out.lastScan.sourcesUsed.knowledge, 3);
});

test('isGrounded accepts only sources the advisor saw: files it read, supplied knowledge, or listed tickets', t => {
  const env = setupEnv(t);
  const roots = [env.project];
  const readPaths = [env.source];
  const advice = evidence => ({ hasAdvice: true, headline: 'h', evidence });
  assert.equal(brief.isGrounded(advice([{ kind: 'code', path: env.source }]), { roots, readPaths }), true, 'a file it read');
  assert.equal(brief.isGrounded(advice([{ kind: 'code', path: 'src/app.js' }]), { roots, readPaths }), true, 'the same file, root-relative');
  // A file that exists in scope but was never read is not a source.
  assert.equal(brief.isGrounded(advice([{ kind: 'code', path: join(env.project, 'GLOSSARY.md') }]), { roots, readPaths }), false, 'unread file in scope');
  assert.equal(brief.isGrounded(advice([{ kind: 'code', path: env.source }]), { roots }), false, 'existing but unread');
  // A file outside the roots that only shares a basename with a read file is not a source.
  mkdirSync(join(env.root, 'elsewhere'));
  writeFileSync(join(env.root, 'elsewhere', 'app.js'), 'x\n');
  assert.equal(brief.isGrounded(advice([{ kind: 'code', path: join(env.root, 'elsewhere', 'app.js') }]), { roots, readPaths }), false, 'outside, same basename');
  assert.equal(brief.isGrounded(advice([{ kind: 'code', path: '/elsewhere/app.js' }]), { roots, readPaths }), false);
  assert.equal(brief.isGrounded(advice([{ kind: 'code', path: join(env.root, 'outside.txt') }]), { roots, readPaths: [join(env.root, 'outside.txt')] }), false, 'a read path outside the roots');
  assert.equal(brief.isGrounded(advice([{ kind: 'code', path: join(env.project, '.env') }]), { roots, deny: ['**/.env'], readPaths: [join(env.project, '.env')] }), false, 'denied');
  // Knowledge the prompt carried counts by real path or project-relative path.
  const glossary = join(env.project, 'GLOSSARY.md');
  assert.equal(brief.isGrounded(advice([{ kind: 'memory', path: glossary }]), { roots: [], knowledge: [glossary] }), true);
  assert.equal(brief.isGrounded(advice([{ kind: 'memory', path: 'docs/adr/0001-retry.md' }]), { roots: [], knowledgeRels: ['docs/adr/0001-retry.md'] }), true);
  assert.equal(brief.isGrounded(advice([{ kind: 'memory', path: 'docs/adr/0009-made-up.md' }]), { roots, knowledgeRels: ['docs/adr/0001-retry.md'] }), false);
  assert.equal(brief.isGrounded(advice([{ kind: 'memory', label: 'made up', path: '' }]), { roots, readPaths }), false);
  // Tickets count only when one listed in the prompt is named.
  assert.equal(brief.isGrounded(advice([{ kind: 'ticket', label: 'sample-item stalls' }]), { tickets: ['sample-item'] }), true);
  assert.equal(brief.isGrounded(advice([{ kind: 'ticket', label: 'sample-items-v2 stalls' }]), { tickets: ['sample-item'] }), false);
  assert.equal(brief.isGrounded(advice([{ kind: 'code', label: 'sample-item' }]), { tickets: ['sample-item'] }), false, 'only ticket evidence names a ticket');
  assert.equal(brief.isGrounded(advice([]), { roots }), false, 'no evidence and nothing read');
  assert.equal(brief.isGrounded(advice([]), { readPaths }), true);
});

test('runScan records an ungrounded finding as failed instead of publishing it', posix, async t => {
  const env = setupEnv(t);
  process.env.BRIEF_FILE = join(env.root, 'outside.txt');
  // The fake "reads" outside.txt, but its tool result never counts as read from outside the roots when the evidence
  // also names it; drop the read so only the citation is judged.
  writeScript(env.bin, 'claude', fakeClaude.replace("say({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'r1' }] } });", ''));
  const out = await brief.runScan(env.file, { advisors: [ADVISORS[0]] });
  assert.equal(out.advices.length, 0);
  assert.deepEqual(out.lastScan.failed.map(f => [f.advisorId, f.code]), [['ceo', 'ungrounded']]);
});

test('storeAdvice keeps the same headline about other projects or tickets apart', posix, async t => {
  const env = setupEnv(t);
  const first = await brief.runScan(env.file, { advisors: [ADVISORS[0]] });
  assert.equal(first.advices.length, 1);
  const dir = brief.advisorBriefDir(env.file);
  const state = JSON.parse(readFileSync(join(dir, 'briefs.json'), 'utf8'));
  state.advices[0].ticketKey = 'PROJ-999';
  writeFileSync(join(dir, 'briefs.json'), JSON.stringify(state));
  const second = await brief.runScan(env.file, { advisors: [ADVISORS[0]] });
  assert.equal(second.advices.length, 2, 'another ticket is another advice');
  assert.deepEqual(second.advices.map(a => a.ticketKey).sort(), ['PROJ-123', 'PROJ-999']);
});

test('storeAdvice keeps project and ticket punctuation: payments-api and payments_api stay apart', posix, async t => {
  const env = setupEnv(t);
  writeScript(env.bin, 'claude', fakeClaude.replace("project: 'example-repo'", "project: process.env.BRIEF_PROJECT || 'payments-api'"));
  process.env.BRIEF_PROJECT = 'payments-api';
  await brief.runScan(env.file, { advisors: [ADVISORS[0]] });
  process.env.BRIEF_PROJECT = 'payments_api';
  const second = await brief.runScan(env.file, { advisors: [ADVISORS[0]] });
  assert.deepEqual(second.advices.map(a => a.project).sort(), ['payments-api', 'payments_api']);
  // Case and surrounding space still match the same project.
  process.env.BRIEF_PROJECT = '  Payments-API ';
  const third = await brief.runScan(env.file, { advisors: [ADVISORS[0]] });
  assert.equal(third.advices.length, 2);
  delete process.env.BRIEF_PROJECT;
});

test('a refreshed advice takes the new evidence and read files together and keeps its id, status, task and thread', posix, async t => {
  const env = setupEnv(t);
  const first = await brief.runScan(env.file, { advisors: [ADVISORS[0]] });
  const id = first.advices[0].id;
  const dir = brief.advisorBriefDir(env.file);
  const state = JSON.parse(readFileSync(join(dir, 'briefs.json'), 'utf8'));
  Object.assign(state.advices[0], {
    status: 'addedToTodo', todoItemId: 'sample-item', createdAt: '2026-12-01T00:00:00.000Z', followUps: [{ id: 'fu-1', q: 'q', a: 'a', at: '2026-12-01' }],
    evidence: [{ kind: 'code', label: 'stale', path: '/stale/old.js', line: 1, hl: [1], snippet: 'stale snippet' }], read: ['old.js'],
    tldr: 'stale tldr', priority: 'fyi', category: 'stale', beforeAfter: null,
  });
  writeFileSync(join(dir, 'briefs.json'), JSON.stringify(state));
  process.env.BRIEF_RUN = '2';
  const again = (await brief.runScan(env.file, { advisors: [ADVISORS[0]] })).advices;
  assert.equal(again.length, 1);
  const [a] = again;
  assert.equal(a.id, id);
  assert.equal(a.status, 'addedToTodo');
  assert.equal(a.todoItemId, 'sample-item');
  assert.equal(a.createdAt, '2026-12-01T00:00:00.000Z');
  assert.equal(a.followUps.length, 1);
  assert.deepEqual(a.evidence.map(e => [e.path, e.snippet]), [[env.source, 'line 20']], 'stale evidence is replaced');
  assert.deepEqual(a.read, ['app.js']);
  assert.equal(a.tldr, '재시도 경로가 검증되지 않았어요.');
  assert.equal(a.priority, 'urgent');
  assert.equal(a.category, '우선순위');
  assert.deepEqual(a.beforeAfter, { before: '없음', after: '테스트 3개' });
  assert.equal(a.whyNow, 'run-2');
  assert.ok(a.updatedAt);
});

test('adviceToTodo adds one task per advice, even from parallel processes, and finds it again after a rename', posix, async t => {
  const env = setupEnv(t);
  const id = (await brief.runScan(env.file, { advisors: [ADVISORS[0]] })).advices[0].id;
  const script = fileURLToPath(new URL('../todo/advisor-brief.mjs', import.meta.url));
  const toTodo = () => new Promise((done, fail) => {
    const child = spawn(process.execPath, [script, 'to-todo', '--file', env.file], { stdio: ['pipe', 'pipe', 'inherit'] });
    let out = '';
    child.stdout.on('data', chunk => { out += chunk; });
    child.once('error', fail);
    child.once('close', () => done(JSON.parse(out)));
    child.stdin.end(`${JSON.stringify({ id, text: '[PROJ-123] Retry tests' })}\n`);
  });
  const results = await Promise.all([toTodo(), toTodo(), toTodo()]);
  for (const r of results) assert.equal(r.ok, true, JSON.stringify(r));
  assert.deepEqual(results.map(r => r.alreadyExisted).sort(), [false, true, true]);
  assert.equal(new Set(results.map(r => r.itemId)).size, 1);
  const tasks = core.load(env.file).items.filter(i => i.title === '[PROJ-123] Retry tests');
  assert.equal(tasks.length, 1, 'one task in todo.md');
  assert.equal(tasks[0].project, env.project, 'the advice project names the task folder');
  assert.ok(tasks[0].events.some(e => e.what === `advice:${id}`));
  assert.equal(tasks[0].waiting, '');
  assert.equal(tasks[0].status, 'workable', 'the link event changes no turn');

  // Rename the task in todo.md: its id changes, the advice:<id> event does not.
  writeFileSync(env.file, readFileSync(env.file, 'utf8').replace('[PROJ-123] Retry tests', 'Retry tests, renamed'));
  const renamed = core.load(env.file).items.find(i => i.title === 'Retry tests, renamed');
  assert.notEqual(renamed.id, results[0].itemId);
  const advice = brief.show(env.file).advices.find(a => a.id === id);
  assert.equal(brief.linkedTodoItem(core.load(env.file).items, advice)?.id, renamed.id);
  const again = await brief.adviceToTodo(env.file, { id, text: '[PROJ-123] Retry tests' });
  assert.equal(again.alreadyExisted, true);
  assert.equal(again.itemId, renamed.id);
  assert.equal(again.advice.todoItemId, renamed.id);
  assert.equal(core.load(env.file).items.filter(i => i.events.some(e => e.what === `advice:${id}`)).length, 1);

  // A resolved advice stays resolved when its task is found again.
  brief.updateAdvice(env.file, { id, op: 'resolve' });
  assert.equal((await brief.adviceToTodo(env.file, { id })).advice.status, 'resolved');
  await assert.rejects(brief.adviceToTodo(env.file, { id: 'nope', text: 'x' }), err => err.status === 404);
  await assert.rejects(brief.adviceToTodo(env.file, { id, text: 'a\nb' }), err => err.status === 400);
});

test('a fresh board scans the page default roster with the same effective skills the page shows', posix, async t => {
  const env = setupEnv(t);
  assert.equal(existsSync(join(env.listDir, 'workspace.json')), false);
  brief.updateConfig(env.file, { advisorMode: 'custom', selectedAdvisors: ['pm'] });
  await brief.runScan(env.file, {});
  const system = after(env.calls().at(-1).args, '--append-system-prompt');
  assert.match(system, /\(@pm\)/);
  assert.match(system, /Active role skills: 문제 정의, 완료 기준, 범위 조정, SDLC 네 단계, 검증 근거 묶기, 결정 기록 정리, 쉬운 한국어 설명, 실행 권한 확인, 담당자 인계\./);
});

test('fitState trims the oldest follow-ups, then the oldest resolved advice, to fit the byte budget', () => {
  const big = 'x'.repeat(1000);
  const state = {
    version: 1, config: brief.defaultConfig(), lastScan: {},
    advices: [
      { id: 'new', status: 'unread', followUps: [{ id: 'f2', at: '2026-12-02', a: big }, { id: 'f3', at: '2026-12-03', a: big }] },
      { id: 'old', status: 'resolved', followUps: [{ id: 'f1', at: '2026-12-01', a: big }], body: big },
    ],
  };
  const full = Buffer.byteLength(JSON.stringify(state));
  brief.fitState(state, full - 500);
  assert.deepEqual(state.advices.flatMap(a => a.followUps.map(f => f.id)), ['f2', 'f3'], 'the oldest follow-up goes first');
  // Room for the unread advice alone: every follow-up goes, then the resolved advice, and the unread one stays.
  const room = Buffer.byteLength(JSON.stringify({ ...state, advices: [{ ...state.advices[0], followUps: [] }] }));
  brief.fitState(state, room);
  assert.deepEqual(state.advices.map(a => a.id), ['new'], 'with every follow-up gone, the oldest resolved advice goes');
  assert.deepEqual(state.advices[0].followUps, []);
  assert.ok(Buffer.byteLength(JSON.stringify(state)) <= room);
  assert.ok(brief.STATE_BYTES_MAX <= 1.8 * 1024 * 1024);
});

test('runFollow caps a long answer before it is stored', posix, async t => {
  const env = setupEnv(t);
  const id = (await brief.runScan(env.file, { advisors: [ADVISORS[0]] })).advices[0].id;
  writeScript(env.bin, 'claude', fakeClaude.replace("'후속 답변이에요: 테스트를 먼저 추가하세요.'", "'y'.repeat(9000)"));
  const out = await brief.runFollow(env.file, { id, text: 'q' });
  assert.equal(out.followUp.a.length, 6000);
  assert.equal(brief.show(env.file).advices[0].followUps[0].a.length, 6000);
});

test('saved advisors carry their enabled role and common skills, and the roster is not cut at 16', posix, async t => {
  const env = setupEnv(t);
  const advisors = Array.from({ length: 20 }, (_, i) => ({ id: `a${i}`, name: `A${i}`, model: 'Claude Opus 5.5' }));
  advisors[0] = { ...advisors[0], roleSkills: [{ id: 'r1', name: 'role-on', enabled: true }, { id: 'r2', name: 'role-off', enabled: false }],
    commonSkillOverrides: { c2: true, c1: false } };
  const commonSkills = [{ id: 'c1', name: 'common-default-on', enabled: true }, { id: 'c2', name: 'common-forced-on', enabled: false }, { id: 'c3', name: 'common-on', enabled: true }];
  assert.deepEqual(brief.savedAdvisorSkills(advisors[0], commonSkills), ['role-on', 'common-forced-on', 'common-on']);
  writeFileSync(join(env.listDir, 'workspace.json'), JSON.stringify({ version: 1, advisors, commonSkills }));
  const out = await brief.runScan(env.file, {});
  assert.equal(out.lastScan.checked.length, 20);
  const first = env.calls().find(c => after(c.args, '--append-system-prompt').includes('(@a0)'));
  assert.match(after(first.args, '--append-system-prompt'), /Active role skills: role-on, common-forced-on, common-on\./);
});

test('a scheduled tick writes in the saved workspace language', posix, async t => {
  const env = setupEnv(t);
  brief.updateConfig(env.file, { enabled: true, schedule: 'manual', advisorMode: 'custom', selectedAdvisors: ['pm'] });
  writeFileSync(join(env.listDir, 'workspace.json'), JSON.stringify({ version: 1, prefs: { lang: 'en' } }));
  await brief.tick(env.file, { force: true });
  assert.match(after(env.calls().at(-1).args, '--append-system-prompt'), /Write all text values in English\./);
  writeFileSync(join(env.listDir, 'workspace.json'), JSON.stringify({ version: 1, prefs: { lang: 'ko' } }));
  await brief.tick(env.file, { force: true });
  assert.match(after(env.calls().at(-1).args, '--append-system-prompt'), /Korean/);
  await brief.tick(env.file, { force: true, lang: 'en' });
  assert.match(after(env.calls().at(-1).args, '--append-system-prompt'), /English/, 'an explicit language wins');
});

test('reaping runs under the reclaim mutex and removes a lock only while it is still stale', t => {
  const dir = scratch(t);
  const lock = join(dir, 'briefs.lock'), reclaim = `${lock}.reclaim`;
  writeFileSync(lock, '999999:stale');
  // Another reclaimer holds the mutex: nothing is removed.
  writeFileSync(reclaim, `${process.pid}:busy`);
  assert.equal(brief.reapLock(lock, '999999:stale'), false);
  assert.equal(readFileSync(lock, 'utf8'), '999999:stale');
  assert.equal(readFileSync(reclaim, 'utf8'), `${process.pid}:busy`, 'a live mutex is not taken');
  // A mutex left for over 10 seconds is cleared and the stale lock is reaped.
  const old = new Date(Date.now() - 11 * 1000);
  utimesSync(reclaim, old, old);
  assert.equal(brief.reapLock(lock, '999999:stale'), true);
  assert.equal(existsSync(lock), false);
  assert.equal(existsSync(reclaim), false, 'the mutex is released');
  // Re-checked inside the mutex: a lock that is no longer stale stays.
  writeFileSync(lock, `${process.pid}:live`);
  assert.equal(brief.reapLock(lock, `${process.pid}:live`, () => false), false);
  assert.equal(readFileSync(lock, 'utf8'), `${process.pid}:live`);
  assert.deepEqual(readdirSync(dir), ['briefs.lock']);
});

test('a scan.lock whose owner is alive stays busy past 3 hours; a dead or silent one does not', t => {
  const env = setupEnv(t);
  const dir = brief.advisorBriefDir(env.file);
  mkdirSync(dir, { recursive: true });
  const lock = join(dir, 'scan.lock');
  const age = ms => { const when = new Date(Date.now() - ms); utimesSync(lock, when, when); };
  writeFileSync(lock, `${process.pid}:long-scan`);
  age(4 * 3600 * 1000);
  assert.equal(brief.scanBusy(env.file), true, 'alive owner, 4 hours old');
  assert.equal(brief.show(env.file).busy, true);
  writeFileSync(lock, '999999:dead-scan');
  assert.equal(brief.scanBusy(env.file), false, 'dead owner');
  // No readable owner: live while its heartbeat is fresh, stale after 10 silent minutes.
  writeFileSync(lock, 'no-owner');
  assert.equal(brief.scanBusy(env.file), true);
  age(11 * 60 * 1000);
  assert.equal(brief.scanBusy(env.file), false);
});

test('grounding names only the tickets and knowledge files the prompt actually carried', t => {
  const env = setupEnv(t);
  const long = 'x'.repeat(200);
  writeFileSync(env.file, `## Open\n\n${Array.from({ length: 40 }, (_, i) => `- [ ] Ticket ${String(i).padStart(2, '0')} ${long}\n`).join('')}\n## Done\n\n`);
  const tickets = brief.ticketContext(env.file);
  assert.ok(tickets.text.length <= 6 * 1024);
  assert.equal(tickets.count, 40);
  assert.ok(tickets.ids.length > 0 && tickets.ids.length < 40, `ids: ${tickets.ids.length}`);
  for (const id of tickets.ids) assert.ok(tickets.text.includes(`[${id}]`), id);
  const items = core.load(env.file).items;
  const omitted = items.find(i => !tickets.ids.includes(i.id));
  assert.ok(omitted && !tickets.text.includes(`[${omitted.id}]`));
  const advice = evidence => ({ hasAdvice: true, headline: 'h', evidence });
  assert.equal(brief.isGrounded(advice([{ kind: 'ticket', label: tickets.ids[0] }]), { tickets: tickets.ids }), true);
  assert.equal(brief.isGrounded(advice([{ kind: 'ticket', label: omitted.id }]), { tickets: tickets.ids }), false, 'a ticket cut from the prompt');

  const heading = 'h'.repeat(600);
  for (let i = 2; i <= 21; i++) writeFileSync(join(env.project, 'docs', 'adr', `${String(i).padStart(4, '0')}-long.md`), `# ${heading}\n`);
  const knowledge = brief.knowledgeContext([{ name: 'example-repo', path: env.project }], []);
  assert.ok(knowledge.text.length <= 8 * 1024);
  assert.equal(knowledge.files.length, knowledge.rels.length);
  assert.equal(knowledge.count, knowledge.files.length);
  for (const rel of knowledge.rels) assert.ok(knowledge.text.includes(rel.split('/').at(-1)), rel);
  const cutRel = 'docs/adr/0021-long.md';
  assert.ok(!knowledge.rels.includes(cutRel) && !knowledge.text.includes('0021-long'), 'the last ADR is cut');
  const ground = { roots: [], knowledge: knowledge.files, knowledgeRels: knowledge.rels };
  assert.equal(brief.isGrounded(advice([{ kind: 'memory', path: knowledge.rels.at(-1) }]), ground), true);
  assert.equal(brief.isGrounded(advice([{ kind: 'memory', path: cutRel }]), ground), false, 'a knowledge file cut from the prompt');
  assert.equal(brief.isGrounded(advice([{ kind: 'memory', path: join(env.project, ...cutRel.split('/')) }]), ground), false);
});

test('evidence keeps the verified file: two roots with the same relative path show the one the advisor read', posix, async t => {
  const env = setupEnv(t);
  const second = join(env.root, 'second-repo');
  mkdirSync(join(second, 'src'), { recursive: true });
  const secondFile = join(second, 'src', 'app.js');
  writeFileSync(secondFile, Array.from({ length: 40 }, (_, i) => `const second${i + 1} = ${i + 1};`).join('\n') + '\n');
  // Unit: the relative citation resolves to the root the advisor read, not the first root.
  const unit = { hasAdvice: true, headline: 'h', evidence: [{ kind: 'code', path: 'src/app.js', line: 20 }] };
  assert.equal(brief.isGrounded(unit, { roots: [env.project, second], readPaths: [secondFile] }), true);
  assert.equal(unit.evidence[0].resolvedPath, secondFile);

  writeFileSync(join(env.listDir, 'todo-agent.json'), JSON.stringify({ ask: { engines: [{ id: 'claude', model: 'claude-opus-5-5', effort: 'medium' }], read: [env.project, second], deny: [] } }));
  writeScript(env.bin, 'claude', fakeClaude.replace("label: 'app.js', path: process.env.BRIEF_FILE", "label: 'app.js', path: 'src/app.js'"));
  process.env.BRIEF_FILE = secondFile;
  const out = await brief.runScan(env.file, { advisors: [ADVISORS[0]] });
  assert.equal(out.advices.length, 1, JSON.stringify(out.lastScan.failed));
  assert.equal(out.advices[0].evidence[0].path, 'src/app.js');
  assert.equal(out.advices[0].evidence[0].resolvedPath, secondFile);
  const ev = brief.readEvidence(env.file, { id: out.advices[0].id, index: 0 }).evidence;
  assert.equal(ev.source.lines.find(l => l.n === 20).text, 'const second20 = 20;', 'root2 lines, not root1');
  // The pinned file still passes the guard: a deny rule added later closes it instead of falling back to root1.
  writeFileSync(join(env.listDir, 'todo-agent.json'), JSON.stringify({ ask: { engines: [{ id: 'claude', model: 'claude-opus-5-5', effort: 'medium' }], read: [env.project, second], deny: ['**/second-repo/**', 'src/app.js'] } }));
  const closed = brief.readEvidence(env.file, { id: out.advices[0].id, index: 0 }).evidence;
  assert.equal(closed.source, null);
  assert.equal(closed.sourceError, 'denied');
});

test('core.add with uniqueEvent writes the marker in the same save and never adds a second task', async t => {
  const env = setupEnv(t);
  const first = await core.add(env.file, 'Linked task', { by: 'human', exactTitle: true, uniqueEvent: 'advice:adv-x' });
  const saved = core.load(env.file).items.find(i => i.id === first.id);
  assert.deepEqual(saved.events.map(e => e.what), ['added', 'advice:adv-x']);
  assert.equal(saved.status, 'workable');
  // A retry (another title, as after a crash and an edit) returns the task that already carries the marker.
  const again = await core.add(env.file, 'Linked task, retried', { by: 'human', exactTitle: true, uniqueEvent: 'advice:adv-x' });
  assert.equal(again.id, first.id);
  assert.equal(core.load(env.file).items.filter(i => i.events.some(e => e.what === 'advice:adv-x')).length, 1);
  assert.equal(core.load(env.file).items.filter(i => i.title.startsWith('Linked task')).length, 1);
  await assert.rejects(core.add(env.file, 'x', { uniqueEvent: 'a\nb' }), /invalid unique event/);
  await assert.rejects(core.add(env.file, 'x', { uniqueEvent: ' ' }), /invalid unique event/);
});

test('adviceToTodo writes grounded brief, inserts at top after pinned items, and reverse-syncs on done/undone/delete', posix, async t => {
  const env = setupEnv(t);
  await core.add(env.file, 'Pinned setting', { by: 'human' });
  const pinnedId = core.load(env.file).items[0].id;
  await core.pin(env.file, pinnedId, 'on');
  await core.add(env.file, 'Older backlog task', { by: 'human' });

  const id = (await brief.runScan(env.file, { advisors: [ADVISORS[0]] })).advices[0].id;
  const added = await brief.adviceToTodo(env.file, { id });
  assert.equal(added.ok, true);
  assert.ok(added.brief && existsSync(added.brief), 'brief markdown file is written');
  const md = readFileSync(added.brief, 'utf8');
  assert.match(md, /재시도 경로가 검증되지 않았어요/);
  assert.match(md, /## 확인된 근거/);

  const items = core.load(env.file).items;
  assert.equal(items[0].id, pinnedId, 'pinned item stays first');
  assert.equal(items[1].id, added.itemId, 'new advice task is placed at top after pinned items');
  assert.equal(items[1].brief, added.brief);
  assert.equal(core.adviceIdOf(items[1]), id);

  // Reverse sync: done -> resolved, undone -> addedToTodo, delete -> read + cleared todoItemId
  assert.equal(brief.syncAdviceWithTodo(env.file, { adviceId: id, op: 'done', todoItemId: added.itemId }).advice.status, 'resolved');
  assert.equal(brief.syncAdviceWithTodo(env.file, { adviceId: id, op: 'undone', todoItemId: added.itemId }).advice.status, 'addedToTodo');
  const afterDel = brief.syncAdviceWithTodo(env.file, { adviceId: id, op: 'delete', todoItemId: added.itemId }).advice;
  assert.equal(afterDel.status, 'read');
  assert.equal(afterDel.todoItemId, '');
});
