<div align="center">

# sdlc-kit

### 코딩 에이전트가 제 숙제를 스스로 채점하지 않게 합니다.

**어떤 코드베이스, 어떤 도메인에서든 쓰는 AI 코딩 에이전트용 4단계 SDLC.**

Intent → Plan → Build → Evidence. 코드를 쓰기 전에는 여러 탐색 에이전트를 나란히 돌려 조사하고, 코드를 쓴 뒤에는 따로 띄운 리뷰어가 공격적으로 검토하며, 마지막에는 점수를 매겨 다음 단계를 정합니다.

[![Release](https://img.shields.io/github/v/release/cskwork/sdlc-kit?style=flat-square&color=C79A55)](https://github.com/cskwork/sdlc-kit/releases/latest)
[![GitHub Pages](https://img.shields.io/badge/live_site-open-C79A55?style=flat-square)](https://cskwork.github.io/sdlc-kit/)

[**사이트 보기**](https://cskwork.github.io/sdlc-kit/) · [**빠른 시작**](#빠른-시작) · [**계약 문서**](SKILL.md) · [**English**](README.md)

</div>

---

코드는 이제 빨리 나옵니다. **틀렸을 때 드는 비용은 여전히 큽니다.** 코드부터
쓰는 에이전트는 부작용을 가장 늦게 발견하고, 자기 작업을 자기가 검사하는
에이전트는 문제를 잘 찾지 못합니다. sdlc-kit은 이해를 맨 앞에, 독립된 증명을
맨 뒤에 두고, 그 사이는 작게 유지합니다.

[Anthropic의 AI-Native SDLC playbook](https://claude.com/blog/the-ai-native-sdlc-playbook)을
바탕으로 했고, 특정 하네스가 필요 없습니다. 핵심 루프는 Markdown 파일과 셸 스크립트
하나로 되어 있습니다. 개인 to-do는 Node 18+가 필요한 선택 기능입니다.

**규칙 문서나 프롬프트 모음과 다른 점.** 그런 문서는 에이전트에게 지켜 달라고
부탁합니다. sdlc-kit에서는 스크립트가 확인 지점을 관리합니다. 승인은 사람이 읽은 그 글에만
유효해서 글이 바뀌면 풀리고, 반영할지 되돌릴지는 에이전트가 아니라 `sdlc.sh score`가 정합니다.

> sdlc-kit은 독립 프로젝트이며 Anthropic과 관계가 없습니다.

## 루프

```mermaid
flowchart LR
  I["1 Intent"] -->|사람 승인| P["2 Plan"]
  P -. 빈틈 발견 .-> P
  P -->|계획 승인| B["3 Build"]
  B -. 리뷰 FAIL: 고치고 다시 리뷰 .-> B
  B -->|리뷰 PASS| E["4 Evidence"]
  E -. 계획이 틀렸거나 같은 실패 반복 .-> P
  E -. 코드 실패 .-> B
  E -->|must 전부 통과, 전체 95% 이상 또는 실패 없음| D(["반영"])
  E -->|must를 돌릴 환경 없음| H(["사람이 결정"])
```

| 단계 | 하는 일 | 되돌아가는 때 |
|---|---|---|
| **1 Intent** | 요청한 것, 에이전트가 이해한 것, 그 이해에 숨은 위험을 적고, 여섯 영역으로 명확도를 매깁니다. 90%에 못 미치면 에이전트가 코드를 살피고, 버그를 재현하고, 스펙을 조사하거나, 티켓·이슈·PR에서 요청자에게 묻습니다. 맨 위 세 줄 요약(At a glance)으로 시작하고 에이전트용 근거는 맨 아래에 둡니다. 각 제목의 뜻은 아래 표에 있습니다. 사람은 "이게 원하는 것인가?"에 답해 승인합니다. | — |
| **2 Plan** | 여러 scout가 나란히 정본·데이터·로직·사용자 흐름을 조사해 `refs/`에 남깁니다. `PLAN.md` 한 장에 AS-IS → TO-BE, 부작용, QA가 돌릴 시나리오를 담습니다. | 누락 점검에서 빈틈이 나올 때 |
| **3 Build** | 가장 작은 완전한 변경을 만들어 커밋하고, 별도 리뷰어가 공격적으로 검토합니다. | 리뷰 FAIL: 고치고 다시 리뷰 |
| **4 Evidence** | 실제 검사 뒤, 모든 시나리오를 각 페르소나로 실제 인터페이스에서 돌립니다. 점수와 다음 경로는 에이전트가 아니라 `sdlc.sh score`가 정합니다. | 계획이 틀렸거나 같은 실패 반복 → Plan, 코드 실패 → Build |

### intent.md 제목 읽는 법

제목과 항목 이름은 영어로 두고 본문은 요청한 사람의 언어로 씁니다.

| 제목·항목 | 뜻 |
|---|---|
| **At a glance** — What changes · Not included · Your call | 한눈에 보기: 끝나면 무엇이 바뀌는지, 빠지는 것 중 가장 큰 것, 사람이 정해야 할 것 |
| **What was asked** | 요청 원문 또는 충실한 발췌 |
| **Why this came up** | 요청이 생긴 배경(이력). 요청·티켓·스레드에 이유가 있으면 인용하고, 없으면 티켓 이력·연결 이슈·커밋·memory로 추정해 줄 앞에 `(추정)`과 근거를 붙입니다. 추정을 사실처럼 쓰지 않습니다. |
| **What we will do** — Included · Not included · Done when | 이번에 할 일, 하지 않을 일(이유 포함), 끝났다고 볼 기준 `O1..On`(눈으로 확인 가능) |
| **Risks** | 이 요청에 숨은 위험. ⚠️는 사람의 권한이 필요한 것 |
| **Shipping** — Ship to · Note · Allowed | 어디까지 반영할지(`local`·`pr`·`deploy`), 부가 설명, 사람이 허락했는지 |
| **Questions for you** | 답이 없으면 승인할 수 없는 질문. 답하면 `— resolved:`가 붙습니다 |
| **Key terms** | 요청을 좌우하는 용어와 그 뜻 |
| **How sure we are** — Goal · Boundaries · Today · After · Done when · Limits | 확신 정도: 목표, 범위 경계, 지금 동작, 바뀐 뒤 동작, 완료 기준, 제약을 `clear`·`assumed`·`open`으로 매기고 90%가 넘어야 승인 |
| **Facts** | 위 판단의 근거 `F1..`와 출처 |

v2.13.0까지의 제목(Bottom line, Understood as, Clarity, Delivery 등)으로 쓴 intent.md도 `sdlc.sh`가 그대로 읽습니다.

되돌아가는 횟수는 리뷰 FAIL, Plan 복귀, Build 복귀마다 세 번까지입니다. 넘으면
루프가 멈추고 사람이 정하며, `sdlc.sh approve plan --human`으로만 다시 시작합니다.
못 돌린 시나리오는 통과로 치지 않습니다. 필수 시나리오면 사람을 기다리고, 선택
시나리오면 확인하지 못함으로 적고 반영합니다. 시나리오를 지우는 것은 사람만 할 수 있고,
PASS에는 반드시 로그가 붙어야 합니다.

## 빠른 시작

```bash
# 1. 한 번 설치하고, 에이전트가 스킬을 찾는 폴더에 연결
git clone https://github.com/cskwork/sdlc-kit ~/sdlc-kit
mkdir -p ~/.claude/skills && ln -s ~/sdlc-kit ~/.claude/skills/sdlc-kit    # Claude Code
mkdir -p ~/.agents/skills && ln -s ~/sdlc-kit ~/.agents/skills/sdlc-kit    # Codex, Gemini CLI

# 2. 프로젝트(또는 모노레포의 배포 단위)에 씨앗 심기
#    먼저 프로젝트 폴더로 이동하세요. init은 지금 있는 폴더를 준비하고 그 경로를 알려 줍니다
~/sdlc-kit/sdlc.sh init
${EDITOR:-nano} .sdlc/config.md                  # build, test, lint, run, e2e, qa
```

에이전트에게 맡기기 전에 게이트가 어떻게 동작하는지 보려면
`bash ~/sdlc-kit/examples/first-feature.sh --ko`를 실행하세요. AI나 계정 없이 임시 폴더에서 작은 기능
하나를 실제 스크립트로 네 단계까지 진행합니다. 각 단계는 [첫 기능 만들기](docs/guide.ko.md)에서
설명하고, 모든 명령과 설정은 [명령과 설정](docs/reference.ko.md), 메시지의 뜻은
[문제 해결](docs/troubleshooting.ko.md)에 있습니다.

스킬 폴더가 없는 하네스라면 지침 파일(`AGENTS.md`, `CLAUDE.md`, `GEMINI.md`)에
`For SDLC work, read ~/sdlc-kit/SKILL.md and follow it.`을 넣으세요. 그다음
"CSV 내보내기 추가", "로그인 리다이렉트 고쳐 줘"처럼 평소 말로 요청하면 에이전트가
루프를 돕니다. 다음에 할 일은 언제든 `sdlc.sh next <slug>`가 알려 줍니다.

## 기능 하나가 남기는 것

```
.sdlc/work/<slug>/
  intent.md     요청과 그 배경, 할 일, 위험, 확신 정도
  refs/         scout 결과와 intent 점검: source.md data.md logic.md flow.md learnings.md intent-check.md
  PLAN.md       한 장: 이해, AS-IS → TO-BE, 부작용, 변경, 시나리오
  review.md     리뷰 라운드, 각 라운드는 VERDICT로 끝남
  evidence.md   검사, 시나리오별 결과 한 행, 반영 기록
  logs/         모든 PASS·FAIL 뒤의 원본 출력, scripts/는 시나리오별 재실행 스크립트
```

끝난 기능은 `.sdlc/archive/`로 옮겨지고, `logs/` 아래 다시 만들 수 있는 캐시
(`gradle-home`, `node_modules`, `build` 등, config.md `prune:`)는 지웁니다.
검증된 사실은 `memory` 폴더로 옮깁니다. 코드에서 싸게 알 수 없는, 다시 쓸 사실·규칙·함정만
둡니다. 사실 한 줄은 근거와 날짜로 끝납니다(`[verified: <경로> @ <sha> | as-of: <날짜>]`,
`[source: <slug 또는 대화 기록> | as-of: <날짜>]`, `[unconfirmed]`). 에이전트는 close 때만이
아니라, 그런 것을 검증하거나 함정에 빠진 그 순간에 페이지를 씁니다. `INDEX.md` 맨 위의
`## Core`는 사람이 관리하는 칸으로, 모든 에이전트에게 필요한 규칙 몇 개만 한 줄과 링크로
둡니다(25줄, `memory_core_kb` 이하). 그 아래는 페이지마다 한 줄인 생성 목록입니다(`sdlc.sh memory
index`가 다시 만들고 `close`가 갱신). 색인은 없는 파일을 가리키는 링크, `MOVED TO` 껍데기 페이지,
근거 표시 없는 페이지, `memory_page_kb`를 넘는 페이지, `## Current picture` 없이 8,000바이트를
넘는 페이지도 셉니다. 에이전트는 색인부터 읽고 그 색인이 가리키는 페이지만 열며, 항목이 없으면
memory를 grep합니다. `close <slug> shipped`에는 evidence.md Shipping의 `Memory:` 줄(고친 페이지,
또는 `none — <이유>`)이 필요합니다. 그 안의 `glossary.md`가 프로젝트 용어집입니다. Intent는
요청의 용어를 여기에 대조하고, Evidence는 기능에서 확정한 용어를 여기에 더합니다.

`sdlc.sh dream --check`는 마지막 정리 뒤 기능 3개가 닫혔거나(shipped·dropped 모두), 하나 이상
닫힌 채 14일이 지나면 10으로 끝나고(닫힌 것이 없으면 하지 않음, 예: `due: 3/3 closes since <시각>`),
닫힘이 적은 주에는 `sdlc.sh dream --force`로 언제든 정리 지시를 출력할 수 있습니다.
`sdlc.sh dream`은 새 에이전트에게 줄 지시(`roles/dreamer.md`)를 출력할 뿐 아무것도 기록하지
않습니다. 그 에이전트는 memory를 HEAD 코드와, 세션에서 일어난 일은 그 기능의 대화 기록과 `logs/`와
대조해 낡은 내용을 고치거나(대체됨·충돌 표시) 지우고, 중복을 합치고, 여러 세션에서 되풀이된 실수를
규칙으로 만들고, `## Core` 규칙을 올리고 내리고, 닫힌 기능에서 쓸 사실을 거두고, 크기 예산을
지킵니다. 마지막 단계 `sdlc.sh dream --done [--through <시각>] [--note <메모>]`가 `.dream-state`에
기록합니다(지시문이 `--through` 시각을 알려 주므로 그 뒤에 닫힌 기능은 다음 정리 대상으로 남음).
dreamer가 `.dream-log.md`를 쓰지 않았으면 한 줄을 더합니다. 일정 실행기가 dreamer를 띄우지
못해도 정리 차례를 잃지 않습니다.

대화 기록(transcript)은 dream이 메모를 대조하는 세션 원본입니다. `transcripts:`에 셸 명령을 두면
프로젝트 루트에서 `{slug}`와 `{since}`(마지막 정리 UTC 시각)를 바꿔 실행하고, 그 기능의 대화
기록·로그 경로나 `경로:줄` 위치를 출력하게 합니다. 예: `transcripts: grep -rln {slug} ~/agent-sessions`.
지시문에는 기능마다 `transcripts_max`개까지 `경로` 또는 `경로:줄`만 실리고(본문은 싣지 않음),
dreamer는 파일 전체를 읽지 않고 grep합니다.

지식은 종류마다 집이 하나입니다. 프로젝트 지식은 memory 폴더가 집이고, 따로 쓰는 다른 메모 저장소
(비서의 개인 메모, 다른 노트 시스템)는 사용자 선호·피드백이나 원본 기록처럼 제 종류만 둡니다. 그런
저장소를 `peers:`에 적습니다(공백이나 쉼표로 구분, `~`와 glob 허용, 상대 경로는 프로젝트 루트 기준).
지시문에는 저장소마다 파일 수와 크기만 실리고(본문은 싣지 않음), dreamer는 손대는 사실을 그곳에서
grep하되 고치지 않으며, 중복이나 모순은 `peer: <peer 파일> duplicates|contradicts <memory 페이지> —
propose: keep in <페이지>, remove from peer` 줄로 보고해 사람이 처리하게 합니다. 한꺼번에 옮기지 않습니다.

config.md에 선택해 넣을 키와 기본값: `transcripts:`·`peers:`(비우면 없음), `transcripts_max: 20`,
`memory_core_kb: 2`, `memory_page_kb: 16`, `memory_top_kb: 64`, `memory_total_kb: 256`(색인 경고),
`dream_every: 3`, `dream_max_days: 14`, `stages:`(비우면 한 번에 반영, 아래 단계별 반영), `prune: gradle-home .gradle node_modules build .m2 target`(비우면
지우지 않음), `archive_warn_mb: 50`, `artifacts:`(비우면 없음). `artifacts:`에는 score·check ship의 작업 트리 검사와
review --uncommitted가 묶는 변경에서 뺄 추적 안 된 빌드 결과물을 git status가 보여 주는 대로 저장소 최상위 기준 glob으로 적습니다
(`artifacts: dist-dev/, coverage/`, 추적 안 된 폴더는 경로 하나로 맞춤). 뺀 경로는 경고 한 줄로 알리고, 추적 중이거나 수정된 파일은 언제나 셉니다.
빌드 폴더를 정확히 적으세요. `*`나 `*.js`처럼 넓은 glob은 커밋을 잊은 새 소스 파일까지 숨겨, 그 파일 없이 score가 통과합니다.

## 설정

프로젝트마다 다른 값은 `.sdlc/config.md` 한 곳에만 둡니다. `build`, `test`,
`lint`, `run`, `e2e` 명령, 화면이나 API를 다룰 `qa` 도구, 선택 실행기 어댑터 `qa_runner`와
그 로그인 명령 `qa_session`, `human_gates`(기본값
`intent`, 모든 plan을 직접 승인하려면 `plan` 추가, 위험 플래그가 있는 plan은
설정과 상관없이 사람이 승인), `memory` 폴더, `repos`(리뷰가 묶을 저장소.
프로젝트 루트 아래 저장소가 많으면 나열하거나 리뷰마다 `sdlc.sh review <slug> pass --repos "<경로> ..." "<메모>"`로 지정하고, 비우면 루트 아래 전부)입니다. `.sdlc/`는
`.git/info/exclude`로 git에서 빠집니다. 팀이 배운 것을 공유하려면 `memory:`를
git이 추적하는 폴더로 지정하세요.

`adapters/e2e/`가 그런 실행기 하나입니다. `qa_runner: e2e`이면 QA는 브라우저·모바일
시나리오마다 [e2e](https://www.npmjs.com/package/e2e) 테스트를 씁니다. 결정적 층(증거,
모델 없음)과, 다음 라운드부터 모델 호출 없이 재생되는 선택 agent 층으로 나뉩니다.
키트는 e2e의 에이전트 가이드를 버전 고정으로 들고 있어(Apache-2.0) 오프라인에서도
쓸 수 있고, `adapters/e2e/update.sh [버전]`으로 갱신합니다.

`adapters/fullqa/`는 `qa_runner: fullqa`용 4단계 자동 QA 어댑터입니다. 무료 결정적 점검(1단계 접속·화면 생존 확인, 2단계 로그인·핵심 메뉴 회귀 점검)과 구독 OAuth 기반 격리 AI 검증(3단계 변경 영향 점검, 4단계 비운영 아침 순찰·깨진 버튼 복구)을 분리합니다. 자세한 설정은 [`adapters/fullqa/README.md`](adapters/fullqa/README.md)에 있습니다.

## 단계별 반영

dev, 다음 staging, 다음 운영처럼 며칠에 걸쳐 반영하는 프로젝트는 config.md에 단계를 순서대로
적습니다: `stages: dev, stg, prd`. deliver 경로에서 `next`가 다음 단계를 알려 주고, 반영한
단계마다 다음 명령으로 기록합니다.

```bash
sdlc.sh ship <slug> <stage> <sha> [repo] --checked "<명령>" --output "<판정 출력 줄>"
```

`close shipped`처럼 지금 증거의 deliver 경로, 유효한 evidence, 대상에 대한 허락이 필요하고,
`local`이 아니면 `<sha>`가 원격에 있어야 합니다. `<sha>`는 검증한 `Commit:`과 트리가 같거나(`exact`)
그 커밋을 품어야 합니다(`contains`: 다른 변경과 함께 브랜치로 올린 `--no-ff` 머지). 그 커밋 자체의
변경(첫 부모 기준)이 앞뒤 문맥 줄 없이(`git apply -C0`, 바뀐 줄이 모두 남아 있는지) 그 sha 위에서 거꾸로
적용되면 `contains`입니다. 뒤의 다른 변경이 그 줄을 고쳤다면(다른 티켓이 이 티켓이 만든 파일을 고친 경우) `contains-edited`로
기록하고, 그 사이의 `git revert`가 이 커밋이나 이 커밋을 들여온 머지를 되돌렸을 때만 거부합니다(손으로 되돌린 것은 `contains-edited`로 보입니다). 기록, 출력,
`status --json`의 `stages[].match`가 어느 쪽인지 보여 줍니다. `close`의 `Shipped:` 줄은 여전히
트리가 같아야 합니다. 모르는 단계, 이미 기록한 단계, 앞 단계가 기록되지 않은 단계는 거부합니다. 단계는 채점한
증거와 그 build 차수에 묶인 `stage:` 줄로 `.state`에 한 번만 기록되고(`events.log`에는 명령과
출력이 남음), 다시 채점하거나 plan을 다시 승인하면 처음 단계부터 다시 기록합니다. 기록은 반영한 git
저장소 단위이고, 저장소는 모든 worktree와 본 checkout이 함께 쓰는 git common dir로 알아봅니다. 그래서
한 저장소의 두 폴더를 가리키는 `Commit:` 줄은 기록을 함께 쓰고, 임시 worktree에서 만든 `Commit:`은
본 checkout에서 반영할 수 있습니다. `score`가 `Commit:` 줄마다 저장소를 `.state`에 적어 두므로
worktree를 지운 뒤에도 `ship`, `next`, `close`가 동작하고, `close`는 그 저장소의 남은 폴더에서
`Shipped:` 줄을 확인하며 남은 폴더가 없으면 그렇다고 알립니다. `check ship`은 프로젝트 루트나 `Shipped:` 줄의 같은 저장소
checkout에서 커밋을 확인하고, 커밋 객체가 없으면(브랜치 삭제 후 정리, shallow clone) 그렇다고 알립니다. 저장소 identity는 `git rev-parse --path-format=absolute`(git 2.31 이상)로 읽고, 그보다 오래된 git에서는
상대 common dir로 대신합니다. 단계 이름은 영문자·숫자·`.`·`_`·`-`이고 한 번씩만,
쉼표나 공백으로 나눠 적으며 빈 항목이나 같은 줄의 `#` 주석은 허용하지 않습니다. `ship`에는 `Commit:` 줄이
가리키는 폴더를(그 checkout이든 같은 저장소의 다른 checkout이든) 주고, 그 저장소의 `Commit:` 줄은
모두 `<sha>`와 맞아야 합니다. `status`와 `next`는 `deliver READY · at stg (2/3)`처럼
보여 주고, `status --json`에는 `stage`와 `stages`가 붙습니다. 그 뒤 `close <slug> shipped`는
모든 `Commit:` 저장소가 마지막 단계에 닿아야 하고, 마지막 단계가 에이전트 손 밖이면
`close <slug> shipped --at <stage> "<이유>"`로 기록된 단계를 지정합니다. 이유와 단계는 닫힘
메모와 이벤트에 남습니다. `stages:`가 없으면 아무것도 바뀌지 않고 `ship`과 `--at`은 거부됩니다.

위험 플래그가 yes인 plan은 Risk flags 아래에 되돌리는 방법도 적습니다:
`- Undo: flag <name> | revert <what> | config <key> | none — <why>`. 없으면 `approve plan`이
거부하고 `next`는 고칠 차례를 에이전트에게 넘깁니다. 플래그가 모두 `no`인 plan에는 필요 없고, 이
규칙 전에 승인된 plan은 승인이 유지됩니다. Undo가 플래그를 가리키면 Shipping의
`Policy:` 줄에 그 플래그를 지우는 후속 작업을 적습니다.
Shipping의 선택 항목인 `Follow-ups:`에는 후속 작업의 slug를 쉼표로 구분해 적거나
`none`을 적습니다.

## 늘 지키는 규칙

- **권한은 게이트와 별개입니다.** 데이터 유실, 마이그레이션, 공개 API 변경,
  보안에 민감한 코드, 인프라 변경, push·merge·배포, 티켓에 다는 댓글은 어떤
  설정에서든 사람이 미리 허락해야 합니다.
- **독립된 눈.** scout, 리뷰어, QA는 작업을 만든 컨텍스트가 아닌 새 컨텍스트에서
  돕니다.
- **주장 대신 증거.** 실행 환경이 없으면 PASS가 아니라 BLOCKED입니다. must가 BLOCKED이면
  사람을 기다리고, 선택 시나리오만 BLOCKED이면 확인하지 못함(`not verified`)으로 적고 반영합니다. 버그 수정에는
  수정 전에 실패한 테스트가 있어야 하고, 새 동작의 테스트는 그 동작 없이 한 번
  실패하는 것을 확인합니다.
- **검증한 것만 반영.** push·merge·배포 전에 `sdlc.sh check ship <slug>`를 돌립니다.
  지금 증거로 deliver 경로가 나왔고, QA가 검증한 커밋이 체크아웃되어 있고, 대상에 대한
  허락이 있을 때만 `GATE OPEN`을 출력합니다. 반영한 트리가 검증한 커밋과 다르면
  `close`가 거부합니다. `sdlc.sh check shipping <slug>`는 close가 보는 증거 검사
  (Shipping 줄·Shipped 트리·Memory)를 배포 단계 사다리와 변경 없이 돌립니다.
  마지막 단계를 나중에 스크립트가 기록하는 호출자가 close가 거부할 빈칸을 미리 압니다.

Build는 [ponytail](https://github.com/DietrichGebert/ponytail) 방식(가장 작은
완전한 변경)을 따릅니다. 규칙은 단계 문서에 들어 있어서 다른 스킬이 필요 없습니다.

## 호스트에서 돌리기

`sdlc.sh status --json`은 모든 기능의 단계, 상태, 점수, 경로와 `ageDays`(첫 이벤트와 폴더를 만든 때
중 이른 쪽부터), `lastEventAt`, `stage`, `stages`를 보여 줍니다.
작업 자료만 있는 폴더는 `intent` / `READY`로 표시하고 `not started` 안내를
붙입니다. `sdlc.sh new <slug>`로 시작하면 그 폴더의 파일을 보존합니다.

`sdlc.sh new <slug> --from <parent>`는 진행 중이거나 보관된 기능에 후속 작업을
연결합니다. 후속 작업의 intent에 `Follows:`를 적고, 부모의 `Source:` 값이 있으면
복사합니다. 상태는 텍스트와 JSON으로 관계를 보여 줍니다. JSON의 `parent`는
slug 또는 null이고, `follow_ups`에는 보관된 후속 작업의 slug도 들어갑니다.

`sdlc.sh stats [--json] [--since YYYY-MM-DD]`는 열린·보관된 기능의 `events.log`(상태가 바뀔 때마다
UTC 시각, 명령, 바뀐 뒤 단계, 결과, 내용을 한 줄씩 덧붙이는 기록)를 모아 단계·상태별 수, 단계별
소요 시간 중앙값과 p90, 채점 횟수, plan·build 복귀, BLOCKED 이유 상위, 주별 닫힘 수를 보여 줍니다.
`events.log`가 없는 기능은 legacy로, 기록이 `new`로 시작하지 않는 기능(기록을 시작할 때 이미
진행 중이던 것)은 partial로 세고 둘 다 시간 계산에서 뺍니다. `events.log` 덧붙이기가 실패하면
경고만 하고 명령은 그대로 끝납니다.
변경이 필요 없는 깔끔한 티켓이나 중복 티켓은 `sdlc.sh close <slug> shipped --no-change "<이유>"`로 가짜 diff 없이 명시적으로 닫습니다.

`sdlc.sh next <slug>`는 `0` 진행 가능, `10` 사람 필요, `20` 막힘, `30` 완료로
끝납니다. 스크립트는 기록하고 보고할 뿐 모델을 돌리지 않습니다. 무인 실행은
기록된 사람의 허락만큼만 반영합니다. 따로 허락하지 않았다면 로컬 커밋까지입니다.
Windows에서는 Git Bash나 WSL로 `sdlc.sh`를 실행하세요.

## 개인 to-do

**할 일 → 자동 작업**에서 프로젝트와 목표, 완료 조건을 입력합니다. 앱을 닫아도 허용된 로컬 작업은 구현, 독립 리뷰, 검증을 이어갑니다. 설정에서 프로젝트별로 ‘필수만’, ‘직접 지정’, ‘일시정지’를 선택합니다. 기본 화면은 결정·할 일·자동화이며 나머지 기능은 더보기에 있습니다.

**설정 → 로컬 작업 자동화**에서 저장소의 절대 경로와 권한(조사만 또는 로컬 수정·커밋)을 선택하고 이 컴퓨터에서 승인합니다. 모델이 프로젝트 내용을 처리할 수 있는 폴더만 연결하세요. 새 작업마다 별도 Git 작업 폴더와 브랜치를 만듭니다. 테스트가 실패하면 한도 안에서 수정을 시도하고 다시 확인합니다. **자동화 → 비용과 성과**에서 작업별 비용, 무개입 완료율과 재작업률을 확인할 수 있습니다. [연결·복구 방법](docs/local-automation.md)

여러 프로젝트의 할 일을 사람이 읽을 수 있는 `~/.sdlc/todo.md` 하나에 모읍니다.
트레이 배지, TUI, 데스크톱 앱, localhost 통합 웹 워크스페이스가 같은 파일을 실시간으로 보여 주고 고칩니다.
다른 파일을 쓰려면 `SDLC_TODO`를 지정하세요.
이 선택 기능에는 Node 18+가 필요하고, 핵심 루프는 여전히 bash만 있으면 됩니다.

```bash
cargo build --release --manifest-path ~/sdlc-kit/todo/app/Cargo.toml   # 앱을 쓸 때 한 번 (Rust 1.88+)
SDLC_TODO_LANG=ko bash ~/sdlc-kit/todo/app/install-macos.sh            # macOS: ~/Applications에도 추가
node ~/sdlc-kit/todo/todo.mjs                     # 앱: 워크스페이스를 여는 트레이 배지 (앱을 빌드하지 않았으면 웹 링크가 있는 TUI)
node ~/sdlc-kit/todo/todo.mjs --ui tui,web        # tui, web, app 중 원하는 것
node ~/sdlc-kit/todo/todo.mjs web --open          # 웹 페이지만 열기 (기본 / 통합 워크스페이스, 기존 보드는 /legacy)
node ~/sdlc-kit/todo/todo.mjs add "Fix login ~/code/web https://acme.atlassian.net/browse/WEB-123" --by jira
node ~/sdlc-kit/todo/todo.mjs next                # 첫 Open 항목
node ~/sdlc-kit/todo/todo.mjs list --json --no-sync # sdlc.sh sync 없이 100ms 미만으로 빠르게 목록 조회
node ~/sdlc-kit/todo/todo.mjs take <id> --json    # 작업자가 맡은 항목 하나와 그 답
```

**v3.26.0** 기준 `/`는 **Quiet Monolith 통합 워크스페이스**로 **기본 영어**로 열리며, 설정에서 **English / 한국어**를 즉시 전환해 저장할 수 있습니다(라이트 · 옵시디언 · 사이버펑크 · 시스템 자동 테마, 4방향 메뉴 도킹, 상세 열기 방식 사이드바·팝업·독립 새 창, `workspace.json`(`0600`) 원자적 저장). 기존 보드는 `/legacy`에 그대로 남아 있습니다.

| 결정 | 할 일 (칸반 보드) | 조언자 (분할 브리핑 리더) |
| :---: | :---: | :---: |
| ![결정 화면](docs/assets/workspace-decisions-ko.webp) | ![할 일 칸반 보드](docs/assets/workspace-kanban-ko.webp) | ![조언자 분할 브리핑 리더](docs/assets/workspace-advisors-ko.webp) |

| 프로젝트 위키 (ICM) | FullQA (4단계 자동 QA) | 자동화 (24시간 타임라인) |
| :---: | :---: | :---: |
| ![프로젝트 위키 화면](docs/assets/workspace-wiki-ko.webp) | ![FullQA 대시보드](docs/assets/workspace-fullqa-ko.webp) | ![자동화 24시간 타임라인](docs/assets/workspace-automation-ko.webp) |

- **결정**: 승인·선택·환경 조치·프로토타입 게이트·막힘 항목을 맨 먼저 모읍니다. 상단 **5단계 진행 표시**(`의도 · 계획 · 구현 · 검증 · 전달`), 복잡한 자동화 로그를 개발자 상세로 감춘 행동 우선 환경 조치 카드, 접힌 영역 밖으로 **항상 표시되는 판정 에이전트 "사람 확인이 필요한 이유"**, 클릭해 확대하는 **AS-IS/TO-BE 증빙 스크린샷 라이트박스**, AI 권장안, 문서 줄별 의견(Plannotator), 클릭 가능한 티켓 팝업 링크(`KEY ↗`), 읽기 전용 AI 질문 스트리밍, **터미널 열기**·**명령 복사** 버튼(`X` 단축키)을 한 화면에서 처리합니다.
- **할 일**: 기본 **상태별 우선순위 정렬 칸반 보드**(원클릭 **단계별** 및 **목록** 전환 지원)로 열립니다. 지금 실행 중인 에이전트(`todo-working.json`)는 초록 강조 카드와 경과 시간 배지로 상단에 고정되며, **설정 → 병렬 에이전트**에서 실시간 호스트 CPU·메모리 권장값을 보며 동시 작업 상한(`1–8` 레인)을 바로 조정할 수 있습니다.
- **조언자 · `#목표` 단계 추적**: **먼저 살피는 조언자 분할 브리핑 리더**(`todo/advisor-brief.mjs`)로 열리며, `.sdlc/memory`·열린 티켓·활성 저장소·요약된 공장 지표를 바탕으로 정기 읽기 전용 점검(`평일`·`4시간마다`·`아침`·`수동`)을 돌립니다. 근거 코드·메모리 카드와 함께 우선순위별 제안을 보여 주고 버튼 한 번으로 **할 일에 추가**합니다(**Node + Rust `/api/advisor-briefs` 동등 지원**). 직접 묻는 `#라운드테이블`·1:1 CLI 대화(`/api/advisor-chat`)와 `#목표`(`todo/autopilot.mjs tick --simulate`)도 바로 열 수 있습니다.
- **프로토타입**에서는 구현을 요청하기 전에 조작할 수 있는 HTML 초안으로 변경 사항을 확인합니다. [프로토타입 검토 방법](#구현-전에-프로토타입-검토하기)
- **프로젝트 위키 (`위키`)**: `.sdlc/memory/`(검증된 외부 심볼릭 링크 `.sdlc` 저장소 포함)를 다루는 ICM(해석 가능한 컨텍스트 기억) 리더·편집기·지속 업데이트 데스크입니다(**Node + Rust `/api/wiki` 동등 지원**). L0/L1/L2/L3 서가 탐색, 항상 읽는 `## Core` 핵심 규칙 핀보드, 컨텍스트 예산 게이지, 순수 SVG 지식 연결 지도, 워크 테스트·린트 점수, 백링크, 낙관적 SHA 마크다운 편집기, 스트리밍 **위키 업데이트**·**위키에 묻기**를 제공합니다.
- **FullQA (`FullQA`)**: 독립 `fullqa` CLI와 연동되는 범용 4단계 자동 QA 대시보드입니다(`todo/fullqa-bridge.mjs`, **Node + Rust `/api/fullqa` 동등 지원**). 무료 1·2단계(서버·화면 생존 확인, 핵심 기능·로그인 점검)와 구독 OAuth 3·4단계(최근 수정 AI 점검, 매일 아침 순찰 기본 `08:00`·시각/주기 커스텀)를 분리합니다. 최우선 오류 경고 배너, 그룹별 정상 여부 매트릭스, 5회 추세 도트, 최근 실행 인라인 아코디언, 어떤 웹 앱에서도 쓸 수 있는 **직접 재현하기** 카드, CSP 안전 `blob:` 스크린샷·DOM 확대 모달(이미지 복사 포함), 1클릭 **AI로 유효성 확인**, 오탐을 **정상으로 전환**(되돌리기 가능), 단일 항목 재점검, 일괄 확인/전환, 1클릭 무시 규칙, 결정 탭 승격을 지원합니다.
- **자동화 · 공장 · 스킬**: 선택형 Python 3.11+ `factory/` 서브시스템([`factory/README.md`](factory/README.md)), **오늘의 24시간 실행 타임라인**(`00:00–24:00` · 현재 시각 기준선), 쉬운 이름의 예약 실행 상태 보드와 실시간 **6개 기준 일일 품질 기준선 툴팁**, 실행 기록 서랍, **판정 에이전트** 투명성·정책/확신도 튜닝, **자가 탐지**, 피드 최신성 표시, 로컬 구독 한도, Hermes 프로필 감지, 조언자별 공통/역할 스킬 토글을 제공합니다.

### 구현 전에 프로토타입 검토하기

**프로토타입** 화면은 요청을 **AS-IS**와 **TO-BE**를 오가며 조작할 수 있는 HTML 초안으로 만듭니다. 직접 써 보고 검토 완료를 누른 뒤 구현을 요청하면, 작업은 프로젝트의 승인 절차를 그대로 따릅니다. [단계별 안내](docs/workspace.ko.md#구현-전에-프로토타입-검토하기)

| AS-IS · 변경 전 | TO-BE · 변경 후 |
| :---: | :---: |
| ![미납 필터를 추가하기 전 월별 청구서 화면](docs/assets/workspace-prototype-before-ko.webp) | ![미납 항목을 골라 볼 수 있는 월별 청구서 화면](docs/assets/workspace-prototype-after-ko.webp) |

### 기존 보드

기존 보드는 `/legacy`에 그대로 있습니다. 단축키, 피드 형식, 브리프와 한 번에 고르는 답, 에이전트 깨우기, 다른 컴퓨터, 직접 실행하는 명령, 데스크톱 앱, 보안 모델은 [워크스페이스 안내](docs/workspace.ko.md)에 있습니다.

## v0.x에서 올리기

v2는 새 계약입니다. 기록은 있던 자리에 그대로 남습니다.

- v0에서 시작한 기능은 `sdlc.sh status`에 `legacy`로 보입니다. 옛 kit
  (`git -C ~/sdlc-kit checkout v0.27.0`)로 마치거나
  `sdlc.sh close <slug> dropped "<이유>"`로 닫으세요.
- `lazymode`는 계속 읽힙니다. 0–1 → `human_gates: intent plan`, 2–3 → `intent`,
  4 → 없음. 직접 정하려면 `human_gates:`를 쓰세요. `intent`, `plan`이 아닌
  값은 둘 다로 처리합니다.
- v0처럼 `.sdlc/memory/`가 기본 memory 폴더입니다. 예전 `knowledge:` 줄도 폴더를
  지정하고, 지정한 폴더가 아닌 기본 폴더가 있으면 `sdlc.sh`가 알립니다.
- `init.sh` → `sdlc.sh init`, `gates/status.sh --json`과 `tools/auto.sh next` →
  `sdlc.sh status --json`과 `sdlc.sh next`(종료 코드 동일). spec.md, summary.md,
  delivery.md, qa-guide.md, map.md, harvest, 검증 영수증, handoff, tripwire,
  refcheck, QA 모드 전환은 없어졌고, 그 역할은 PLAN.md, evidence.md,
  `sdlc.sh close`, config의 `qa:`가 맡습니다.

바꾼 이유: [v2.0.0 changelog](log/changelog-v2.0.0.md).

## kit 검증

```bash
bash tests/selftest.sh
```

모든 프롬프트의 단어 예산, 게이트·라우팅 규칙, 작은 CLI fixture에서 실제 기능
하나를 4단계 끝까지 돌리는 검사가 들어 있습니다. CI는 Linux, macOS, Windows에서
돌립니다.

최근 확인 (2026-12-09, v3.24.14 CI · [PR #149](https://github.com/cskwork/sdlc-kit/pull/149) — Linux·macOS·Windows 5개 검사 전부 통과: `selftest` + `app` 빌드 및 Rust/Node 동등성 스위트, [run 48243766272](https://github.com/cskwork/sdlc-kit/actions/runs/48243766272)).

## 라이선스

MIT
