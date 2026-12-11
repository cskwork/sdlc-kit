// Real advisor chat backend tests: read-only CLI isolation, per-advisor Claude --resume sessions,
// Codex routing + rolling summary compaction, workspace.json migration, and Node/Rust HTTP route parity.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as advisorChat from '../todo/advisor-chat.mjs';
import { startWeb as startNodeWeb } from '../todo/web.mjs';
import { rustServer, startRustWeb } from './rust-server.mjs';

const startWeb = rustServer ? startRustWeb : startNodeWeb;
const posix = { skip: process.platform === 'win32' && 'fake CLI scripts use POSIX shebangs' };
const scratch = t => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'sdlc-advisor-chat-')));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
};
const writeScript = (dir, name, body) => {
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, name), `#!${process.execPath}\n${body}`, { mode: 0o755 });
};
const record = name => `const fs = require('node:fs');
const input = fs.readFileSync(0, 'utf8');
fs.appendFileSync(process.env.CHAT_LOG, JSON.stringify({ name: '${name}', args: process.argv.slice(2), input, cwd: process.cwd(), env: Object.keys(process.env) }) + '\\n');
const say = v => process.stdout.write(JSON.stringify(v) + '\\n');\n`;

const fakeClaude = `${record('claude')}
say({ type: 'system', subtype: 'init', tools: ['Read', 'Grep', 'Glob'], mcp_servers: [] });
say({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 'r1', name: 'Read', input: { file_path: process.env.CHAT_READ || '/proj/README.md' } }] } });
say({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'r1' }] } });
say({ type: 'stream_event', event: { type: 'message_start' } });
say({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: '클로드 조언 ' } } });
say({ type: 'result', result: '클로드 조언 답변이에요.' });`;

const fakeCodex = `${record('codex')}
const toolItem = { type: 'mcp_tool_call', server: 'files', tool: 'read', arguments: { path: process.env.CHAT_READ || '/proj/README.md' }, status: 'completed', result: { content: [{ type: 'text', text: '1\\tok' }] } };
say({ type: 'item.started', item: { ...toolItem, status: 'in_progress' } });
say({ type: 'item.completed', item: toolItem });
say({ type: 'item.completed', item: { type: 'agent_message', text: '코덱스 엔지니어링 답변이에요.' } });
say({ type: 'turn.completed' });`;

const ADVISORS = [
  { id: 'ceo', name: '총괄 CEO', handle: '@ceo', division: '경영·전략', model: 'Claude Opus 5.5', effort: 'high', specialty: '우선순위', persona: '핵심부터 짚어요.', skills: ['대안 비교'] },
  { id: 'it', name: 'IT · 개발', handle: '@it', division: '엔지니어링', model: 'GPT-6.3 Astra', effort: 'high', specialty: '개발·보안', persona: '경계를 좁혀요.', skills: ['수정 구현'] },
];

const savedEnv = Object.fromEntries(['PATH', 'CHAT_LOG', 'CHAT_READ', 'SDLC_TODO_AGENT', 'SDLC_TODO_WORKSPACE', 'CLAUDECODE'].map(k => [k, process.env[k]]));
test.afterEach(() => {
  for (const [k, v] of Object.entries(savedEnv)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
});

function setupEnv(t) {
  const root = scratch(t), bin = join(root, 'bin'), project = join(root, 'project'), listDir = join(root, 'list');
  const file = join(listDir, 'todo.md'), log = join(root, 'calls.log');
  mkdirSync(project, { recursive: true });
  mkdirSync(listDir, { recursive: true });
  writeFileSync(join(project, 'README.md'), '# Demo Project\n');
  writeFileSync(file, `## Open\n\n- [ ] Sample item\n  - project: ${project}\n\n## Done\n\n`);
  writeFileSync(join(listDir, 'todo-agent.json'), JSON.stringify({
    ask: {
      engines: [
        { id: 'claude', model: 'claude-opus-5-5', effort: 'medium' },
        { id: 'codex', model: 'gpt-6.3-astra', effort: 'high', tier: 'fast' },
      ],
      read: [project],
      deny: ['**/secret*.yml'],
      notes: 'Read README first.',
    },
  }));
  writeScript(bin, 'claude', fakeClaude);
  writeScript(bin, 'codex', fakeCodex);
  process.env.PATH = `${bin}:${dirname(process.execPath)}:/usr/bin:/bin`;
  process.env.CHAT_LOG = log;
  process.env.CHAT_READ = join(project, 'README.md');
  delete process.env.SDLC_TODO_AGENT;
  delete process.env.SDLC_TODO_WORKSPACE;
  process.env.CLAUDECODE = '1';
  return {
    root, bin, project, file, listDir,
    calls: () => (existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').map(l => JSON.parse(l)) : []),
  };
}

const after = (args, flag) => args[args.indexOf(flag) + 1];

test('Claude advisor chat uses read-only flags, streams events, and resumes per-advisor session on turn 2', posix, async t => {
  const env = setupEnv(t);
  const events1 = [];
  const r1 = await advisorChat.run(env.file, {
    thread: 'room:roundtable', threadName: '#경영-라운드테이블', text: '@ceo 첫 질문이에요', lang: 'ko',
    advisors: ADVISORS, members: ['ceo', 'it'],
  }, ev => events1.push(ev));

  assert.equal(r1.replies.length, 1);
  assert.equal(r1.replies[0].advisorId, 'ceo');
  assert.equal(r1.replies[0].engine, 'claude');
  assert.equal(r1.replies[0].text, '클로드 조언 답변이에요.');
  assert.deepEqual(r1.replies[0].read, ['README.md']);
  assert.ok(events1.some(e => e.speaker?.advisorId === 'ceo'));
  assert.ok(events1.some(e => e.step?.kind === 'read' && e.step?.name === 'README.md'));
  assert.ok(events1.some(e => typeof e.text === 'string' && e.text.includes('클로드')));

  const [c1] = env.calls();
  assert.equal(c1.name, 'claude');
  assert.ok(c1.args.includes('--restricted'));
  assert.ok(c1.args.includes('--safe-mode'));
  assert.ok(c1.args.includes('--session-id'));
  assert.ok(!c1.args.includes('--resume'));
  assert.ok(!c1.env.includes('CLAUDECODE'));
  const deny = JSON.parse(after(c1.args, '--settings')).permissions.deny;
  assert.ok(deny.includes('Read(**/todo-advisor-chat/**)'));
  assert.ok(deny.includes('Read(**/secret*.yml)'));
  const session1 = after(c1.args, '--session-id');

  // Turn 2 must --resume the exact same Claude session
  await advisorChat.run(env.file, {
    thread: 'room:roundtable', threadName: '#경영-라운드테이블', text: '@ceo 이어서 물어봐요', lang: 'ko',
    advisors: ADVISORS, members: ['ceo', 'it'],
  });
  const calls = env.calls();
  assert.equal(calls.length, 2);
  assert.equal(after(calls[1].args, '--resume'), session1);

  // reset-session preserves visible messages but starts a fresh Claude session on turn 3
  const reset = advisorChat.resetSession(env.file, 'room:roundtable');
  assert.equal(reset.session.activeCount, 0);
  assert.equal(reset.session.messageCount, 4);

  await advisorChat.run(env.file, {
    thread: 'room:roundtable', threadName: '#경영-라운드테이블', text: '@ceo 새 세션 질문', lang: 'ko',
    advisors: ADVISORS, members: ['ceo', 'it'],
  });
  const c3 = env.calls()[2];
  assert.ok(c3.args.includes('--session-id'));
  assert.notEqual(after(c3.args, '--session-id'), session1);
});

test('Codex advisor routing and rolling summary compaction keep long threads bounded', posix, async t => {
  const env = setupEnv(t);
  // Seed > RECENT_WINDOW messages via workspace.json to verify migration + compaction
  const seededMsgs = [];
  for (let i = 1; i <= 20; i++) {
    seededMsgs.push({ id: `m-${i}`, from: i % 2 ? 'me' : 'bot', advisorId: i % 2 ? '' : 'it', text: `이전 대화 ${i}`, at: '09:00' });
  }
  writeFileSync(join(env.listDir, 'workspace.json'), JSON.stringify({
    rooms: [{ id: 'roundtable', name: '#경영-라운드테이블', messages: seededMsgs }],
  }));

  const shown = advisorChat.show(env.file, 'room:roundtable');
  assert.equal(shown.messages.length, 20);

  const out = await advisorChat.run(env.file, {
    thread: 'room:roundtable', threadName: '#경영-라운드테이블', text: '@it 보안 경계를 점검해 주세요', lang: 'ko',
    advisors: ADVISORS, members: ['ceo', 'it'],
  });
  assert.equal(out.replies[0].engine, 'codex');
  assert.ok(out.summary.includes('이전 대화 1'));
  assert.ok(out.session.summarizedCount >= 4);
  const [call] = env.calls();
  assert.equal(call.name, 'codex');
  assert.match(call.input, /<summary>[\s\S]*이전 대화 1[\s\S]*<\/summary>/);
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

test('HTTP /api/advisor-chat enforces auth/validation and streams NDJSON identically on Node and Rust', posix, async t => {
  const env = setupEnv(t);
  const kit = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  const srv = await startWeb({ file: env.file, kit, feed: join(env.root, 'feed.json'), lang: 'ko', onUrl() {}, searchPath: process.env.PATH });
  t.after(() => srv.close());
  const base = srv.url.split('#')[0].replace(/\/$/, '');
  const token = new URLSearchParams(srv.url.split('#')[1] || '').get('t') || '';
  const auth = { 'X-Todo-Token': token };
  const postAuth = { ...auth, Origin: base, 'Content-Type': 'application/json' };

  // Unauthorized blocked
  const unauth = await req(`${base}/api/advisor-chat?thread=room:roundtable`);
  assert.equal(unauth.status, 403);

  // Invalid thread & non-string op blocked identically on Node and Rust
  const bad = await req(`${base}/api/advisor-chat?thread=../etc/passwd`, { headers: auth });
  assert.equal(bad.status, 400);
  const badNewline = await req(`${base}/api/advisor-chat?thread=${encodeURIComponent('room:roundtable\n')}`, { headers: auth });
  assert.equal(badNewline.status, 400);
  const badOp = await req(`${base}/api/advisor-chat`, {
    method: 'POST',
    headers: postAuth,
    body: JSON.stringify({ op: 123, thread: 'room:roundtable', text: 'hi' }),
  });
  assert.equal(badOp.status, 400);

  // Seed workspace.json before clear so we can confirm clear does NOT resurrect seeded history
  writeFileSync(join(env.listDir, 'workspace.json'), JSON.stringify({
    rooms: [{ id: 'roundtable', name: '#경영-라운드테이블', messages: [{ id: 'seed-1', from: 'me', text: '예전 질문', at: '09:00' }] }],
  }));

  // Initial GET show
  const init = await req(`${base}/api/advisor-chat?thread=room:roundtable`, { headers: auth });
  assert.equal(init.status, 200);
  const initJson = JSON.parse(init.body);
  assert.equal(initJson.engines.length, 2);

  // Streaming POST run
  const runRes = await req(`${base}/api/advisor-chat`, {
    method: 'POST',
    headers: postAuth,
    body: JSON.stringify({
      thread: 'room:roundtable',
      threadName: '#경영-라운드테이블',
      text: '@ceo 서버 경유 실시간 응답 테스트',
      lang: 'ko',
      advisors: ADVISORS,
      members: ['ceo', 'it'],
    }),
  });
  assert.equal(runRes.status, 200);
  const frames = runRes.body.split('\n').filter(l => l.trim()).map(l => JSON.parse(l));
  assert.ok(frames.some(f => f.speaker?.advisorId === 'ceo'), 'must emit speaker frame');
  const doneFrame = frames.find(f => f.done);
  assert.ok(doneFrame, 'must end with done frame');
  assert.equal(doneFrame.replies[0].text, '클로드 조언 답변이에요.');

  // Persisted history returned on subsequent GET (1 seeded + 2 new = 3)
  const afterShow = JSON.parse((await req(`${base}/api/advisor-chat?thread=room:roundtable`, { headers: auth })).body);
  assert.equal(afterShow.messages.length, 3);
  assert.equal(afterShow.session.activeCount, 1);

  // reset-session via POST
  const resetRes = await req(`${base}/api/advisor-chat`, {
    method: 'POST',
    headers: postAuth,
    body: JSON.stringify({ op: 'reset-session', thread: 'room:roundtable' }),
  });
  assert.equal(resetRes.status, 200);
  assert.equal(JSON.parse(resetRes.body).session.activeCount, 0);

  // clear via POST
  const clearRes = await req(`${base}/api/advisor-chat`, {
    method: 'POST',
    headers: postAuth,
    body: JSON.stringify({ op: 'clear', thread: 'room:roundtable' }),
  });
  assert.equal(clearRes.status, 200);
  const clearedShow = JSON.parse((await req(`${base}/api/advisor-chat?thread=room:roundtable`, { headers: auth })).body);
  assert.equal(clearedShow.messages.length, 0);
});

test('roundtable convenes 2-3 topic-relevant advisors automatically unless explicitly @mentioned', async () => {
  const { ADVISORS: FULL_ADVISORS, ROOMS, DEFAULT_PREFS } = await import('../todo/workspace/defaults.js');
  assert.equal(DEFAULT_PREFS.lang, 'en');
  const rnd = FULL_ADVISORS.find(a => a.id === 'rnd');
  const proto = FULL_ADVISORS.find(a => a.id === 'proto');
  assert.equal(rnd.model, 'Claude Opus 5.5');
  assert.equal(rnd.effort, 'medium');
  assert.equal(proto.model, 'Claude Opus 5.5');
  assert.equal(proto.effort, 'medium');

  const rt = ROOMS.find(r => r.id === 'roundtable');
  assert.equal(rt.members.length, FULL_ADVISORS.length, 'roundtable seats all advisors');

  const costPanel = advisorChat.selectSpeakers({
    text: '모델 비용 효율과 토큰 한도를 어떻게 줄일까?',
    advisors: FULL_ADVISORS,
    members: rt.members,
    thread: 'room:roundtable',
  }).map(a => a.id);
  assert.deepEqual(costPanel, ['finops', 'ceo', 'it']);

  const crossPanel = advisorChat.selectSpeakers({
    text: '디자인 프로토타입과 마케팅 런칭 전략을 같이 논의해요',
    advisors: FULL_ADVISORS,
    members: rt.members,
    thread: 'room:roundtable',
  }).map(a => a.id);
  assert.equal(crossPanel.length, 3);
  assert.ok(crossPanel.includes('design') && crossPanel.includes('mkt'), `got ${crossPanel}`);

  const generalPanel = advisorChat.selectSpeakers({
    text: '이번 주 가장 먼저 챙길 안건은 무엇일까요?',
    advisors: FULL_ADVISORS,
    members: rt.members,
    thread: 'room:roundtable',
  }).map(a => a.id);
  assert.deepEqual(generalPanel, ['ceo', 'pm', 'it']);

  const directMention = advisorChat.selectSpeakers({
    text: '@qa 이 안건만 단독 검토해 주세요',
    advisors: FULL_ADVISORS,
    members: rt.members,
    thread: 'room:roundtable',
  }).map(a => a.id);
  assert.deepEqual(directMention, ['qa']);

  // Word-boundary routing: substrings like roi in Android, test in latest, deal in ideal must not misroute
  const androidPanel = advisorChat.selectSpeakers({
    text: 'How should we improve our Android app?',
    advisors: FULL_ADVISORS,
    members: rt.members,
    thread: 'room:roundtable',
  }).map(a => a.id);
  assert.ok(!androidPanel.includes('finops'), `Android should not match roi -> finops, got ${androidPanel}`);
  assert.ok(androidPanel.includes('it'), `Android app should include @it, got ${androidPanel}`);

  const latestRoadmap = advisorChat.selectSpeakers({
    text: 'What is our latest roadmap priority?',
    advisors: FULL_ADVISORS,
    members: rt.members,
    thread: 'room:roundtable',
  }).map(a => a.id);
  assert.deepEqual(latestRoadmap, ['pm', 'ceo', 'design']);

  const idealLaunch = advisorChat.selectSpeakers({
    text: 'What is the ideal launch plan?',
    advisors: FULL_ADVISORS,
    members: rt.members,
    thread: 'room:roundtable',
  }).map(a => a.id);
  assert.equal(idealLaunch[0], 'mkt');

  // Custom roundtable subset where a matched topic only hits CEO still convenes >= 2 advisors
  const customSubset = advisorChat.selectSpeakers({
    text: 'hiring plan',
    advisors: FULL_ADVISORS,
    members: ['ceo', 'pm', 'it'],
    thread: 'room:roundtable',
  }).map(a => a.id);
  assert.ok(customSubset.length >= 2 && customSubset.includes('ceo'), `expected >=2 speakers with ceo, got ${customSubset}`);
});

test('roundtable preserves Claude --resume session for an advisor even when co-panelists change', posix, async t => {
  const env = setupEnv(t);
  const panelAdvisors = [
    { id: 'ceo', name: 'Executive CEO', handle: '@ceo', division: 'Strategy', model: 'Claude Opus 5.5', effort: 'high', specialty: 'Priorities', persona: 'Lead' },
    { id: 'finops', name: 'FinOps', handle: '@finops', division: 'Ops', model: 'Claude Opus 5.5', effort: 'medium', specialty: 'Cost', persona: 'Budget' },
    { id: 'pm', name: 'Product / PM', handle: '@pm', division: 'Product', model: 'Claude Opus 5.5', effort: 'medium', specialty: 'Roadmap', persona: 'Scope' },
  ];

  // Turn 1: cost question -> [@finops, @ceo]
  await advisorChat.run(env.file, {
    thread: 'room:roundtable', threadName: '#roundtable', text: 'budget cost plan', lang: 'en', advisors: panelAdvisors, members: ['ceo', 'finops', 'pm'],
  }, () => {});
  // Turn 2: roadmap question -> [@pm, @ceo] (different co-panelist, same @ceo!)
  await advisorChat.run(env.file, {
    thread: 'room:roundtable', threadName: '#roundtable', text: 'roadmap priority', lang: 'en', advisors: panelAdvisors, members: ['ceo', 'finops', 'pm'],
  }, () => {});

  const calls = env.calls();
  const ceoCalls = calls.filter(c => c.args.some(a => a.includes('Executive CEO')));
  assert.equal(ceoCalls.length, 2, 'CEO should answer on both turns');
  assert.ok(ceoCalls[0].args.includes('--session-id'), 'turn 1 starts new Claude session');
  assert.ok(ceoCalls[1].args.includes('--resume'), 'turn 2 must resume CEO Claude session despite co-panelist change');
  assert.match(ceoCalls[1].input, /Roundtable panel on this turn:.*@pm.*@ceo/);
});
