// The words of the score demo in both languages. Numbers and scenario IDs are filled in by view.mjs.
export const LAB_COPY = {
  en: {
    presets: 'Start from an example',
    preset: { code: 'The change is wrong', optional: 'An optional check could not run', pass: 'Everything passed', repeated: 'The same failure twice', plan: 'The plan was wrong', required: 'A required check could not run', threshold: 'One of 20 failed', cap: 'Build returned three times' },
    results: 'Results from the tester',
    scenario: { S1: 'The download has a heading and one line per product', S2: 'A product name with a comma stays in one column', S3: 'The old report looks the same as before', S4: 'The file opens in a spreadsheet app' },
    outcomeLabel: id => `Result of ${id}`,
    outcome: { pass: 'Passed', code: 'Failed: the change is wrong', plan: 'Failed: the plan was wrong', blocked: 'Could not run' },
    must: 'Required', lastMust: 'A plan needs at least one required scenario.', repeat: 'It also failed last round',
    extra: 'More optional scenarios that passed', plan: 'Earlier returns to Plan', build: 'Earlier returns to Build',
    less: label => `${label}: one fewer`, more: label => `${label}: one more`, reset: 'Start over',
    decision: 'Decision', destination: { plan: 'Plan', build: 'Build', deliver: 'Deliver', human: 'A person' },
    verdict: {
      'plan-wrong': ['Back to Plan', 'The plan itself was wrong, so fixing the code would not help. This is checked before anything else.'],
      repeated: ['Back to Plan', 'The same scenario failed again after a fix. The script stops trusting the approach and asks for a new plan.'],
      threshold: ['Deliver', r => `Every required scenario passed, and ${r.percent}% of all scenarios did. 95% is enough.${r.fails.length ? ' The optional failure is reported as a known issue.' : ''}${r.blocked.length ? ' What could not run is listed as not verified.' : ''}`],
      'optional-blocked': ['Deliver', r => `Every required scenario passed and nothing failed. ${r.blocked.join(', ')} could not run and is listed as not verified, never as passed.`],
      blocked: ['A person decides', 'Something that matters could not be tried. The AI may not call it passed, so the work waits for you.'],
      'code-failed': ['Back to Build', r => `The change is wrong. It goes back to be fixed, reviewed and tested again. This is return ${r.returns.build + 1} of 3.`],
      'cap-plan': ['A person decides', 'The plan already came back three times. The work stops instead of going round again.'],
      'cap-build': ['A person decides', 'The change already came back three times. The work stops instead of going round again.']
    },
    output: 'What the script prints'
  },
  ko: {
    presets: '예시에서 시작하기',
    preset: { code: '변경이 틀렸을 때', optional: '선택 항목을 못 해 봤을 때', pass: '모두 통과했을 때', repeated: '같은 실패가 두 번 났을 때', plan: '계획이 틀렸을 때', required: '필수 항목을 못 해 봤을 때', threshold: '20개 중 하나가 실패했을 때', cap: '만들기로 세 번 돌아왔을 때' },
    results: '시험 담당이 낸 결과',
    scenario: { S1: '내려받은 파일에 제목 줄과 상품별 한 줄이 있다', S2: '쉼표가 든 상품 이름이 한 칸에 들어간다', S3: '기존 보고서는 전과 똑같다', S4: '파일이 스프레드시트 앱에서 열린다' },
    outcomeLabel: id => `${id}의 결과`,
    outcome: { pass: '통과', code: '실패: 변경이 틀림', plan: '실패: 계획이 틀림', blocked: '실행하지 못함' },
    must: '필수', lastMust: '계획에는 필수 시나리오가 하나 이상 필요합니다.', repeat: '지난번에도 실패함',
    extra: '통과한 선택 시나리오 추가', plan: '지금까지 계획으로 돌아간 횟수', build: '지금까지 만들기로 돌아간 횟수',
    less: label => `${label}: 하나 줄이기`, more: label => `${label}: 하나 늘리기`, reset: '처음으로',
    decision: '판정', destination: { plan: '계획', build: '만들기', deliver: '납품', human: '사람' },
    verdict: {
      'plan-wrong': ['계획으로 돌아갑니다', '계획 자체가 틀렸으므로 코드를 고쳐도 소용이 없습니다. 이 경우를 가장 먼저 확인합니다.'],
      repeated: ['계획으로 돌아갑니다', '고친 뒤에도 같은 시나리오가 다시 실패했습니다. 방법이 맞지 않다고 보고 계획을 새로 세우게 합니다.'],
      threshold: ['납품합니다', r => `필수 시나리오가 모두 통과했고 전체의 ${r.percent}%가 통과했습니다. 기준은 95%입니다.${r.fails.length ? ' 실패한 선택 시나리오는 알려진 문제로 보고합니다.' : ''}${r.blocked.length ? ' 실행하지 못한 항목은 확인하지 못함으로 적습니다.' : ''}`],
      'optional-blocked': ['납품합니다', r => `필수 시나리오가 모두 통과했고 실패가 없습니다. 실행하지 못한 ${r.blocked.join(', ')}는 통과가 아니라 확인하지 못함으로 적습니다.`],
      blocked: ['사람이 정합니다', '중요한 것을 시험해 보지 못했습니다. AI가 통과로 처리할 수 없으므로 작업이 사람을 기다립니다.'],
      'code-failed': ['만들기로 돌아갑니다', r => `변경이 틀렸습니다. 고치고, 다시 검토받고, 다시 시험합니다. 세 번 중 ${r.returns.build + 1}번째 되돌아가기입니다.`],
      'cap-plan': ['사람이 정합니다', '계획으로 이미 세 번 돌아갔습니다. 같은 일을 되풀이하지 않고 멈춥니다.'],
      'cap-build': ['사람이 정합니다', '만들기로 이미 세 번 돌아갔습니다. 같은 일을 되풀이하지 않고 멈춥니다.']
    },
    output: '스크립트가 출력하는 내용'
  }
};
