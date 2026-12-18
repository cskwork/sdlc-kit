// A decision card shows what each choice does: the brief's options (brief.md's `## Options`, the factory's
// `## 선택지 …`, or a question block's `- [ ] label — why`) matched to the item's choices, with the AI's pick,
// what waits on the answer and what the pick assumes.
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { briefOptions, buildDecisionModel, decisionOptions } from '../todo/workspace/decision-view.mjs';

const factoryBrief = `# [결정 D1] 운영 승격

## At a glance
- **Your call:** 검수를 마친 A-1을 언제 운영에 올릴까요?
- **Holds up:** 아침 보고서의 실행 대기
- **AI pick:** 다음 정기 반영까지 기다림 — 검수 전 티켓도 함께 나갑니다.
- **Assumes:** 정기 반영이 다음 주에 있다; 검수 전 티켓이 stg에 있다
- **Why:** 지금 올리면 검수 전 티켓도 함께 나갑니다.

## 선택지 (번호로 답)
1. **지금 운영 승격** — 승격을 요청하면 에이전트가 범위를 보고합니다.
2. **다음 정기 반영까지 기다림** (AI 권장) — 답은 기록만 됩니다.
3. **일부 티켓 빼고 승격** — 뺄 티켓과 함께 요청합니다.

## 답하는 법
번호로 답하세요.
`;

test('the factory\'s numbered options keep their labels, what each does and the AI\'s pick', () => {
  assert.deepEqual(briefOptions(factoryBrief).map(o => [o.label, o.desc, o.recommended]), [
    ['지금 운영 승격', '승격을 요청하면 에이전트가 범위를 보고합니다.', false],
    ['다음 정기 반영까지 기다림', '답은 기록만 됩니다.', true],
    ['일부 티켓 빼고 승격', '뺄 티켓과 함께 요청합니다.', false],
  ]);
});

test('brief.md options carry pros and cons; template placeholders are no options', () => {
  const brief = '## Options\n1. **Local** — keep it here\n   Pros: no server; fast\n   Cons: lost on reinstall\n2. **Server** (AI pick) — keep it there\n';
  assert.deepEqual(briefOptions(brief), [
    { label: 'Local', desc: 'keep it here', pros: ['no server', 'fast'], cons: ['lost on reinstall'], recommended: false },
    { label: 'Server', desc: 'keep it there', pros: [], cons: [], recommended: true },
  ]);
  assert.deepEqual(briefOptions('## Options\n1. **<label>** — <what it does>\n'), []);
  assert.deepEqual(briefOptions('## Options\n1. **Ship now** — today\n   Pros: fast\n2. **<label>** — <what>\n   Pros: <item>; <item>\n   Cons: risky\n'),
    [{ label: 'Ship now', desc: 'today', pros: ['fast'], cons: [], recommended: false }], "a template option's lines stay with it");
  assert.deepEqual(briefOptions('## Options\n1. **A** — a\n   Pros: <item>; quick\n').map(o => o.pros), [['quick']]);
  assert.deepEqual(briefOptions('## Options\n1. **Keep** — keep it\n- Pros: safe; quick\n- Cons: slow\n2. **Drop** — drop it\n').map(o => [o.label, o.pros, o.cons]),
    [['Keep', ['safe', 'quick'], ['slow']], ['Drop', [], []]], 'unindented Pros and Cons bullets are no options');
  assert.deepEqual(briefOptions('## Background\n1. **Not an option** — prose\n'), []);
  assert.deepEqual(briefOptions('## Options considered\n- Chosen: keep the cache\n- Rejected: drop the cache — slower\n'), [], "PLAN.md's record is no options list");
});

test('question-block options: `- [ ] label — why` and a Recommended line', () => {
  const brief = '## Options\n- [ ] Nowhere — silent loss, as today\n- [ ] Local only — cheap\n\nRecommended: Local only\n';
  assert.deepEqual(briefOptions(brief).map(o => [o.label, o.desc, o.recommended]), [
    ['Nowhere', 'silent loss, as today', false],
    ['Local only', 'cheap', true],
  ]);
});

test('choices meet their options by label, else by order; values stay verbatim', () => {
  const options = briefOptions(factoryBrief);
  const byLabel = decisionOptions({ choices: ['일부 티켓 빼고 승격', '지금 운영 승격', '다음 정기 반영까지 기다림'], options, kind: 'choice' });
  const first = c => c.desc.split(' ')[0];
  assert.deepEqual(byLabel.map(c => [c.value, first(c), c.recommended]), [
    ['일부 티켓 빼고 승격', '뺄', false], ['지금 운영 승격', '승격을', false], ['다음 정기 반영까지 기다림', '답은', true],
  ]);
  const byOrder = decisionOptions({ choices: ['1', '2', '3'], options, kind: 'choice', pickIdx: 0 });
  assert.deepEqual(byOrder.map(c => [c.value, c.label, first(c), c.recommended]), [
    ['1', '1', '승격을', true], ['2', '2', '답은', false], ['3', '3', '뺄', false],
  ], "the item's own pick wins over the brief's marker: one AI pick");
  assert.deepEqual(decisionOptions({ choices: ['a', 'b'], options, kind: 'choice' }).map(c => c.desc), ['', ''], 'no guess when the counts differ');
  const crossed = briefOptions('## Options\n1. **Hold off** — wait a week for QA\n2. **Go ahead** (AI pick) — release today\n');
  assert.deepEqual(decisionOptions({ choices: ['Approve', 'Hold'], options: crossed, kind: 'choice' }).map(c => [c.value, c.desc, c.recommended]),
    [['Approve', '', false], ['Hold', 'wait a week for QA', false]], 'one label match: the rest are not paired by order');
  assert.deepEqual(decisionOptions({ choices: ['A', 'A b'], options: briefOptions('## Options\n1. **A b** — ab\n2. **C** — c\n'), kind: 'choice' }).map(c => c.desc),
    ['', 'ab'], 'an exact match is not taken by an earlier prefix');
  assert.deepEqual(decisionOptions({ choices: [], options, kind: 'reply' }).map(c => c.value), ['지금 운영 승격', '다음 정기 반영까지 기다림', '일부 티켓 빼고 승격']);
  assert.deepEqual(decisionOptions({ choices: [], options, kind: 'command' }), []);
  assert.deepEqual(decisionOptions({ choices: ['x'], options, kind: 'gate' }), []);
});

test('the card model: holds-up fact, the pick\'s assumptions, and the brief\'s question above the option cards', () => {
  const item = {
    id: 'abc123', title: '[결정 D1] 운영 승격', brief: '/abs/D1.brief.md',
    waiting: '1) 지금 운영 승격 · 2) 다음 정기 반영까지 기다림 · 3) 일부 티켓 빼고 승격 — 번호로 답',
    choices: ['지금 운영 승격', '다음 정기 반영까지 기다림', '일부 티켓 빼고 승격'], pick: 2, events: [],
  };
  const dm = buildDecisionModel({ item, art: { markdown: factoryBrief }, lang: 'ko' });
  assert.equal(dm.kind, 'choice');
  assert.equal(dm.askText, '검수를 마친 A-1을 언제 운영에 올릴까요?');
  assert.deepEqual(dm.contextFacts[0], { label: '막고 있는 일', text: '아침 보고서의 실행 대기' });
  assert.deepEqual(dm.recommendation.assumes, ['정기 반영이 다음 주에 있다', '검수 전 티켓이 stg에 있다']);
  assert.deepEqual(dm.optionCards.map(c => [c.value, c.recommended]), [
    ['지금 운영 승격', false], ['다음 정기 반영까지 기다림', true], ['일부 티켓 빼고 승격', false],
  ]);
  const template = readFileSync(new URL('../todo/brief.md', import.meta.url), 'utf8');
  const unfilled = buildDecisionModel({ item, art: { markdown: template.replace('<the recommended answer — one-line reason>', '다음 정기 반영까지 기다림 — 이유') }, lang: 'ko' });
  assert.equal(unfilled.recommendation.assumes, undefined, "the template's own Assumes line is no assumption");
  const bare = buildDecisionModel({ item: { ...item, brief: '' }, art: null, lang: 'ko' });
  assert.equal(bare.optionCards.every(c => !c.desc), true, 'without a brief the cards add nothing');
  assert.match(bare.askText, /번호로 답/);
});

test("another machine's gated item keeps its reply box: a reply there is feedback, approval stays on that machine", () => {
  const app = readFileSync(new URL('../todo/workspace/app.js', import.meta.url), 'utf8');
  const peer = app.slice(app.indexOf('function renderPeerDetail('), app.indexOf('function renderDecisionDetail('));
  assert.match(peer, /const canAnswer = answerHere;/);
  assert.match(peer, /!answerHere \? [^\n]*peers\.answerThere[^\n]*: gate \? [^\n]*peers\.approveThere/);
  assert.match(peer, /\$\{canAnswer \? `\s*<div class="composer-box">\s*<form class="field-row" data-form="peer-reply"/);
});

test('an sdlc work document shown without a brief gives no option cards to send', () => {
  const plan = readFileSync(new URL('../templates/PLAN.md', import.meta.url), 'utf8').replace('<approach, why>', 'keep the cache, simpler')
    + '\n## Options\n1. **Ship** — today\n2. **Wait** — next week\n';
  const item = { id: 'abc124', title: 'Deliver', status: 'waiting', waiting: 'which way?', sdlc: { slug: 's', phase: 'deliver', state: 'NEEDS-HUMAN', action: 'delivery needs the human' }, events: [] };
  assert.deepEqual(buildDecisionModel({ item, art: { markdown: plan }, lang: 'en' }).optionCards, []);
  assert.equal(buildDecisionModel({ item: { ...item, brief: '/abs/b.md' }, art: { markdown: plan }, lang: 'en' }).optionCards.length, 2, 'a brief still gives its options');
});
