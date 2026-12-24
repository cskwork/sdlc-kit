// What `sdlc.sh score` decides, as a pure function for the score demo on the site.
// sdlc.sh stays the authority: tests/site-score.test.mjs runs the same rows through both and compares every line.
// Left out: the opt-in SDLC_LOCAL_REPAIRS route and rows QA added outside the approved plan.

export const RETURN_CAP = 3;
export const DELIVER_PERCENT = 95;

const ids = rows => rows.map(row => row.id);

// rows: [{ id, must, result: 'PASS' | 'FAIL' | 'BLOCKED', cause: 'code' | 'plan', failedBefore }]
//   failedBefore: the row failed in the last scored round and has not passed since.
// returns: how often the work already went back, { plan, build }.
export function score(rows, returns = { plan: 0, build: 0 }) {
  const musts = rows.filter(row => row.must);
  if (!musts.length) throw new Error('A plan needs at least one must scenario');
  const passed = rows.filter(row => row.result === 'PASS').length;
  const mustPassed = musts.filter(row => row.result === 'PASS').length;
  const fails = rows.filter(row => row.result === 'FAIL');
  const planFails = fails.filter(row => row.cause === 'plan');
  const codeFails = fails.filter(row => row.cause !== 'plan');
  const repeated = codeFails.filter(row => row.failedBefore);
  const blocked = rows.filter(row => row.result === 'BLOCKED');
  // A blocked row the script does not ship as merely "not verified".
  const held = blocked.filter(row => row.must || row.failedBefore);
  const everyMust = mustPassed === musts.length;
  const notVerified = blocked.length ? `; not verified: ${ids(blocked).join(' ')}` : '';

  let decision;
  if (planFails.length) {
    decision = { route: 'plan', rule: 'plan-wrong', reason: `plan failures: ${ids(planFails).join(',')}` };
  } else if (repeated.length) {
    decision = { route: 'plan', rule: 'repeated', reason: `${ids(repeated).join(',')} failed again after a build return` };
  } else if (everyMust && passed * 100 >= DELIVER_PERCENT * rows.length) {
    decision = { route: 'deliver', rule: 'threshold', reason: `every must PASS; threshold met${notVerified}` };
  } else if (everyMust && !fails.length && !held.length) {
    decision = { route: 'deliver', rule: 'optional-blocked', reason: `every must PASS${notVerified}` };
  } else if (!fails.length || blocked.some(row => row.must)) {
    const why = held.map(row => `${row.id}(${row.must ? 'must' : 'failed before'})`).join(' ');
    decision = { route: 'human', rule: 'blocked', reason: `BLOCKED scenarios need the human: ${why}` };
  } else {
    decision = { route: 'build', rule: 'code-failed', reason: `code failures: ${ids(codeFails).join(',')}` };
  }

  return {
    ...capped(decision, returns, codeFails),
    passed, total: rows.length, percent: (passed * 100 / rows.length).toFixed(1),
    mustPassed, mustTotal: musts.length,
    fails: fails.map(row => `${row.id}(${row.cause === 'plan' ? 'plan' : 'code'})`), blocked: ids(blocked)
  };
}

// The fourth return of one kind stops for a person instead.
function capped(decision, returns, codeFails) {
  const { route, reason } = decision;
  if (route !== 'plan' && route !== 'build') return decision;
  if (returns[route] >= RETURN_CAP) {
    return { route: 'human', rule: `cap-${route}`, reason: `cap: ${RETURN_CAP} returns to ${route}; ${reason}` };
  }
  const count = `return ${returns[route] + 1}/${RETURN_CAP}`;
  return { ...decision, reason: route === 'plan' ? `${count}; ${reason}` : `${count}: ${ids(codeFails).join(' ')}` };
}

// The four lines `sdlc.sh score` prints.
export function scoreLines(result) {
  return [
    `SCORE ${result.passed}/${result.total} (${result.percent}%) · must ${result.mustPassed}/${result.mustTotal}`,
    `FAIL ${result.fails.join(' ') || 'none'}`,
    `BLOCKED ${result.blocked.join(' ') || 'none'}`,
    `ROUTE ${result.route} — ${result.reason}`
  ];
}
