# 첫 기능 만들기

키트를 설치하고, 작은 기능 하나가 요청에서 납품까지 가는 과정을 따라갑니다. 아래의 명령과 출력은 모두 직접 실행해 볼 수 있는 스크립트에서 나온 것입니다.

## 준비물

- Bash와 git. Windows에서는 Git Bash나 WSL을 사용합니다.
- 파일을 읽고 명령을 실행하는 AI 코딩 도구. Claude Code, Codex, Gemini CLI, pi 등이 있습니다.
- Node 18 이상. 선택 기능인 [워크스페이스](workspace.ko.md)를 쓸 때만 필요합니다.

## 설치하기

컴퓨터마다 한 번 키트를 내려받고, 사용하는 도구가 스킬을 찾는 폴더에 연결합니다.

```bash
git clone https://github.com/cskwork/sdlc-kit ~/sdlc-kit
```

Claude Code를 쓴다면 다음 명령을 실행합니다.

```bash
mkdir -p ~/.claude/skills && ln -s ~/sdlc-kit ~/.claude/skills/sdlc-kit
```

Codex와 Gemini CLI는 둘 다 `~/.agents/skills`를 읽습니다.

```bash
mkdir -p ~/.agents/skills && ln -s ~/sdlc-kit ~/.agents/skills/sdlc-kit
```

스킬 폴더가 없는 도구라면 그 도구가 읽는 지침 파일(`AGENTS.md`, `CLAUDE.md`, `GEMINI.md`)에 다음 한 줄을 넣습니다.

```text
For SDLC work, read ~/sdlc-kit/SKILL.md and follow it.
```

## AI 없이 먼저 실행해 보기

다음 명령은 임시 폴더에서 기능 하나를 네 단계 끝까지 진행합니다. 스크립트는 실제로 쓰는 것과 같습니다. 에이전트와 검토자, 시험 담당이 쓸 파일은 미리 준비되어 있으므로 계정이 필요하지 않습니다. `--ko`를 붙이면 설명과 문서 내용이 한국어로 나옵니다. `sdlc.sh`가 출력하는 메시지와 문서의 제목은 영어이며, 뜻은 아래에서 설명합니다.

```bash
bash ~/sdlc-kit/examples/first-feature.sh --ko
```

예제 프로젝트에는 매출 보고서를 글자로 출력하는 `report.sh`가 있습니다. 영업팀은 이 보고서를 CSV로 받고 싶어 합니다. 화면에 나오는 내용을 단계별로 설명하면 다음과 같습니다.

### 1. 의도: 요청을 맞춥니다

에이전트가 `intent.md`에 요청받은 내용, 이해한 내용, 이번에 하지 않을 일, 위험을 적습니다. 그다음 스크립트에 다음 단계를 묻습니다.

```console
$ sdlc.sh next sales-csv
NEEDS-HUMAN intent: intent not approved; approve intent --human
(exit 10)
```

에이전트는 여기서 멈춥니다. 사람이 문서를 읽고 평소 말로 답하면, 에이전트가 그 말을 그대로 기록합니다.

```console
$ sdlc.sh approve intent sales-csv --human "네, 원하던 내용이 맞습니다"
intent approved. Run sdlc.sh next sales-csv.
```

### 2. 계획: 부작용부터 찾습니다

별도의 보조 AI가 같은 데이터를 읽거나 쓰는 곳을 모두 살핍니다. 계획은 한 장이며, 지금의 동작과 바뀔 동작, 그것을 증명할 시나리오를 담습니다. 이 계획에는 위험 표시가 없으므로 에이전트가 승인할 수 있습니다.

승인은 사람이 읽은 그 글에만 유효합니다. 예제에서는 누군가 승인된 요청에 한 줄을 덧붙이고, 그러자 다음 확인 지점이 닫힙니다.

```console
$ sdlc.sh check plan sales-csv
GATE CLOSED: intent gate closed: intent.md changed after approval
(exit 1)
```

### 3. 만들기: 다른 눈으로 검토합니다

에이전트가 요청을 빠짐없이 해내는 가장 작은 변경을 만들어 커밋합니다. 코드를 쓰지 않은 별도의 검토자가 틀렸다고 가정하고 살핍니다. 예제에서는 검토자가 실제 실수를 찾아내고, 고친 뒤 두 번째 검토를 통과합니다.

```console
$ sdlc.sh review sales-csv fail "모든 줄에 상품 이름이 빠졌음"
review FAIL 1/3
$ sdlc.sh review sales-csv pass "이름이 들어갔고 글자 보고서는 그대로임"
review PASS. Phase 4: run QA, fill evidence.md, score.
```

### 4. 검증: 스크립트가 판정합니다

시험 담당이 모든 시나리오를 실행하고 출력을 저장합니다. 상품 이름 `Tea, green`에 쉼표가 있어 두 칸으로 갈라지므로 시나리오 S2가 실패합니다. 스크립트가 결과를 세어 작업을 돌려보냅니다.

```console
$ sdlc.sh score sales-csv
SCORE 2/4 (50.0%) · must 2/3
FAIL S2(code)
BLOCKED S4
ROUTE build — return 1/3: S2
```

코드를 고치고 검토와 시험을 다시 거친 결과입니다.

```console
$ sdlc.sh score sales-csv
SCORE 3/4 (75.0%) · must 3/3
FAIL none
BLOCKED S4
ROUTE deliver — every must PASS; not verified: S4
```

S4에는 이 컴퓨터에 없는 스프레드시트 앱이 필요합니다. 계획에서 선택 시나리오로 정했기 때문에 작업은 납품되고, S4는 확인하지 못한 항목으로 남습니다. 필수 시나리오였다면 스크립트가 사람을 기다립니다. [첫 화면에서 다른 결과도 넣어 볼 수 있습니다](https://cskwork.github.io/sdlc-kit/?lang=ko#lab).

## 내 프로젝트에 적용하기

먼저 터미널에서 내 프로젝트 폴더로 이동하세요. `init`은 지금 있는 폴더를 준비합니다.

```bash
~/sdlc-kit/sdlc.sh init
```

이 명령은 `.sdlc/` 폴더를 만들고 전체 경로를 알려 줍니다. git이 추적하는 파일은 바꾸지 않으면서 이 폴더를 git에서 제외합니다. 알려 준 경로가 내 프로젝트가 아니라면, 방금 생긴 `.sdlc` 폴더를 지우고 맞는 폴더에서 다시 실행하세요. 그다음 설정 파일을 엽니다.

```bash
${EDITOR:-nano} .sdlc/config.md
```

`config.md`에는 프로젝트에 이미 있는 명령을 적습니다. 작은 웹 프로젝트라면 다음과 같습니다.

```text
build: npm run build
test: npm test
lint: npm run lint
run: npm run dev
e2e: npx playwright test
human_gates: intent
```

없는 명령은 비워 둡니다. 에이전트에게 저장소를 보고 채워 달라고 해도 됩니다. [모든 설정은 명령과 설정 문서에 있습니다](reference.ko.md#configmd-설정).

## 변경 요청하기

동료에게 말하듯 평소 말로 요청합니다.

```text
월간 매출 보고서에 CSV 다운로드를 추가해 줘.
```

에이전트가 네 단계를 스스로 시작합니다. 첫 답에는 무엇이 바뀌고 어떤 위험이 있는지가 나오고, 원하던 내용이 맞는지 묻습니다. 그 전에 질문을 먼저 할 수도 있습니다. 묻지 않고 바로 코드를 고치기 시작하면 이렇게 보내세요.

```text
멈추고 sdlc-kit으로 진행해 줘. ~/sdlc-kit/SKILL.md를 먼저 읽고, 코드를 고치기 전에 의도부터 나에게 확인받아 줘.
```

사람에게 묻는 때는 다음과 같습니다.

| 때 | 할 일 | 보통 답하는 사람 |
|---|---|---|
| 의도 문서가 준비되었을 때 | *At a glance*(한눈에 보기)와 *Risks*(위험)를 읽고 맞다고 답하거나 고칠 점을 말합니다. | 요청한 사람 |
| 계획에 위험 표시가 있을 때 | 데이터 이전이나 삭제, 공개 API 변경, 보안, 인프라에 대해 결정합니다. | 개발자 |
| 필수 시나리오를 실행하지 못했을 때 | 환경을 마련하거나, 시나리오를 빼거나, 작업을 멈춥니다. | 개발자. 시나리오를 뺄 때는 요청한 사람도 |
| 같은 종류의 실패가 세 번 났을 때 | 기록을 읽고 어떻게 이어 갈지 정합니다. | 개발자. 요청이 바뀌면 요청한 사람도 |
| 결과를 컴퓨터 밖으로 내보낼 때 | push, 머지, 배포를 허락합니다. | 배포 담당자 |

마지막 칸은 흔한 예입니다. 팀에서 누가 답할지는 키트가 정하지 않습니다. 위험 표시가 없는 계획은 에이전트가 승인하며, `human_gates`에 `plan`을 더하면 모든 계획을 사람이 승인합니다.

"네, 원하던 내용이 맞습니다"처럼 분명한 대답만 승인으로 기록합니다. 대답이 없거나, "계속해"라고만 했거나, 다른 질문에 답한 것은 승인이 아닙니다.

## 이어서 작업하기

```bash
~/sdlc-kit/sdlc.sh status            # 열린 기능과 각각의 단계
~/sdlc-kit/sdlc.sh next sales-csv    # 기능 하나의 다음 할 일과 그 이유
```

에이전트에게 "sales-csv 이어서 해 줘"라고 말해도 됩니다. 필요한 내용이 모두 `.sdlc/work/sales-csv/`에 있어 새 세션에서도 이어받을 수 있습니다.

## 다음에 볼 문서

- [명령과 설정](reference.ko.md): 모든 명령, 종료 코드, 설정, 파일을 정리했습니다.
- [문제 해결](troubleshooting.ko.md): 자주 만나는 메시지와 해결 방법을 설명합니다.
- [워크스페이스](workspace.ko.md): 여러 프로젝트의 결정을 한 창에 모읍니다.
