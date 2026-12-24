// The controls of the score demo: every example leads to the decision its label promises, and no control
// can build results the script would never see.
import test from 'node:test';
import assert from 'node:assert/strict';
import { LAB_COPY } from '../docs/lab/copy.mjs';
import { score } from '../docs/lab/rules.mjs';
import * as lab from '../docs/lab/state.mjs';
import { pickLanguage } from '../docs/language.mjs';

const decide = state => score(lab.toResults(state), state.returns).rule;

test('each example shows the rule it is named after', () => {
  assert.deepEqual(Object.fromEntries(Object.keys(lab.PRESETS).map(name => [name, decide(lab.preset(name))])), {
    code: 'code-failed', optional: 'optional-blocked', pass: 'threshold', repeated: 'repeated', plan: 'plan-wrong',
    required: 'blocked', threshold: 'threshold', cap: 'cap-build'
  });
  assert.equal(lab.toResults(lab.preset('threshold')).length, 20);
});

test('an example can be changed without changing the example', () => {
  lab.preset('code').rows[0].outcome = 'plan';
  assert.equal(lab.preset('code').rows[0].outcome, 'pass');
});

test('the last required scenario stays required', () => {
  let state = lab.preset('pass');
  for (const id of ['S1', 'S2', 'S3']) state = lab.setMust(state, id, false);
  assert.deepEqual(state.rows.map(row => row.must), [false, false, true, false]);
  assert.ok(lab.isLastMust(state, 'S3'));
});

test('a failure in the last round means Build got the work back at least once', () => {
  const failed = lab.setFailedBefore(lab.preset('code'), 'S2', true);
  assert.equal(failed.returns.build, 1);
  assert.equal(decide(failed), 'repeated');
  assert.equal(lab.setReturns(failed, 'build', 0).rows[1].failedBefore, false);
  assert.equal(lab.setOutcome(failed, 'S2', 'pass').rows[1].failedBefore, false);
});

test('counts stay inside their limits', () => {
  const state = lab.preset('pass');
  assert.equal(lab.setExtra(state, -1).extra, 0);
  assert.equal(lab.setExtra(state, 999).extra, lab.MAX_EXTRA);
  assert.equal(lab.setReturns(state, 'plan', 9).returns.plan, 3);
});

test('every rule, example and scenario has words in both languages', () => {
  const rules = ['plan-wrong', 'repeated', 'threshold', 'optional-blocked', 'blocked', 'code-failed', 'cap-plan', 'cap-build'];
  for (const copy of Object.values(LAB_COPY)) {
    assert.deepEqual(Object.keys(copy.verdict).sort(), [...rules].sort());
    assert.deepEqual(Object.keys(copy.preset).sort(), Object.keys(lab.PRESETS).sort());
    assert.deepEqual(Object.keys(copy.scenario), lab.preset('pass').rows.map(row => row.id));
  }
  assert.deepEqual(Object.keys(LAB_COPY.ko), Object.keys(LAB_COPY.en));
});

test('language: the address wins, then the saved choice, then the browser', () => {
  assert.equal(pickLanguage({ search: '?lang=ko', saved: 'en', browser: 'en-US' }), 'ko');
  assert.equal(pickLanguage({ search: '?lang=xx', saved: 'en', browser: 'ko-KR' }), 'en');
  assert.equal(pickLanguage({ saved: 'junk', browser: 'ko' }), 'ko');
  assert.equal(pickLanguage({ browser: 'fr-FR' }), 'en');
});
