// What the score demo holds and how each control changes it. Pure: tests/site-lab.test.mjs covers it.
import { RETURN_CAP } from './rules.mjs';

export const MAX_EXTRA = 40;
const clamp = (value, max) => Math.min(max, Math.max(0, value));
const row = (id, must, outcome = 'pass', failedBefore = false) => ({ id, must, outcome, failedBefore });

// outcome: 'pass' | 'code' (failed, the change is wrong) | 'plan' (failed, the plan was wrong) | 'blocked' (could not run)
const rows = (...outcomes) => ['S1', 'S2', 'S3', 'S4'].map((id, i) => row(id, i < 3, ...[outcomes[i] ?? 'pass'].flat()));
export const PRESETS = {
  code: { rows: rows('pass', 'code', 'pass', 'blocked'), extra: 0, returns: { plan: 0, build: 0 } },
  optional: { rows: rows('pass', 'pass', 'pass', 'blocked'), extra: 0, returns: { plan: 0, build: 1 } },
  pass: { rows: rows(), extra: 0, returns: { plan: 0, build: 0 } },
  repeated: { rows: rows('pass', ['code', true]), extra: 0, returns: { plan: 0, build: 1 } },
  plan: { rows: rows('pass', 'pass', 'plan'), extra: 0, returns: { plan: 0, build: 0 } },
  required: { rows: rows('pass', 'pass', 'blocked'), extra: 0, returns: { plan: 0, build: 0 } },
  threshold: { rows: rows('pass', 'pass', 'pass', 'code'), extra: 16, returns: { plan: 0, build: 0 } },
  cap: { rows: rows('pass', 'code'), extra: 0, returns: { plan: 0, build: RETURN_CAP } }
};
export const FIRST_PRESET = 'code';
export const preset = name => structuredClone(PRESETS[name]);

const canRepeat = outcome => outcome === 'code' || outcome === 'blocked';
const changeRow = (state, id, change) => ({ ...state, rows: state.rows.map(item => item.id === id ? { ...item, ...change } : item) });
// A row can only have failed before if Build already got the work back once.
const settle = state => state.rows.some(item => item.failedBefore) && state.returns.build === 0
  ? { ...state, returns: { ...state.returns, build: 1 } } : state;

export function setOutcome(state, id, outcome) {
  const item = state.rows.find(other => other.id === id);
  return changeRow(state, id, { outcome, failedBefore: item.failedBefore && canRepeat(outcome) });
}
export const setFailedBefore = (state, id, failedBefore) => settle(changeRow(state, id, { failedBefore }));
export function setMust(state, id, must) {
  const next = changeRow(state, id, { must });
  // A plan without a required scenario cannot be approved, so the last one stays required.
  return next.rows.some(item => item.must) ? next : state;
}
export const isLastMust = (state, id) => state.rows.filter(item => item.must).every(item => item.id === id);
export const setExtra = (state, extra) => ({ ...state, extra: clamp(extra, MAX_EXTRA) });
export function setReturns(state, kind, count) {
  const next = { ...state, returns: { ...state.returns, [kind]: clamp(count, RETURN_CAP) } };
  if (next.returns.build > 0) return next;
  return { ...next, rows: next.rows.map(item => ({ ...item, failedBefore: false })) };
}
export const showsRepeat = item => canRepeat(item.outcome);

// The rows score() reads: the four editable ones and the optional ones that passed.
export function toResults(state) {
  const results = { pass: ['PASS', ''], code: ['FAIL', 'code'], plan: ['FAIL', 'plan'], blocked: ['BLOCKED', ''] };
  const edited = state.rows.map(({ id, must, outcome, failedBefore }) => {
    const [result, cause] = results[outcome];
    return { id, must, result, cause, failedBefore };
  });
  const extra = Array.from({ length: state.extra }, (_, i) =>
    ({ id: `S${state.rows.length + i + 1}`, must: false, result: 'PASS', cause: '', failedBefore: false }));
  return [...edited, ...extra];
}
