// KO/EN language toggle. Builds Korean copy with DOM APIs only, so no string
// is ever parsed as HTML. English copy is the markup in index.html; it is
// cloned before the first switch and restored from those clones.
(() => {
  "use strict";

  const KEY = "sdlc-kit-lang";

  // A copy value is a plain string, or an array of segments. A segment is a
  // string (text) or [tag, attributes | null, text] (one element).
  const code = (text) => ["code", null, text];

  const KO = {
    "models-link": "티켓별 담당 모델",
    "models-h": "티켓을 누가 처리하고 심사하나요?",
    "models-intro": "2026년 12월 12일 하네스 설정입니다. 모델명 옆에 추론 강도를 표시했습니다. 설치 환경에 따라 모델과 기준값은 달라집니다.",
    "jira": "Jira · 티켓 공장",
    "jira0": "운영 이슈 자동 등록",
    "jira0-note": "운영 오류가 사용자에게 미치는 영향과 반대 근거를 살핍니다. 신뢰도 85% 이상이고 중복·기수정 여부와 등록 정책을 통과해야 합니다. 기존 티켓은 이 단계를 건너뜁니다.",
    "jira1": "댓글 분류와 접수",
    "jira1-note": "스크립트가 이벤트를 거르고 Luna가 댓글을 분류한 뒤 조정자가 Opus에 접수를 맡깁니다. 백로그는 바로 Opus가 접수합니다. 요구사항 명확도가 90% 미만이면 구현을 보류하고 관찰 가능한 문제부터 재현합니다. 재현에 실패하거나 정책·기대 동작만 불분명할 때 요청자에게 묻습니다.",
    "jira2": "배분과 진행 관리",
    "jira2-note": "상위 조정자가 작업을 나누고 진행 상황을 보고합니다. 티켓별 조정자는 이력과 대기 사유를 읽고 필요한 자원을 확보한 뒤 다음 단계를 정합니다.",
    "jira3": "재현과 수정, 개발계 검증",
    "jira3-note": "웹은 Opus, 그 외 저장소는 Codex의 Sol이 수정합니다. 별도 리뷰어가 변경을 검토합니다. 전후 증거와 배포 조건을 확인하고 개발계 검증 결과를 티켓에 남깁니다.",
    "jira4": "심사계 반영 판정",
    "jira4-note": "독립된 읽기 전용 판정 모델이 QA 댓글이나 요건을 갖춘 본인 등록 건의 증거를 검토합니다. 모델 판정에는 신뢰도 80% 이상과 정책 통과가 필요합니다. 증거가 부족하면 QA나 담당자에게 넘깁니다.",
    "board": "OpenCode · 개인 할 일",
    "board0": "할 일 선택",
    "board0-note": "Lead가 실행 가능한 항목 하나를 맡습니다. 공장이 처리 중인 티켓과 중복 항목, 답변 대기 건은 제외합니다.",
    "board1": "작업 범위 결정",
    "board1-note": "Lead가 완료 조건을 정하고 필요하면 자문 모델에 원인 분석을 맡깁니다. 작은 일은 직접 처리합니다. 프로토타입은 초안을 승인한 뒤 구현합니다.",
    "board2": "구현과 독립 검증",
    "board2-note": "OpenCode 안에서 두 역할이 나눠 일합니다. 구현자는 백엔드·CLI·데이터를 변경하고 검증자는 결과를 따로 확인해 근거를 남깁니다.",
    "board3": "화면 구현과 정식 리뷰",
    "board3-note": "Lead가 화면 작업과 정식 리뷰를 Claude Code에 맡깁니다. 요청하면 AGY의 Gemini 4 Neon XHigh가 추가 의견을 냅니다. Lead는 실제 결과를 확인한 뒤 완료합니다.",
    "board4": "설계·계획 또는 반복 실패에만 사용",
    "board4-note": "설계·계획을 세울 때 또는 서로 다른 수정이 두 번 실패했을 때만 호출합니다. 일반 작업은 high 또는 medium으로 진행합니다.",
    "judge-more": "모델 호출 없이 심사계 반영을 승인할 때는?",
    "judge-detail": "승격 정책이 켜져 있고 결과 댓글 이후 다른 사람이 개발 검수 완료로 바꾸면 규칙으로 승인할 수 있습니다. 본인 계정의 상태 변경은 사람이 확인합니다. 승인 뒤에도 실제 배포와 운영 반영은 각각 확인해야 합니다.",
    "skip": "본문으로 건너뛰기",
    "nav-app": "앱 보기",
    "pitch": "AI가 소프트웨어를 만드는 네 단계. 이해는 맨 앞에, 증명은 맨 뒤에.",
    "sub": "소프트웨어를 만드는 AI는 빠르지만, 틀렸을 때 드는 비용은 여전히 큽니다. AI는 요청을 짐작으로 해석하고 자기 숙제를 스스로 채점합니다. sdlc-kit을 쓰면 AI는 요청을 먼저 확인받고, 무엇이든 바꾸기 전에 조사하고, 다른 AI에게 작업을 검사받으며, 끝났는지는 점수가 정합니다.",
    "cta-how": "작동 방식 보기",
    "cta-setup": "설치 방법",
    "tools-note": "파일을 읽고 명령을 실행할 수 있는 AI 개발 도구라면 어떤 프로젝트, 어떤 분야에서든 쓸 수 있습니다.",
    "term-title": "작업 대화",
    "t-you": "담당자",
    "t-ai": "AI",
    "t-rev": "검토 AI",
    "t-score": "점수",
    "t1": "매출 보고서에 다운로드 버튼을 넣어 주세요.",
    "t2": "이렇게 이해했고, 이런 위험이 있습니다. 맞나요?",
    "t3": "네, 원하던 내용이 맞습니다. 승인합니다.",
    "t4": "계획 완료: 바뀌기 전과 후, 시험할 시나리오 8개.",
    "t5": [["span", { class: "bad" }, "불합격."], ["span", { class: "o" }, " 부작용 하나를 처리하지 않았습니다."]],
    "t6": [["span", { class: "ok" }, "통과."], ["span", { class: "o" }, " 두 번째 검토입니다."]],
    "t7": [["span", { class: "ok" }, "8개 중 8개 통과."], ["span", { class: "o" }, " 납품합니다."]],
    "loop-h": "네 단계와 그 사이의 확인 지점",
    "loop-lede": "각 단계는 한 일을 글로 남기고, 다음 단계는 확인 지점이 열려야 시작합니다. 빨간 화살표는 무언가 실패했을 때 작업이 되돌아가는 곳입니다.",
    "s1-h": "1 · 의도",
    "s1-a": "요청한 것",
    "s1-p": "AI가 요청한 내용, 자신이 이해한 내용, 그 이해에 숨은 위험을 글로 적습니다. 요청이 얼마나 분명한지 점수를 매기고, 90%에 못 미치면 다음 단계로 가지 않고 코드를 읽거나, 버그를 재현하거나, 스펙을 확인하거나, 요청한 사람에게 그 티켓에서 바로 묻습니다. 답에 따라 만들 것이 달라지는 질문만 묻습니다.",
    "e12": "확인 지점 · 사람이 확인",
    "s2-h": "2 · 계획",
    "s2-a": "계획 한 장",
    "s2-p": "보조 AI들이 규칙, 데이터, 처리 흐름, 사용자가 지금 그 기능에 닿는 경로를 조사합니다. 계획 한 장에 바뀌기 전과 후, 부작용, 시험할 시나리오를 담고, 다른 AI가 빠진 곳을 찾습니다.",
    "d-ok2": "계획 승인",
    "e23": "위험 표시 · 사람이 승인",
    "s3-h": "3 · 만들기",
    "s3-a": "가장 작은 완전한 변경",
    "s3-p": "계획이 말하는 일을 빠짐없이 해내는 가장 작은 변경을 만듭니다. 이어서 다른 AI가 틀렸다고 가정하고 검토합니다. 검토에서 떨어지면 고친 뒤 다시 검토받고, 세 번 떨어지면 작업을 멈추고 사람에게 넘깁니다.",
    "e34": "검토 통과 · 다음으로",
    "s4-h": "4 · 검증",
    "s4-a": "점수가 매겨진 증거",
    "s4-p": "먼저 프로젝트의 실제 점검을 돌리고, 모든 시나리오를 그 사용자가 되어 해 봅니다. 결과는 스크립트가 채점하므로 AI가 스스로 채점할 수 없습니다. 실패하면 원인에 따라 계획이나 만들기로 돌아갑니다.",
    "d-gap1": "빈틈이 있으면",
    "d-gap2": "1~2회 보완",
    "d-fail1": "검토 불합격",
    "d-fail2": "고쳐서 재검토",
    "d-a1": "계획이 틀렸거나 빠졌을 때,",
    "d-a2": "또는 같은 실패가 두 번 났을 때",
    "d-b1": "필수 시나리오가 모두 통과하고",
    "d-b2": "전체의 95% 이상이 통과",
    "d-c1": "시나리오를 돌릴 환경이 없어",
    "d-c2": "납품할 수 없을 때",
    "d-d1": "그 밖의 경우:",
    "d-d2": "만든 변경의 실패",
    "d-deliver": "납품",
    "d-person": "사람",
    "loopnote": ["점수는 위에서부터 차례로 따집니다. 같은 종류의 되돌아가기는 ", ["b", null, "최대 세 번"], "이며, 그 뒤에는 사람이 정합니다. 실행하지 못한 시나리오는 실패로 치고, 시나리오를 지우는 것은 사람만 할 수 있습니다."],
    "ws-h": "기다리는 결정과 진행 중인 작업을 한 창에 모으는 앱",
    "ws-lede": "터미널 기록을 뒤지지 않아도 됩니다. 하나의 차분한 창에서 기다리는 결정, 실시간 작업 진행, 먼저 살피는 조언자 브리핑, 인터랙티브 프로토타입, 프로젝트 공용 위키, 4단계 자동 QA, 24시간 자동화 타임라인을 한눈에 봅니다. macOS·Windows 트레이 앱이나 브라우저로 열리며 영어와 한국어를 바로 전환합니다.",
    "ws-t-decisions": "결정",
    "ws-t-kanban": "할 일 보드",
    "ws-t-advisors": "조언자",
    "ws-t-prototype-before": "프로토타입 전",
    "ws-t-prototype-after": "프로토타입 후",
    "ws-t-wiki": "위키",
    "ws-t-fullqa": "FullQA",
    "ws-t-automation": "자동화",
    "ws-prototype-guide": ["HTML 초안을 직접 조작하고, 전체 화면으로 보거나 파일로 다운로드할 수 있습니다. 검토 완료 후 구현을 요청하면 연결된 할 일 한 건을 보드에서 열고 프로젝트의 승인 절차를 따릅니다. ", ["a", { href: "https://github.com/cskwork/sdlc-kit/blob/main/README.ko.md#구현-전에-프로토타입-검토하기" }, "프로토타입 사용 방법"]],
    "ws-c1-t": "트레이 앱 또는 브라우저",
    "ws-c1-p": "메뉴 막대에 조용히 상주하며 기다리는 건수를 알려 주고, 누르면 전체 화면이 열립니다. 설정에서 영어·한국어, 밝은·어두운 테마, 병렬 작업 상한을 바로 바꿉니다.",
    "ws-c2-t": "이유가 바로 보이는 결정",
    "ws-c2-p": "결정 카드마다 5단계 진행 상태, 지금 해야 할 일, 클릭해 확대하는 전·후 화면, 사람 확인이 필요한 이유를 복잡한 로그보다 먼저 보여 줍니다.",
    "ws-c3-t": "먼저 살피는 조언자와 프로토타입",
    "ws-c3-p": "정기 읽기 전용 조언자 브리핑이 근거와 함께 핵심 제안을 정리해 주고, 만들기 전에 변경 전·후를 눌러 볼 수 있는 HTML 초안을 바로 열어 봅니다.",
    "ws-c4-t": "프로젝트 공용 위키",
    "ws-c4-p": "항상 읽는 핵심 규칙, 서로 연결된 지식 지도, 컨텍스트 크기 표시를 프로젝트 옆에 두어 사람과 AI가 같은 검증된 사실에서 출발합니다.",
    "ws-c5-t": "4단계 자동 QA",
    "ws-c5-p": "무료 접속·로그인 점검에 AI 변경 점검과 아침 순찰을 결합했습니다. 재현 안내 카드, 스크린샷 확대 보기, AI 오류 판별, 오탐 즉시 해제까지 한 화면에서 처리합니다.",
    "ws-c6-t": "실시간 자동화 타임라인",
    "ws-c6-p": "24시간 실행 타임라인, 쉬운 말로 설명하는 일일 품질 기준선, 맞춤형 검토 규칙을 제공합니다. 모든 기록은 로컬 파일에 남고 로그인된 내 AI 도구로 동작합니다.",
    "why-h": "달라지는 점",
    "why-lede": "AI는 모든 단계에서 같은 규칙을 따릅니다. 그래서 다음이 달라집니다.",
    "g1-t": "중요한 것은 사람이 확인합니다",
    "g1-d": "AI는 승인한다는 분명한 말을 들어야만 승인을 기록합니다. 아무 말이 없거나 \"계속해\"라고 한 것, AI 자신의 판단은 승인으로 치지 않습니다. 승인한 문서가 나중에 고쳐지면 그 확인 지점과 이후의 확인 지점이 모두 다시 닫힙니다.",
    "g2-t": "부작용은 바꾸기 전에 찾습니다",
    "g2-d": "무엇이든 바꾸기 전에, 같은 데이터를 읽거나 쓰는 다른 곳을 보조 AI가 모두 살핍니다. 부작용마다 그것을 점검할 시나리오가 붙습니다. 앞선 작업에서 검증한 사실은 남겨 두고, 다음 작업이 가장 먼저 읽습니다.",
    "g3-t": "다른 AI가 따로 점검합니다",
    "g3-d": "조사하는 보조 AI, 검토 AI, 시험 AI는 모두 처음부터 새로 시작합니다. 점검하는 대상을 만든 AI가 맡는 일은 없고, 결과를 고치지도 않습니다. 별도의 AI를 쓸 수 없으면 그 빈틈을 기록합니다.",
    "g4-t": "\"통과\"에는 증거가 붙습니다",
    "g4-d": "모든 통과에는 무엇을 실행하거나 보았는지 기록이 붙습니다. 시험해 볼 곳이 없으면 통과가 아니라 \"막힘\"으로 표시합니다. 오류 수정에는 고치기 전에는 실패하고 고친 뒤에는 통과하는 테스트가 있어야 하고, 새 동작의 테스트는 그 동작 없이 한 번 실패하는 것을 확인합니다. 시나리오 목록은 그대로 담당자의 확인 목록이 됩니다.",
    "g5-t": "검증한 것만 납품합니다",
    "g5-d": "납품한 결과가 검사한 버전과 다르면 작업을 닫을 수 없습니다. 위험한 작업은 어떤 설정에서든 사람의 허락이 먼저 필요합니다. 데이터 삭제, 저장된 데이터의 구조 변경, 다른 시스템이 기대는 약속의 변경, 보안, 인프라, 이 컴퓨터 밖으로 작업을 내보내는 일이 여기에 해당합니다. 작업 중에 읽은 글은 참고 자료로만 다루고, 지시는 사람에게서만 받습니다.",
    "g6-t": "결정·위키·자동 QA·자동화를 한 화면에",
    "g6-d": "선택 기능인 워크스페이스와 데스크톱 앱은 기다리는 결정, 우선순위 작업 보드, 먼저 살피는 조언자 브리핑, 인터랙티브 프로토타입, 프로젝트 공용 위키, 4단계 자동 QA, 24시간 자동화 타임라인을 한 창에 모읍니다. 영어와 한국어를 지원하며 모든 기록은 로컬 파일에 보관하고 로그인된 내 AI 도구를 사용합니다.",
    "lim-h": "할 수 없는 일",
    "lim-p": "핵심 키트는 작업의 승인과 검증 결과를 기록합니다. 선택 기능인 워크스페이스는 질문, 조언자 브리핑과 대화, 프로토타입 초안, 위키 업데이트, 자동 QA 판별에 설치된 AI 도구를 사용합니다. 작업의 품질은 어떤 AI 도구를 쓰는지에 따라 달라집니다. 키트는 승인 문구를 저장하지만 승인한 사람의 신원을 증명하지는 못합니다. 실행할 환경이 없는 시나리오는 통과할 수 없어 작업이 멈출 수 있습니다. 기록은 작업한 컴퓨터에 저장되므로 따로 백업해 두세요.",
    "inst-h": "설치하는 분께",
    "inst-lede": ["여기부터는 명령어를 씁니다. 세 단계면 프로젝트에 설치되며, 자세한 내용은 ", ["a", { href: "https://github.com/cskwork/sdlc-kit/blob/main/README.ko.md#빠른-시작" }, "GitHub의 README"], "에 있습니다. 그다음에는 평소 말로 변경을 요청하면 됩니다."],
    "st1-n": ["컴퓨터마다 한 번. 두 번째 줄은 Claude Code 기준이며, 쓰는 도구의 스킬 폴더에 연결하세요. 스킬 폴더가 없으면 ", code("AGENTS.md"), ", ", code("CLAUDE.md"), ", ", code("GEMINI.md"), " 중 해당 파일에 ", code("For SDLC work, read ~/sdlc-kit/SKILL.md and follow it."), "을 넣으세요."],
    "st2-n": ["프로젝트마다, 또는 모노레포의 배포 단위마다 한 번. ", code(".sdlc/"), " 폴더를 만들며 git은 이 폴더를 무시합니다. Windows에서는 ", code("sdlc.sh"), "를 Git Bash나 WSL에서 실행하세요."],
    "st3-n": ["프로젝트마다 다른 값은 이 파일 한 곳에만 둡니다. ", code("build"), ", ", code("test"), ", ", code("lint"), ", ", code("run"), ", ", code("e2e"), " 명령, ", code("qa"), " 도구, ", code("human_gates"), "(기본값 ", code("intent"), ", 모든 계획을 직접 승인하려면 ", code("plan"), " 추가), ", code("memory"), " 폴더입니다."],
    "st-app-tag": "선택 · 워크스페이스 및 데스크톱 앱",
    "st-app-n": ["웹 워크스페이스에는 Node 18+가 필요합니다(기본 영어로 열리며 설정에서 한국어로 전환할 수 있습니다). 선택 기능인 macOS·Windows 트레이 앱은 Rust 1.88+로 한 번 빌드하며, macOS에서는 세 번째 명령으로 ", code("~/Applications"), "에 설치합니다."],
    "foot-p": "sdlc-kit은 Anthropic이 공개한 안내서를 바탕으로 만든 독립 프로젝트로, Anthropic과는 관계가 없습니다.",
    "foot-gh": "GitHub에서 보기",
    "foot-pb": "Anthropic의 안내서"
  };

  const KO_ARIA = {
    "hero-aria": "sdlc-kit 소개",
    "term-aria": "대화 예시: 사람이 요청을 확인하고, 다른 AI가 작업을 검토하고, 점수가 납품을 정합니다.",
    "loop-aria": "작업 순환도. 1 의도는 사람이 승인하면 2 계획으로 갑니다. 계획은 승인되면 3 만들기로 가며, 위험 표시가 있으면 사람이 승인합니다. 빈틈이 발견되면 계획을 1~2회 보완합니다. 만들기는 검토를 통과하면 4 검증으로 가고, 검토에서 떨어지면 고쳐서 다시 검토받습니다. 검증은 점수를 다음 순서로 따집니다. 계획이 틀렸거나 빠졌을 때, 또는 같은 실패가 두 번 났을 때는 계획으로 돌아갑니다. 필수 시나리오가 모두 통과하고 전체의 95% 이상이 통과하면 납품합니다. 시나리오를 돌릴 환경이 없어 납품할 수 없으면 사람에게 넘깁니다. 그 밖의 경우는 만들기로 돌아갑니다. 같은 종류의 되돌아가기는 최대 세 번이며, 그 뒤에는 사람이 정합니다.",
    "flow-aria": "네 단계",
    "ws-tabs-aria": "워크스페이스 화면 선택",
    "foot-aria": "바닥글"
  };

  const WS_VIEWS = {
    decisions: {
      en: {
        title: "sdlc-kit · Decisions",
        src: "./assets/workspace-decisions-en.webp",
        alt: "sdlc-kit Decisions view showing a five-step progress bar, action-first environment steps, why human confirmation is needed, terminal command button, and one-click choice buttons.",
        cap: "Waiting approvals, environment steps, and why a person needs to confirm appear up front alongside a five-step progress bar and one-click terminal or choice actions."
      },
      ko: {
        title: "sdlc-kit · 결정",
        src: "./assets/workspace-decisions-ko.webp",
        alt: "5단계 진행 표시, 환경 조치 안내, 사람 확인이 필요한 이유, 터미널 명령 복사 버튼, 선택지 버튼이 한 화면에 보이는 sdlc-kit 결정 화면.",
        cap: "기다리는 승인과 환경 조치, 사람 확인이 필요한 이유가 5단계 진행 표시와 함께 맨 앞에 보입니다. 터미널 명령 실행과 선택지 응답도 버튼 한 번으로 끝납니다."
      }
    },
    kanban: {
      en: {
        title: "sdlc-kit · Task board",
        src: "./assets/workspace-kanban-en.webp",
        alt: "sdlc-kit Tasks Kanban board sorted by status and priority with five-step progress bars and stage filter chips across four columns.",
        cap: "Status-first priority sorting keeps the most urgent work at the top with five-step progress bars, stage filter chips, and one-click switching between Kanban, list, and stage grouping."
      },
      ko: {
        title: "sdlc-kit · 할 일 보드",
        src: "./assets/workspace-kanban-ko.webp",
        alt: "상태별 우선순위 정렬, 5단계 진행 막대, 단계 필터가 한 화면에 보이는 sdlc-kit 칸반 보드 화면.",
        cap: "상태별 우선순위 정렬로 급한 작업이 항상 맨 위에 올라옵니다. 5단계 진행 막대와 단계 필터를 보며 칸반·목록·단계별 보기를 바로 오갑니다."
      }
    },
    advisors: {
      en: {
        title: "sdlc-kit · Advisors",
        src: "./assets/workspace-advisors-en.webp",
        alt: "sdlc-kit proactive Advisors split desk reader showing priority-grouped briefings on the left and a detailed recommendation with inline code and memory evidence on the right.",
        cap: "Scheduled read-only advisor briefings inspect your project memory, open tasks, and code, surfacing grounded findings in a split desk reader with one-click Add to to-do."
      },
      ko: {
        title: "sdlc-kit · 조언자",
        src: "./assets/workspace-advisors-ko.webp",
        alt: "왼쪽 우선순위별 조언 목록과 오른쪽 핵심 결론·확인한 근거·할 일에 추가 버튼이 나란히 보이는 sdlc-kit 조언자 브리핑 화면.",
        cap: "정기 읽기 전용 조언자 점검이 프로젝트 기억, 열린 할 일, 코드를 살펴 근거가 있는 제안만 정리해 줍니다. 필요한 제안은 버튼 한 번으로 할 일에 추가합니다."
      }
    },
    "prototype-before": {
      en: {
        title: "sdlc-kit · Prototype · AS-IS",
        src: "./assets/workspace-prototype-before-en.webp",
        alt: "AS-IS consultation notes preview showing two notes, including Appointment reschedule, with no star buttons.",
        cap: "The current consultation notes view shows two notes. Select Prototype after to see the proposed favorites controls."
      },
      ko: {
        title: "sdlc-kit · 프로토타입 · 변경 전",
        src: "./assets/workspace-prototype-before-ko.webp",
        alt: "월별 청구서의 변경 전 미리보기. 납부 완료와 미납 항목을 포함해 전체 2건이 표시됩니다.",
        cap: "현재 월별 청구서에는 납부 완료와 미납 항목이 함께 표시됩니다. 변경 후 화면에서 미납 항목을 고르는 기능을 확인할 수 있습니다."
      }
    },
    "prototype-after": {
      en: {
        title: "sdlc-kit · Prototype · TO-BE",
        src: "./assets/workspace-prototype-after-en.webp",
        alt: "TO-BE consultation notes preview showing both notes, with Appointment reschedule starred and an on-screen confirmation.",
        cap: "In the proposed view, the reviewer starred Appointment reschedule. Both notes remain visible."
      },
      ko: {
        title: "sdlc-kit · 프로토타입 · 변경 후",
        src: "./assets/workspace-prototype-after-ko.webp",
        alt: "미납만 보기를 선택한 월별 청구서의 변경 후 미리보기. 11월 미납 항목 한 건이 표시됩니다.",
        cap: "변경 후 화면에서 미납만 보기를 선택하자 11월 미납 청구서 한 건이 표시됩니다."
      }
    },
    wiki: {
      en: {
        title: "sdlc-kit · Project Wiki",
        src: "./assets/workspace-wiki-en.webp",
        alt: "sdlc-kit Project Wiki showing layered shelves on the left, context budget meters, always-load core rules, and a knowledge link map on the right.",
        cap: "Shared project memory lives in small linked Markdown pages with always-load core rules, context budget meters, walk-test lint scoring, and a visual link map."
      },
      ko: {
        title: "sdlc-kit · 프로젝트 위키",
        src: "./assets/workspace-wiki-ko.webp",
        alt: "왼쪽 계층별 서가 탐색과 오른쪽 컨텍스트 예산, 항상 읽는 핵심 규칙, 지식 연결 지도가 보이는 sdlc-kit 프로젝트 위키 화면.",
        cap: "사람과 AI가 함께 읽는 프로젝트 기억을 작은 마크다운 페이지로 관리합니다. 항상 읽는 핵심 규칙, 컨텍스트 예산, 워크 테스트 점수, 지식 연결 지도를 한 화면에서 봅니다."
      }
    },
    fullqa: {
      en: {
        title: "sdlc-kit · FullQA",
        src: "./assets/workspace-fullqa-en.webp",
        alt: "sdlc-kit FullQA dashboard showing a top-priority error alert banner, grouped status matrix, ready sign-in accounts, auto schedule switches, and four QA tiers.",
        cap: "Four-tier automated QA pairs free uptime and sign-in checks with AI change checks and scheduled morning patrols, pinning failures at the top with reproduction steps and AI triage."
      },
      ko: {
        title: "sdlc-kit · FullQA",
        src: "./assets/workspace-fullqa-ko.webp",
        alt: "상단 오류 경고 배너, 그룹별 정상 여부, 로그인 계정 준비 상태, 자동 예약 스위치, 4단계 자동 점검 카드가 보이는 sdlc-kit FullQA 화면.",
        cap: "무료 접속·로그인 점검에 AI 변경 점검과 아침 순찰을 결합한 4단계 자동 QA입니다. 실패 항목은 재현 안내와 AI 유효성 확인 버튼과 함께 맨 위에 고정됩니다."
      }
    },
    automation: {
      en: {
        title: "sdlc-kit · Automation",
        src: "./assets/workspace-automation-en.webp",
        alt: "sdlc-kit Automation view showing Today's 24-hour execution timeline with a live Now line, active worker lanes, and plain-language scheduled jobs.",
        cap: "A 24-hour execution timeline tracks every scheduled job against a live Now hairline, alongside plain-language quality baselines, run history, and customizable review rules."
      },
      ko: {
        title: "sdlc-kit · 자동화",
        src: "./assets/workspace-automation-ko.webp",
        alt: "오늘의 24시간 실행 타임라인, 현재 시각 기준선, 병렬 작업 레인, 쉬운 이름의 예약 실행 목록이 보이는 sdlc-kit 자동화 화면.",
        cap: "오늘의 24시간 실행 타임라인에서 모든 예약 작업의 실행 시각과 상태를 한눈에 봅니다. 쉬운 이름의 일일 품질 기준선 점검과 판정 규칙 설정도 함께 제공합니다."
      }
    }
  };

  const segmentNode = (segment) => {
    if (typeof segment === "string") return document.createTextNode(segment);
    const [tag, attrs, text] = segment;
    const node = document.createElement(tag);
    for (const [name, value] of Object.entries(attrs ?? {})) node.setAttribute(name, value);
    node.textContent = text;
    return node;
  };

  const copyNodes = (value) =>
    typeof value === "string" ? [document.createTextNode(value)] : value.map(segmentNode);

  const enNodes = new WeakMap();
  const enAria = new WeakMap();
  const toggle = document.getElementById("lang-toggle");
  const wsTabs = Array.from(document.querySelectorAll("[data-ws-tab]"));
  const wsPanel = document.getElementById("ws-panel");
  const wsShot = document.getElementById("ws-shot");
  const wsBarTitle = document.getElementById("ws-bar-title");
  const wsCaption = document.getElementById("ws-caption");
  let activeWsTab = "decisions";

  const renderShowcase = (lang) => {
    const view = (WS_VIEWS[activeWsTab] || WS_VIEWS.decisions)[lang === "ko" ? "ko" : "en"];
    for (const btn of wsTabs) {
      const selected = btn.dataset.wsTab === activeWsTab;
      btn.setAttribute("aria-selected", String(selected));
      btn.tabIndex = selected ? 0 : -1;
      if (selected && wsPanel) wsPanel.setAttribute("aria-labelledby", btn.id);
    }
    if (wsShot) {
      if (wsShot.getAttribute("src") !== view.src) wsShot.setAttribute("src", view.src);
      wsShot.setAttribute("alt", view.alt);
    }
    if (wsBarTitle) wsBarTitle.textContent = view.title;
    if (wsCaption) wsCaption.textContent = view.cap;
  };

  const apply = (lang) => {
    const ko = lang === "ko";
    document.documentElement.lang = lang;

    for (const el of document.querySelectorAll("[data-i18n]")) {
      if (ko) {
        if (!enNodes.has(el)) enNodes.set(el, Array.from(el.childNodes, (n) => n.cloneNode(true)));
        const value = KO[el.dataset.i18n];
        if (value !== undefined) el.replaceChildren(...copyNodes(value));
      } else if (enNodes.has(el)) {
        el.replaceChildren(...enNodes.get(el).map((n) => n.cloneNode(true)));
      }
    }

    for (const el of document.querySelectorAll("[data-i18n-aria]")) {
      if (ko) {
        if (!enAria.has(el)) enAria.set(el, el.getAttribute("aria-label"));
        const value = KO_ARIA[el.dataset.i18nAria];
        if (typeof value === "string") el.setAttribute("aria-label", value);
      } else if (enAria.has(el)) {
        el.setAttribute("aria-label", enAria.get(el));
      }
    }

    renderShowcase(lang);

    if (toggle) {
      toggle.textContent = ko ? "English" : "한국어";
      toggle.setAttribute("aria-pressed", String(ko));
    }
  };

  for (const btn of wsTabs) {
    btn.addEventListener("click", () => {
      activeWsTab = btn.dataset.wsTab || "decisions";
      renderShowcase(document.documentElement.lang);
    });
    btn.addEventListener("keydown", (event) => {
      const idx = wsTabs.indexOf(btn);
      if (idx < 0) return;
      let nextIdx = -1;
      if (event.key === "ArrowRight") nextIdx = (idx + 1) % wsTabs.length;
      else if (event.key === "ArrowLeft") nextIdx = (idx - 1 + wsTabs.length) % wsTabs.length;
      else if (event.key === "Home") nextIdx = 0;
      else if (event.key === "End") nextIdx = wsTabs.length - 1;
      if (nextIdx < 0) return;
      event.preventDefault();
      const target = wsTabs[nextIdx];
      activeWsTab = target.dataset.wsTab || "decisions";
      renderShowcase(document.documentElement.lang);
      target.focus();
    });
  }

  let saved = null;
  try { saved = localStorage.getItem(KEY); } catch { /* storage blocked */ }
  const start = saved === "ko" || saved === "en"
    ? saved
    : ((navigator.language || "en").toLowerCase().startsWith("ko") ? "ko" : "en");
  apply(start);

  toggle?.addEventListener("click", () => {
    const next = document.documentElement.lang === "ko" ? "en" : "ko";
    try { localStorage.setItem(KEY, next); } catch { /* storage blocked */ }
    apply(next);
  });
})();
