// Stage definitions for existing CLI prototype goals only. No timers, I/O or board mutations.
export const AUTO_STAGES = [
  { id: 'strategy_research', order: 1, phase: 'intent', label: '1차 · 전략 수립 · 정보 수집', shortLabel: '1차 전략·조사', auto: true, steps: [
    { id: 'strategy', advisorId: 'ceo', model: 'Claude Opus 5.5', effort: 'high', title: '목표 우선순위와 성공 기준 확정', handoffTo: 'rnd' },
    { id: 'research', advisorId: 'rnd', model: 'Claude Opus 5.5', effort: 'medium', title: '시장·기술·레포 근거 수집 및 대안 비교', handoffTo: 'pm' },
    { id: 'spec', advisorId: 'pm', model: 'Claude Opus 5.5', effort: 'medium', title: '핵심 사용자 동선과 완료 기준 정리', handoffTo: 'finops' },
    { id: 'budget', advisorId: 'finops', model: 'GPT-6.3 Astra', effort: 'high', title: '토큰·모델 예산 상한 배분', handoffTo: 'design' },
  ] },
  { id: 'prototype_build', order: 2, phase: 'plan', label: '2차 · 디자인 · 프로토타입 구현', shortLabel: '2차 프로토타입', auto: true, steps: [
    { id: 'design', advisorId: 'design', model: 'Claude Opus 5.5', effort: 'medium', title: '인터랙티브 디자인 프로토타입 설계', handoffTo: 'proto' },
    { id: 'prototype', advisorId: 'proto', model: 'Claude Opus 5.5', effort: 'medium', title: '동작 프로토타입 구현 및 실측 데이터 연결', handoffTo: 'qa' },
    { id: 'proto-qa', advisorId: 'qa', model: 'GPT-6.3 Astra', effort: 'high', title: '프로토타입 1차 동작·접근성 점검', handoffTo: null },
  ] },
  { id: 'prototype_gate', order: 3, phase: 'plan', label: '프로토타입 보완 · 승인 대기', shortLabel: '프로토타입 승인', auto: false, steps: [] },
  { id: 'full_auto_delivery', order: 4, phase: 'build', label: '3차 · 완전 구현 · 검증 · 출시 · 마케팅 (풀 자동)', shortLabel: '구현·출시·마케팅', auto: true, steps: [
    { id: 'implement', advisorId: 'it', model: 'GPT-6.3 Astra', effort: 'high', title: '본 구현 · 보안 · 인프라 구성', handoffTo: 'qa' },
    { id: 'verify', advisorId: 'qa', model: 'GPT-6.3 Astra', effort: 'high', title: '자동 검증 및 독립 릴리스 심사 판정', handoffTo: 'it' },
    { id: 'release', advisorId: 'it', model: 'GPT-6.3 Astra', effort: 'high', title: '웹·앱 빌드 및 출시 패키징', handoffTo: 'mkt' },
    { id: 'marketing', advisorId: 'mkt', model: 'Claude Opus 5.5', effort: 'medium', title: '런칭 영상·SNS 포스팅 콘텐츠 제작 및 배포 준비', handoffTo: 'sales' },
    { id: 'outreach', advisorId: 'sales', model: 'Claude Opus 5.5', effort: 'medium', title: '파트너·고객 안내 메시지 및 체험 링크 정리', handoffTo: 'finops' },
    { id: 'wrapup', advisorId: 'ceo', model: 'Claude Opus 5.5', effort: 'high', title: '비용·성과 정산 및 최종 목표 완료 보고', handoffTo: null },
  ] },
  { id: 'completed', order: 5, phase: 'done', label: '목표 달성 완료', shortLabel: '완료', auto: true, steps: [] },
];
export const stageById = id => AUTO_STAGES.find(s => s.id === id) || AUTO_STAGES[0];
export function requestPrototypeRevision(goal, feedback = '', now = new Date().toISOString()) {
  if (!goal || goal.stage !== 'prototype_gate' || goal.prototypeApprovedAt) return false;
  goal.revision = (goal.revision || 1) + 1;
  goal.prototypeApprovedAt = null;
  delete goal.blockedReason;
  goal.lastFeedback = String(feedback || '').trim();
  goal.stage = 'prototype_build';
  goal.status = 'running';
  goal.updatedAt = now;
  const protoSubs = goal.subtasks.filter(s => s.stageId === 'prototype_build');
  protoSubs.forEach((s, i) => {
    delete s.evidence;
    delete s.simulated;
    delete s.blockedReason;
    delete s.prototypePending;
    s.status = i === 0 ? 'working' : 'queued';
    s.stepRatio = i === 0 ? '1/3' : '0/3';
    s.currentStep = i === 0 ? `v${goal.revision} 보완 반영 중` : '보완 산출물 대기';
    s.logTail = [...(s.logTail || []), `[보완 v${goal.revision}] ${goal.lastFeedback || '프로토타입 보완 요청 반영'}`];
  });
  return true;
}

export function approvePrototypeAndLaunch(goal, note = '', now = new Date().toISOString()) {
  if (!goal || goal.stage !== 'prototype_gate' || goal.prototypeApprovedAt) return false;
  goal.prototypeApprovedAt = now;
  if (goal.executionMode !== 'real') goal.stage = 'full_auto_delivery';
  goal.status = 'running';
  delete goal.blockedReason;
  goal.updatedAt = now;
  goal.autoDecisions.push({
    at: now,
    by: 'human',
    summary: `프로토타입 v${goal.revision} 승인${note ? ` — ${note}` : ''} → 풀 자동 구현·출시·마케팅 시작`,
  });
  const deliverySubs = goal.subtasks.filter(s => s.stageId === 'full_auto_delivery');
  deliverySubs.forEach((s, i) => {
    delete s.blockedReason;
    delete s.evidence;
    s.status = i === 0 ? 'working' : 'queued';
    s.stepRatio = i === 0 ? '1/3' : '0/3';
    s.currentStep = i === 0 ? `${s.title} 진행 중` : '앞 단계 산출물 대기';
  });
  return true;
}
