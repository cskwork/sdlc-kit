// Workspace defaults: advisors, common skills, chat rooms and schedules a fresh workspace.json starts with,
// plus the pure helpers that turn a goal into role subtasks and answer a chat from the live to-do state.
// Nothing here talks to the server; app.js merges these with the saved state and persists the result.

export const MENU_IDS = ['inbox', 'board', 'wiki', 'advisors', 'prototypes', 'fullqa', 'automation', 'skills'];
export const PINNED_MENUS = ['inbox', 'board'];
export const MENU_LABEL = { inbox: '결정', board: '할 일', wiki: '위키', advisors: '조언자', fullqa: 'FullQA', automation: '자동화', skills: '스킬' };
export const MENU_ICON = { inbox: 'inbox', board: 'board', wiki: 'wiki', advisors: 'advisors', prototypes: 'window', fullqa: 'fullqa', automation: 'automation', skills: 'skills' };

export const MODELS = ['Claude Opus 5.5', 'GPT-6.3 Astra', 'GPT-6.2 Sol', 'Gemini 4 Neon'];
export const MODEL_SHORT = { 'Claude Opus 5.5': 'Opus 5.5', 'GPT-6.2 Sol': 'Sol 6.2', 'GPT-6.3 Astra': 'Astra 6.3', 'Gemini 4 Neon': 'Neon 4' };
export const PROVIDERS = { 'Claude Opus 5.5': 'Anthropic', 'GPT-6.2 Sol': 'OpenAI', 'GPT-6.3 Astra': 'OpenAI', 'Gemini 4 Neon': 'Google' };
export const EFFORTS = ['low', 'medium', 'high', 'xhigh'];

export const DEFAULT_PREFS = Object.freeze({
  lang: 'en', theme: 'bone', dock: 'left', form: 'slim', density: 'standard', detailMode: 'sidebar', boardView: 'kanban',
  kanbanGroup: 'status', menuOrder: [...MENU_IDS], menuHidden: [],
});
export const PREF_CHOICES = {
  lang: ['en', 'ko'],
  theme: ['bone', 'obsidian', 'system'],
  dock: ['left', 'right', 'bottom', 'top'],
  form: ['expanded', 'slim', 'compact'],
  density: ['cozy', 'standard', 'dense'],
  detailMode: ['sidebar', 'popup', 'window'],
  boardView: ['kanban', 'list'],
  kanbanGroup: ['status', 'stage'],
};

// Judge automation policy: which decision kinds the judge may settle on its own, and the confidence it needs.
// Thresholds are 0..1 ratios; the Settings sliders edit them as whole percents inside JUDGE_CONFIDENCE_RANGE.
export const JUDGE_POLICY_SWITCHES = ['ticketFiling', 'devPromotion', 'stgPromotion', 'lowRiskChoices'];
export const JUDGE_CONFIDENCE_RANGE = Object.freeze({
  minConfidence: Object.freeze({ min: 60, max: 99, step: 1 }),
  ticketFilingMinConfidence: Object.freeze({ min: 70, max: 99, step: 1 }),
});
export const DEFAULT_JUDGE_POLICY = Object.freeze({
  ticketFiling: false, devPromotion: true, stgPromotion: true, lowRiskChoices: true,
  minConfidence: 0.8, ticketFilingMinConfidence: 0.9, updatedAt: '',
});

// Parallel agent lanes: how many tickets the factory may work on at once. Settings edits `maxLanes` inside this
// range and sends `lanes <N>` to the live factory control card; `defaultTotal` is shown when nothing is known yet.
export const LANES_RANGE = Object.freeze({ min: 1, max: 8, defaultTotal: 3 });

const OPUS = 'Claude Opus 5.5', SOL = 'GPT-6.2 Sol', ASTRA = 'GPT-6.3 Astra', NEON = 'Gemini 4 Neon';

export const COMMON_SKILLS = [
  ['sdlc-4phase-loop', 'SDLC 네 단계', '목표 합의부터 검증까지 단계별 결과를 남겨요.', true],
  ['empirical-evidence-pack', '검증 근거 묶기', '판정에 쓴 수치와 원본 기록을 함께 남겨요.', true],
  ['memory-wiki-sync', '결정 기록 정리', '근거와 결정 이유를 업무별로 연결해요.', false],
  ['korean-plain-explain', '쉬운 한국어 설명', '사용자에게 달라지는 점을 먼저 설명해요.', false],
  ['authority-safety-gate', '실행 권한 확인', '승인한 대상과 범위를 확인한 뒤 실행해요.', true],
  ['mention-handoff-protocol', '담당자 인계', '담당자에게 산출물과 완료 조건을 함께 넘겨요.', false],
].map(([id, name, summary, locked]) => ({ id, name, summary, locked, enabled: true }));

function advisor(id, name, division, reportsTo, collaboratesWith, model, effort, specialty, persona, skills, budgetCapUsd) {
  return {
    id, name, handle: '@' + id, division, reportsTo, collaboratesWith, model, effort, specialty, persona,
    budgetCapUsd, commonSkillOverrides: {},
    roleSkills: skills.map(([key, skill, desc]) => ({ id: `${id}-${key}`, name: skill, desc, enabled: true })),
  };
}

export const ADVISORS = [
  advisor('ceo', '총괄 CEO', '경영·전략', 'board', ['pm', 'it', 'finops', 'qa'], OPUS, 'high', '우선순위와 최종 권고',
    '두 안 중 누가 무엇을 책임지는지 먼저 물어요.',
    [['portfolio', '업무 우선순위', '결정 지연이 큰 업무를 골라요.'], ['tradeoff', '대안 비교', '얻는 점과 포기하는 점을 적어요.'], ['chair', '회의 진행', '논의를 한 가지 결정으로 정리해요.']], 180),
  advisor('rnd', 'R&D 리서치', '경영·전략', 'ceo', ['it', 'proto', 'ceo'], OPUS, 'medium', '출처 대조와 실험 설계',
    '결론을 바꿀 만한 반례부터 찾아요.',
    [['sources', '원문 대조', '설계의 전제를 원문에서 확인해요.'], ['trial', '비교 실험', '같은 입력으로 두 방식을 비교해요.'], ['limits', '한계 기록', '검증하지 못한 조건을 표시해요.']], 90),
  advisor('pm', '기획 · 프로덕트', '제품·설계', 'ceo', ['design', 'sales', 'qa'], OPUS, 'medium', '요구사항과 수용 기준',
    '사용자가 끝내려는 일과 성공 조건을 한 문장으로 써요.',
    [['intent', '문제 정의', '사용자가 막히는 지점을 적어요.'], ['criteria', '완료 기준', '눈으로 확인할 수 있는 결과를 정해요.'], ['scope', '범위 조정', '이번에 다룰 흐름을 골라요.']], 100),
  advisor('design', '디자인 · UX', '제품·설계', 'pm', ['pm', 'proto', 'qa'], OPUS, 'medium', '구현 전 인터랙티브 프로토타입 3안',
    '사용자가 직접 눌러 비교할 수 있게 만들어요.',
    [['flows', '동선 3안', '서로 다른 탐색 흐름을 그려요.'], ['focus', '키보드 동선', '입력과 포커스 순서를 정해요.'], ['states', '화면 상태', '대기와 오류 상태까지 설계해요.']], 110),
  advisor('proto', '프로토타입 빌더', '제품·설계', 'design', ['design', 'it', 'qa'], OPUS, 'medium', '빠른 PoC와 동작 검증',
    '불확실한 상호작용 하나를 작게 구현해 확인해요.',
    [['poc', '기능 시제품', '핵심 동작 하나를 연결해요.'], ['fixtures', '상태 예시', '빈 화면과 대기 상태를 준비해요.'], ['replay', '동작 재현', '입력 순서와 결과를 기록해요.']], 85),
  advisor('it', 'IT · 개발·보안·인프라', '엔지니어링·품질', 'ceo', ['proto', 'qa', 'finops'], ASTRA, 'high', '개발·보안 감사·인프라와 CI/CD',
    '변경 범위를 좁히고 실패했을 때 돌아갈 방법을 남겨요.',
    [['patch', '수정 구현', '저장 시점과 예외 처리를 점검해요.'], ['access', '접근 권한 검토', '변경에 필요한 권한을 확인해요.'], ['delivery', '배포 준비', '대상 버전과 복구 경로를 적어요.']], 160),
  advisor('qa', 'QA · 품질보증', '엔지니어링·품질', 'ceo', ['it', 'pm', 'ceo'], ASTRA, 'high', '실행 QA와 독립 릴리스 심사 (두 맥락)',
    '실행 맥락에서 직접 증거를 모으고, 심사 맥락에서는 그 증거를 다른 눈으로 다시 봐요.',
    [['repro', '재현 검증 (실행)', '실패 조건과 대조군을 기록해요.'], ['regress', '회귀 자동화 (실행)', '기존 흐름을 같은 입력으로 다시 확인해요.'], ['judge', '독립 릴리스 심사 (심사)', '별도 맥락에서 증거의 범위를 확인해요.']], 125),
  advisor('sales', '영업 · 파트너십', '비즈니스·성장', 'ceo', ['mkt', 'pm'], OPUS, 'medium', '파트너 제안과 고객 인터뷰',
    '파트너가 체험 직후 할 행동을 기준으로 제안해요.',
    [['demo', '시연 구성', '고객의 업무 순서로 시연해요.'], ['interview', '고객 인터뷰', '필요와 제약을 구분해요.'], ['offer', '파트너 제안', '기대 효과와 협업 범위를 적어요.']], 70),
  advisor('mkt', '마케팅 · 영상·SNS', '비즈니스·성장', 'ceo', ['sales', 'design', 'finops'], NEON, 'high', '숏폼 영상·모션 그래픽·SNS 게시',
    '첫 장면에서 기능을 보여 주고 채널마다 문구를 다듬어요.',
    [['shorts', '숏폼 기획', '장면과 자막을 시간순으로 배치해요.'], ['motion', '모션 그래픽', '화면 전환과 강조점을 정해요.'], ['channel', '채널 편성', '채널별 초안과 게시 일정을 준비해요.']], 130),
  advisor('hr', 'HR · 조직·역량', '운영·자원', 'ceo', ['ceo', 'qa', 'it'], OPUS, 'low', '역할 설계·온보딩·권한 정책',
    '책임자와 대리자를 정하고 필요한 권한만 배정해요.',
    [['roles', '역할 설계', '담당자 사이의 책임을 정리해요.'], ['onboard', '온보딩', '첫 업무에서 쓸 스킬을 정해요.'], ['review', '역량 평가', '결과와 인계 품질을 함께 봐요.']], 55),
  advisor('finops', '자원관리 · FinOps', '운영·자원', 'ceo', ['it', 'ceo', 'mkt'], ASTRA, 'high', '예산·토큰·구독 한도와 성과',
    '비용을 모르는 실행을 따로 세고, 완료한 일당 비용을 비교해요.',
    [['quota', '구독 한도', '계정별 사용 창과 초기화 시각을 확인해요.'], ['allocation', '예산 배분', '예상 작업량에 맞춰 예산을 나눠요.'], ['roi', '성과 대비 비용', '검증이 끝난 작업당 비용을 계산해요.']], 80),
];

const room = (id, name, purpose, members, opener) => ({
  id, name, purpose, members,
  messages: [{ id: `${id}-1`, from: 'bot', advisorId: opener[0], text: opener[1], at: '' }],
});
// '#목표' comes first and is the room the advisors view opens on. todo/autopilot.mjs creates the same room
// (same id, name, purpose and members) when it ticks a goal before any page has saved the workspace.
export const GOAL_ROOM_ID = 'goals';
export const ROOMS = [
  { ...room(GOAL_ROOM_ID, '#목표', '목표만 등록하면 1차 전략·조사 → 2차 프로토타입 후 승인 시 구현·출시·마케팅까지 풀 자동 진행',
    ['ceo', 'rnd', 'pm', 'design', 'proto', 'it', 'qa', 'mkt', 'sales', 'finops'],
    ['ceo', '목표를 적어 주세요. 전략·조사와 프로토타입까지 자동으로 진행하고, 프로토타입은 승인을 받은 뒤에 출시까지 이어 갈게요.']), unread: 0 },
  room('roundtable', '#경영-라운드테이블', '주제에 맞는 관련 조언자들이 함께 참여해 우선순위·전략·실행을 논의해요.',
    ['ceo', 'rnd', 'pm', 'design', 'proto', 'it', 'qa', 'sales', 'mkt', 'hr', 'finops'],
    ['ceo', '주제에 맞는 관련 조언자들이 자동으로 함께 참여해 의견을 나눠요. 특정 봇만 부르려면 @로 호명하세요.']),
  room('prototype', '#제품-프로토타입-워룸', '구현 전에 화면 동선을 비교해요.', ['pm', 'design', 'proto', 'it', 'qa'],
    ['design', '새 화면은 세 가지 동선으로 먼저 눌러 보고 정해요.']),
  room('release', '#릴리스-품질-관제', '릴리스 후보의 근거와 승인 범위를 확인해요.', ['it', 'qa', 'ceo', 'finops'],
    ['qa', '승격 전에는 실행 근거와 독립 심사 결과를 함께 확인해요.']),
  room('studio', '#마케팅-콘텐츠-스튜디오', '숏폼 장면과 소개 문구를 맞춰요.', ['mkt', 'sales', 'design', 'pm'],
    ['mkt', '첫 3초에 보여 줄 장면부터 정해요.']),
];

// `desc` is the plain-language tooltip on each job title: what it reads, what it may change, and its safety caps.
export const SCHEDULES = [
  ['worker-tick', '할 일 자동 진행', 'it', true,
    '할 일 보드에서 지금 집을 수 있는 작업 하나를 골라 다음 단계를 진행해요. 사람 결정이 필요한 항목과 고정된 설정 카드는 건드리지 않고, 한 번에 한 작업만 처리해요.'],
  ['prod-scout', '운영 자가 버그 탐지', 'qa', false,
    '운영 로그·오류 지표·최근 배포 기록을 읽기 전용으로 살펴 재현 가능한 버그 후보를 찾아요. 확신도 기준을 넘은 후보만 [운영 자가탐지] 할 일로 올리고, 하루·주간 등록 상한을 지켜요. 운영 데이터나 코드는 바꾸지 않아요.'],
  ['morning-scan', '아침 점검 (티켓·메신저)', 'pm', true,
    '밤사이 바뀐 티켓과 메신저 언급을 훑어 오늘 할 일 후보를 정리해요. 새 항목만 보드에 제안하고, 이미 있는 할 일과 겹치면 건너뛰어요. 티켓 상태나 메시지는 직접 바꾸지 않아요.'],
  ['ratchet', '일일 품질 기준선 점검', 'qa', true,
    '매일 운영 품질 기준선(하루 사람 결정 수·무진전 실행 비율·반복 실패 패턴 수·비용 미수집 비율·미종료 배포 수·조치 버튼 없는 대기 수)을 저장된 상한과 비교해요.\n기준선은 지표가 좋아졌을 때만 더 엄격하게 낮아지며, 상한을 넘은 항목만 확인 필요로 알려줘요. 코드는 수정하지 않아요.'],
  ['memory', '메모리 정리', 'rnd', true,
    '최근 결정·근거 메모를 모아 중복을 합치고 오래된 사실에 표시를 남겨요. 원본 기록은 지우지 않고, 요약과 링크만 갱신해요.'],
  ['quota', 'AI 사용량·한도 확인', 'finops', true,
    '모델 구독의 5시간·주간 사용률을 읽어 한도 화면을 갱신해요. 읽기만 하며, 한도가 85%를 넘으면 경고만 띄우고 작업을 멈추거나 계정을 바꾸지 않아요.'],
  ['retro', '주간 회고 정리', 'ceo', false,
    '이번 주 완료·막힘·판정 기록을 모아 회고 초안을 만들어요. 초안만 남기고 다음 주 계획이나 우선순위는 사람이 확정해요.'],
  ['advisor-brief', '조언자 브리핑', 'pm', true,
    '할 일과 프로젝트 기록을 살펴 조언자가 검토할 브리핑을 준비해요.'],
  ['todo-worker', '대기 작업 실행', 'it', true,
    '실행 가능한 할 일을 골라 프로젝트의 다음 단계를 진행해요.'],
].map(([id, name, ownerAdvisorId, enabled, desc]) => ({
  id, name, cadence: '피드 연동 대기', cadenceSource: 'feed', ownerAdvisorId, enabled, desc, lastRequestedAt: '',
}));

/** Jobs the factory can start on request (`run-job <id>` on the live factory control card). */
export const MANUAL_RUNNABLE_JOBS = Object.freeze(['prod-scout', 'worker-tick', 'morning-scan', 'ratchet', 'memory']);

export const DECOMPOSE_PRESETS = [
  '할 일 보드의 결정 동선을 비교할 인터랙티브 프로토타입 3안을 만들어요.',
  '야간 배치의 토큰 비용을 비교하고 구독 한도 재배분안을 만들어요.',
  '로그인 오류를 재현하고 최소 수정과 회귀 검증까지 마쳐요.',
];

export function defaultState() {
  return {
    version: 1,
    prefs: structuredClone({ ...DEFAULT_PREFS }),
    advisors: structuredClone(ADVISORS),
    commonSkills: structuredClone(COMMON_SKILLS),
    rooms: structuredClone(ROOMS),
    dmThreads: {},
    plansByItemId: {},
    annotationsByItemId: {},
    memosByItemId: {},
    heldItemIds: [],
    schedules: structuredClone(SCHEDULES),
    judgeMode: 'on',
    judgePolicy: { ...DEFAULT_JUDGE_POLICY },
    fullAutoMode: true,
    autoGoals: [],
    maxLanes: null, // 1..LANES_RANGE.max once chosen in Settings; null means "use the factory's own setting"
  };
}

// ---------- full-auto goals (#목표) ----------
// Browser mirror of the pure stage logic in todo/autopilot.mjs: the same stage ids, step ids, subtask ids and goal
// fields, so the page and `node todo/autopilot.mjs tick` read and write one `autoGoals` list in workspace.json.
// Change both files together (autopilot.mjs reads files, so the browser cannot import it).
export const AUTO_STAGES = [
  { id: 'strategy_research', order: 1, phase: 'intent', label: '1차 · 전략 수립 · 정보 수집', shortLabel: '1차 전략·조사', auto: true, steps: [
    { id: 'strategy', advisorId: 'ceo', model: OPUS, effort: 'high', title: '목표 우선순위와 성공 기준 확정', handoffTo: 'rnd' },
    { id: 'research', advisorId: 'rnd', model: OPUS, effort: 'medium', title: '시장·기술·레포 근거 수집 및 대안 비교', handoffTo: 'pm' },
    { id: 'spec', advisorId: 'pm', model: OPUS, effort: 'medium', title: '핵심 사용자 동선과 완료 기준 정리', handoffTo: 'finops' },
    { id: 'budget', advisorId: 'finops', model: ASTRA, effort: 'high', title: '토큰·모델 예산 상한 배분', handoffTo: 'design' },
  ] },
  { id: 'prototype_build', order: 2, phase: 'plan', label: '2차 · 디자인 · 프로토타입 구현', shortLabel: '2차 프로토타입', auto: true, steps: [
    { id: 'design', advisorId: 'design', model: OPUS, effort: 'medium', title: '인터랙티브 디자인 프로토타입 설계', handoffTo: 'proto' },
    { id: 'prototype', advisorId: 'proto', model: OPUS, effort: 'medium', title: '동작 프로토타입 구현 및 실측 데이터 연결', handoffTo: 'qa' },
    { id: 'proto-qa', advisorId: 'qa', model: ASTRA, effort: 'high', title: '프로토타입 1차 동작·접근성 점검', handoffTo: null },
  ] },
  { id: 'prototype_gate', order: 3, phase: 'plan', label: '프로토타입 보완 · 승인 대기', shortLabel: '프로토타입 승인', auto: false, steps: [] },
  { id: 'full_auto_delivery', order: 4, phase: 'build', label: '3차 · 완전 구현 · 검증 · 출시 · 마케팅 (풀 자동)', shortLabel: '구현·출시·마케팅', auto: true, steps: [
    { id: 'implement', advisorId: 'it', model: ASTRA, effort: 'high', title: '본 구현 · 보안 · 인프라 구성', handoffTo: 'qa' },
    { id: 'verify', advisorId: 'qa', model: ASTRA, effort: 'high', title: '자동 검증 및 독립 릴리스 심사 판정', handoffTo: 'it' },
    { id: 'release', advisorId: 'it', model: ASTRA, effort: 'high', title: '웹·앱 빌드 및 출시 패키징', handoffTo: 'mkt' },
    { id: 'marketing', advisorId: 'mkt', model: OPUS, effort: 'medium', title: '런칭 영상·SNS 포스팅 콘텐츠 제작 및 배포 준비', handoffTo: 'sales' },
    { id: 'outreach', advisorId: 'sales', model: OPUS, effort: 'medium', title: '파트너·고객 안내 메시지 및 체험 링크 정리', handoffTo: 'finops' },
    { id: 'wrapup', advisorId: 'ceo', model: OPUS, effort: 'high', title: '비용·성과 정산 및 최종 목표 완료 보고', handoffTo: null },
  ] },
  { id: 'completed', order: 5, phase: 'done', label: '목표 달성 완료', shortLabel: '완료', auto: true, steps: [] },
];
export const stageById = id => AUTO_STAGES.find(s => s.id === id) || AUTO_STAGES[0];
// The four stages the #목표 tracker shows, with who runs each.
export const GOAL_TRACK = [
  { id: 'strategy_research', label: '1차 전략·조사', who: '@ceo → @rnd → @pm → @finops', mode: '자동' },
  { id: 'prototype_build', label: '2차 프로토타입', who: '@design → @proto → @qa', mode: '자동' },
  { id: 'prototype_gate', label: '프로토타입 승인', who: '사람 검토 게이트', mode: '사람' },
  { id: 'full_auto_delivery', label: '구현·검증·출시·마케팅', who: '@it → @qa → @it/@pm → @mkt → @sales → @ceo', mode: '승인 후 자동' },
];

export function buildAutoSubtasks(goalId, stageId) {
  const stage = stageById(stageId);
  return stage.steps.map((step, i) => ({
    id: `${goalId}-${stageId}-${step.id}`, stageId, advisorId: step.advisorId, title: step.title, model: step.model, effort: step.effort,
    status: i === 0 ? 'working' : 'queued', stepRatio: i === 0 ? '1/3' : '0/3',
    currentStep: i === 0 ? `${step.title} 진행 중` : '앞 단계 산출물 대기',
    artifactPreview: `## ${step.title}\n- 목표 ID: ${goalId}\n- 단계: ${stage.label}`,
    logTail: [`[배정] ${goalId} → @${step.advisorId} · ${step.title} (${step.model} ${step.effort})`],
  }));
}

export function createAutoGoalRecord({ id, itemId, title, project = '', criteria = '', slug, executionMode = 'simulate', now = new Date().toISOString() }) {
  const cleanTitle = String(title || '').trim();
  if (!cleanTitle) throw new Error('goal title is required');
  const goalId = id || `GOAL-${Date.now().toString(36).toUpperCase()}`;
  const subtasks = [
    ...buildAutoSubtasks(goalId, 'strategy_research'),
    ...buildAutoSubtasks(goalId, 'prototype_build').map(s => ({ ...s, status: 'queued', stepRatio: '0/3', currentStep: '1차 전략·조사 완료 대기' })),
    ...buildAutoSubtasks(goalId, 'full_auto_delivery').map(s => ({ ...s, status: 'queued', stepRatio: '0/3', currentStep: '프로토타입 승인 후 자동 실행' })),
  ];
  return {
    id: goalId, itemId: itemId || null, title: cleanTitle, project: String(project || '').trim(), criteria: String(criteria || '').trim(),
    ...(slug && { slug }), executionMode, fullAuto: true, stage: 'strategy_research', status: 'running', revision: 1, createdAt: now, updatedAt: now,
    prototypeApprovedAt: null, completedAt: null, lastFeedback: '', autoDecisions: [], subtasks,
  };
}

// One step of an active goal; never passes prototype_gate on its own.
export function advanceGoalStep(goal, now = new Date().toISOString()) {
  if (!goal || goal.status === 'paused' || goal.stage === 'completed') return { changed: false, event: null };
  if (goal.stage === 'prototype_gate') return { changed: false, waitingForHuman: true, event: null };
  if (goal.executionMode !== 'simulate' || goal.status === 'blocked') return { changed: false, event: null };
  const stageSubs = goal.subtasks.filter(s => s.stageId === goal.stage);
  let active = stageSubs.find(s => s.status === 'working');
  if (!active) {
    active = stageSubs.find(s => s.status === 'queued');
    if (active) {
      active.status = 'working';
      active.stepRatio = '1/3';
      active.currentStep = `${active.title} 진행 중`;
      active.logTail = [...(active.logTail || []), `[시작] ${now.slice(11, 16)} @${active.advisorId} 작업 시작`];
      goal.updatedAt = now;
      return { changed: true, event: { advisorId: active.advisorId, text: `${goal.title} — ${active.title} 작업을 시작했어요.` } };
    }
  }
  if (!active) return { changed: false, event: null };
  active.status = 'done';
  active.simulated = true;
  active.stepRatio = '3/3';
  active.currentStep = '산출물 인계 완료';
  active.logTail = [...(active.logTail || []), `[완료] ${now.slice(11, 16)} ${active.title} 완료`];
  const nextInStage = stageSubs.find(s => s.status === 'queued');
  goal.updatedAt = now;
  if (nextInStage) {
    nextInStage.status = 'working';
    nextInStage.stepRatio = '1/3';
    nextInStage.currentStep = `${nextInStage.title} 진행 중`;
    nextInStage.logTail = [...(nextInStage.logTail || []), `[인계] @${active.advisorId} 산출물을 받아 시작`];
    if (goal.stage === 'full_auto_delivery') goal.autoDecisions.push({ at: now, by: active.advisorId, summary: `${active.title} 완료 → @${nextInStage.advisorId} 자동 인계` });
    return { changed: true, event: { advisorId: active.advisorId, handoffTo: nextInStage.advisorId,
      text: `${active.title}을(를) 마쳤어요. @${nextInStage.advisorId} 다음 단계(${nextInStage.title})를 이어서 진행해 주세요.` } };
  }
  if (goal.stage === 'strategy_research') {
    goal.stage = 'prototype_build';
    const firstProto = goal.subtasks.find(s => s.stageId === 'prototype_build');
    if (firstProto) { firstProto.status = 'working'; firstProto.stepRatio = '1/3'; firstProto.currentStep = `${firstProto.title} 진행 중`; }
    return { changed: true, stageChanged: 'prototype_build', event: { advisorId: active.advisorId, handoffTo: 'design',
      text: '1차 전략·정보 수집을 마쳤어요. @design @proto 2차 프로토타입 구현을 바로 시작해 주세요.' } };
  }
  if (goal.stage === 'prototype_build') {
    goal.stage = 'prototype_gate';
    goal.status = 'waiting_approval';
    return { changed: true, stageChanged: 'prototype_gate', waitingForHuman: true, event: { advisorId: 'qa',
      text: `2차 프로토타입(v${goal.revision}) 구현과 1차 점검을 마쳤어요. 결정 함에서 보완 의견을 남기거나 승인해 주시면 완전 구현·출시·마케팅까지 풀 자동으로 끝낼게요.` } };
  }
  if (goal.stage === 'full_auto_delivery') {
    goal.stage = 'completed';
    goal.status = 'done';
    goal.completedAt = now;
    return { changed: true, stageChanged: 'completed', completed: true, event: { advisorId: 'ceo',
      text: `목표 「${goal.title}」의 완전 구현·검증·출시·마케팅을 모두 완료했어요.` } };
  }
  return { changed: false, event: null };
}

export function requestPrototypeRevision(goal, feedback = '', now = new Date().toISOString()) {
  if (!goal || goal.stage !== 'prototype_gate' || goal.prototypeApprovedAt) return false;
  goal.revision = (goal.revision || 1) + 1;
  goal.prototypeApprovedAt = null;
  delete goal.blockedReason;
  goal.lastFeedback = String(feedback || '').trim();
  goal.stage = 'prototype_build';
  goal.status = 'running';
  goal.updatedAt = now;
  goal.subtasks.filter(s => s.stageId === 'prototype_build').forEach((s, i) => {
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
  if (goal.executionMode === 'simulate') goal.stage = 'full_auto_delivery';
  goal.status = 'running';
  delete goal.blockedReason;
  goal.updatedAt = now;
  goal.autoDecisions.push({ at: now, by: 'human', summary: `프로토타입 v${goal.revision} 승인${note ? ` — ${note}` : ''} → 풀 자동 구현·출시·마케팅 시작` });
  goal.subtasks.filter(s => s.stageId === 'full_auto_delivery').forEach((s, i) => {
    delete s.blockedReason;
    delete s.evidence;
    s.status = i === 0 ? 'working' : 'queued';
    s.stepRatio = i === 0 ? '1/3' : '0/3';
    s.currentStep = i === 0 ? `${s.title} 진행 중` : '앞 단계 산출물 대기';
  });
  return true;
}

// The prototype plan a gate review reads in Plannotator: one line per finished design/prototype/QA step.
export function prototypePlan(goal) {
  const subs = (goal?.subtasks || []).filter(s => s.stageId === 'strategy_research' || s.stageId === 'prototype_build');
  return [
    `# 프로토타입 v${goal?.revision || 1} 검토 · ${goal?.title || ''}`, '',
    ...(goal?.criteria ? ['## 성공 기준', `- ${goal.criteria}`, ''] : []),
    '## 1차 전략·조사', ...subs.filter(s => s.stageId === 'strategy_research').map(s => `- @${s.advisorId} · ${s.title} (${s.stepRatio})`), '',
    '## 2차 프로토타입', ...subs.filter(s => s.stageId === 'prototype_build').map(s => `- @${s.advisorId} · ${s.title} (${s.stepRatio})`), '',
    ...(goal?.lastFeedback ? ['## 직전 보완 요청', `- ${goal.lastFeedback}`, ''] : []),
    '## 승인 후 자동 실행', '- @it 완전 구현·보안·인프라 → @qa 검증·독립 판정 → @it/@pm 출시 패키징 → @mkt 영상·SNS → @sales 파트너 안내 → @ceo 완료 보고',
  ].join('\n');
}

// ---------- goal → role subtasks ----------
const workflows = [
  { topic: '자원 운영', pattern: /토큰|구독|한도|비용|예산|원가|quota|finops|budget|token|cost/i, steps: [
    ['finops', '비용 수집 범위 확인', '수집된 비용과 빠진 실행을 나눠요.', '비용 수집표'],
    ['it', '비교할 작업 묶음 선정', '같은 입력으로 실행할 작업을 골라요.', '비교 대상 목록'],
    ['qa', '비용과 품질 대조', '같은 작업의 완료율과 재작업을 비교해요.', '품질 대조표'],
    ['finops', '예산 재배분안 정리', '한도와 복구 조건을 함께 적어요.', '월간 예산안'],
  ] },
  { topic: '콘텐츠·파트너', pattern: /쇼츠|숏폼|캠페인|마케팅|영상|홍보|콘텐츠|영업|파트너|shorts?|campaign|marketing|sales|partner|sns|video/i, steps: [
    ['sales', '대상 고객과 행동 정의', '파트너가 체험한 뒤 할 행동을 정해요.', '대상 고객 요약'],
    ['mkt', '채널별 콘텐츠 기획', '첫 장면부터 행동 안내까지 순서를 잡아요.', '장면 구성안'],
    ['design', '세로 화면과 자막 검토', '작은 화면에서 자막과 버튼이 겹치는지 봐요.', '세로 화면 시안'],
  ] },
  { topic: '제품·설계', pattern: /화면|보드|동선|프로토타입|디자인|시안|prototype|design|board|mockup|\b(?:ui|ux|poc)\b/i, steps: [
    ['pm', '비교할 사용자 동선 정의', '첫 행동과 마지막 성공 조건을 적어요.', '동선과 완료 기준'],
    ['design', '인터랙티브 시안 3개 설계', '탐색 방식이 다른 세 가지 안을 그려요.', '동선별 시안 3개'],
    ['proto', '시안에 동작 연결', '세 안에 같은 입력과 결정을 연결해요.', '동작 시제품'],
    ['qa', '같은 시나리오로 비교', '같은 목표를 끝낼 때의 클릭과 막힘을 기록해요.', '시안 비교 기록'],
  ] },
  { topic: '엔지니어링·품질', pattern: /저장|버그|장애|보안|배포|승격|검증|품질|회귀|개발|오류|릴리스|재현|\bqa\b|release|build|test|regression|deploy|bug|api|fix|security/i, steps: [
    ['it', '재현 조건과 변경 경계 확인', '입력과 기대 결과를 한 사례로 좁혀요.', '재현 기록'],
    ['it', '최소 변경과 복구 절차 정리', '실패한 지점에 필요한 수정 범위를 정해요.', '수정안과 복구 절차'],
    ['qa', '대조군과 회귀 검증', '같은 입력으로 전후 결과를 확인해요.', '회귀 검증표'],
  ] },
];
const generalFlow = { topic: '업무 기획', steps: [
  ['pm', '목표와 완료 조건 정리', '사용자가 확인할 결과를 한 문장으로 적어요.', '목표와 완료 기준'],
  ['it', '작업 단위와 의존 관계 정리', '먼저 확인할 전제와 필요한 작업을 나눠요.', '실행 계획'],
  ['qa', '인수 기준 확인', '완료 조건마다 확인 방법을 연결해요.', '인수 확인표'],
] };
export const flowFor = text => workflows.find(flow => flow.pattern.test(String(text || ''))) || generalFlow;

// A plan for one to-do item: the first role starts, the others wait for the artifact before them.
export function decomposeGoal(goal, advisors, now = new Date()) {
  const text = String(goal || '').normalize('NFC').trim();
  const flow = flowFor(text);
  const byId = new Map((advisors || []).map(a => [a.id, a]));
  const stamp = now.toISOString();
  const clock = now.toTimeString().slice(0, 5);
  const subtasks = flow.steps.map(([advisorId, title, instruction, artifact], i) => {
    const a = byId.get(advisorId) || {};
    return {
      id: `sub-${i + 1}`, advisorId, title,
      model: a.model || OPUS, effort: a.effort || 'medium',
      status: i === 0 ? 'working' : 'queued',
      stepRatio: `0/3`,
      currentStep: i === 0 ? instruction : `@${flow.steps[i - 1][0]}의 「${flow.steps[i - 1][3]}」을 기다려요.`,
      workspace: `plan/${flow.topic}`,
      artifactPreview: `## ${artifact}\n- ${instruction}`,
      logTail: i === 0 ? [`[배정 ${clock}] @${advisorId} · ${title}`] : [],
    };
  });
  return { leadAdvisorId: flow.steps[0][0], topic: flow.topic, decomposedAt: stamp, subtasks };
}

// ---------- advisor replies grounded in the live to-do state ----------
const voice = {
  ceo: '지금 결정할 것과 다음 점검으로 넘길 것을 나눠 볼게요.',
  rnd: '결론을 바꿀 관측값을 먼저 정하고 원본 기록과 대조할게요.',
  pm: '누가 어디서 시작해 무엇을 끝내야 하는지 한 줄로 정리할게요.',
  design: '같은 목표를 서로 다른 동선으로 풀어 비교할게요.',
  proto: '같은 예시를 넣고 클릭부터 결과 확인까지 이어 볼게요.',
  it: '입력과 결과 시각을 나란히 놓고 바꿀 지점을 좁힐게요.',
  qa: '같은 버전과 입력을 기준으로 대조군을 두고 확인할게요.',
  sales: '파트너가 체험한 뒤 바로 할 행동을 기준으로 잡을게요.',
  mkt: '첫 장면에서 효과를 보여 주고 마지막에 체험 방법을 넣을게요.',
  hr: '담당자와 독립 검토자를 나누고 필요한 권한만 정리할게요.',
  finops: '비용이 비어 있는 실행을 따로 세고 같은 유형끼리 비교할게요.',
};
const handoffTo = { ceo: 'pm', rnd: 'it', pm: 'design', design: 'proto', proto: 'it', it: 'qa', qa: 'finops', sales: 'mkt', mkt: 'sales', hr: 'ceo', finops: 'ceo' };

// facts: { decisions, blocked, working, agentTurn, alerts, top: { title, key } | null, feedState }
function grounding(id, facts) {
  const top = facts.top ? `「${facts.top.title}」${facts.top.key ? ` (${facts.top.key})` : ''}` : '';
  switch (id) {
    case 'ceo': return facts.decisions ? `지금 결정 ${facts.decisions}건이 기다려요.${top ? ` 가장 먼저 ${top}부터 보세요.` : ''}` : '지금 기다리는 결정은 없어요.';
    case 'qa': return facts.blocked ? `막힌 일이 ${facts.blocked}건 있어요. 재현 조건부터 확인할게요.` : `막힌 일은 없어요. 진행 중 ${facts.working}건의 근거를 모아 둘게요.`;
    case 'it': return facts.working ? `지금 에이전트가 ${facts.working}건을 처리 중이에요.` : `에이전트 차례인 일이 ${facts.agentTurn}건이에요.`;
    case 'finops': return facts.alerts ? `자동화 경보가 ${facts.alerts}건이에요. 비용과 한도부터 볼게요.` : '자동화 경보는 없어요.';
    case 'pm': return top ? `${top}의 완료 조건을 먼저 맞출게요.` : '새 업무가 들어오면 완료 조건부터 적을게요.';
    default: return facts.feedState ? `자동화 상태는 「${facts.feedState}」예요.` : '';
  }
}

export function advisorReplies({ text, members = [], dmId = '', advisors, facts }) {
  const people = advisors.filter(a => a?.id);
  const byId = new Map(people.map(a => [a.id, a]));
  const byHandle = new Map(people.map(a => [a.handle.toLowerCase(), a]));
  const speakers = [];
  for (const m of String(text).matchAll(/(?:^|[^\w.@+-])(@[\w-]+)/g)) {
    const who = byHandle.get(m[1].toLowerCase());
    if (who && !speakers.includes(who.id)) speakers.push(who.id);
  }
  if (!speakers.length) {
    if (dmId && byId.has(dmId)) speakers.push(dmId);
    else {
      const relevant = flowFor(text).steps.map(step => step[0]).filter(id => members.includes(id) && byId.has(id));
      speakers.push(...new Set(relevant.slice(0, 2)));
      if (!speakers.length) speakers.push(members.find(id => byId.has(id)) || people[0]?.id);
    }
  }
  const quote = String(text).trim().slice(0, 60);
  return speakers.filter(Boolean).map((id, i) => {
    const me = byId.get(id);
    const nextId = [speakers[i + 1], handoffTo[id], ...(me.collaboratesWith || [])].find(n => n && n !== id && byId.has(n) && (dmId || members.includes(n) || speakers.includes(n)));
    const next = nextId ? byId.get(nextId) : null;
    const body = [i === 0 && quote ? `“${quote}” 확인했어요.` : '', grounding(id, facts), voice[id] || me.persona || '',
      next && !speakers.includes(next.id) ? `${next.handle} 다음 단계를 이어 주세요.` : ''].filter(Boolean).join(' ');
    return { advisorId: id, text: body, handoffTo: next?.id || null };
  });
}
