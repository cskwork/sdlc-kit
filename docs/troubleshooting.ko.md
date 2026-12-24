# 문제 해결

먼저 `sdlc.sh next <slug>`를 실행하세요. 빠진 것 중 첫 번째를 알려 주므로 대부분은 여기서 해결됩니다. 아래의 영어 제목은 대부분 스크립트가 출력하는 메시지입니다.

## 설치

### no .sdlc/config.md found

키트를 쓰는 프로젝트 밖에 있거나, 아직 설정하지 않은 프로젝트입니다. 프로젝트 폴더로 가서 `~/sdlc-kit/sdlc.sh init`을 실행하세요. 그 아래의 어느 폴더에서든 명령을 쓸 수 있습니다.

### 에이전트가 곧바로 코드를 쓰기 시작할 때

에이전트가 키트를 읽지 않은 상태입니다. 다음을 차례로 확인하세요.

1. 링크가 있는지 확인합니다. Claude Code는 `ls ~/.claude/skills/sdlc-kit/SKILL.md`, Codex와 Gemini CLI는 `~/.agents/skills/sdlc-kit/SKILL.md`입니다.
2. 프로젝트에 `.sdlc/` 폴더가 있는지 확인합니다. 에이전트는 이 폴더를 보고 키트로 처리할 요청인지 판단합니다.
3. 설치한 뒤 새 세션을 시작했는지 확인합니다. 이미 열려 있던 세션은 새 스킬을 찾지 못할 수 있습니다.

그래도 시작하지 않으면 요청에 "start SDLC"를 함께 적으세요.

### bad interpreter: /usr/bin/env bash^M

파일이 Windows 줄바꿈으로 저장되었습니다. 새로 내려받으면 키트의 `.gitattributes`가 이 문제를 막습니다. 파일을 복사하지 말고 다시 clone 하세요.

## 의도와 계획

### clarity 75% < 90%

`intent.md`의 *How sure we are* 표에 정해지지 않은 영역이 있습니다. 추정(`assumed`)은 한 영역까지 허용됩니다. 추정이 두 곳이거나 `open`이 한 곳이라도 있으면 넘어갈 수 없습니다. 어느 영역인지는 메시지에 나옵니다. 에이전트가 코드를 살피거나, 문제를 재현하거나, 사람에게 물어야 합니다.

### that note answers a blocking question

에이전트가 질문에 대한 답을 승인으로 기록하려 했습니다. *At a glance*와 *Risks*를 읽고, 원하던 내용이 맞다고 분명히 말해 주세요.

### intent.md changed after approval

승인한 뒤 누군가 파일을 고쳐서 승인이 효력을 잃었습니다. 다시 읽고 승인하거나 이전 내용으로 되돌리세요. `PLAN.md changed after approval`도 같은 뜻입니다.

### risk flags need --human approval

계획이 데이터, 공개 API, 보안, 인프라 중 하나를 건드립니다. 설정과 관계없이 사람만 승인할 수 있습니다. 변경을 되돌리는 방법을 적은 `Undo:` 줄도 계획에 필요합니다.

### O2 has no must scenario

의도에서 약속한 결과(`O1`, `O2` 등)마다 계획에 필수 시나리오가 하나 이상 있어야 합니다. 그 결과를 보여 주는 시나리오를 추가하세요.

## 검토와 점수

### review PASS required for current build entry

마지막 검토 뒤에 코드가 바뀌었거나, 작업이 만들기 단계로 돌아왔습니다. 별도의 검토자에게 다시 검토를 맡기세요.

### review.md has no new round

판정 하나는 한 번만 기록할 수 있습니다. 검토자가 `review.md`에 새 회차를 덧붙인 뒤에 기록하세요.

### HEAD differs from Commit

시험한 커밋과 지금 체크아웃된 커밋이 다릅니다. `evidence.md`에 적힌 커밋을 체크아웃하거나 새 커밋을 시험하세요.

### dirty tree in

커밋하지 않은 변경이 있어 시험 결과가 커밋과 다를 수 있습니다. 커밋하거나 지우세요. 메시지에 빌드 결과물만 나온다면 `config.md`의 `artifacts:`에 정확한 폴더 이름을 적으세요.

### missing or empty log

통과와 실패에는 모두 원본 출력이 필요하며, 기능 폴더의 `logs/`에 둡니다. 시나리오를 다시 실행하고 출력을 저장하세요.

### evidence.md is missing S3

계획에 있는 시나리오의 결과가 없습니다. 시나리오를 말없이 뺄 수는 없습니다. 실행하거나, 빠진 것을 적어 `BLOCKED`로 표시하거나, 사람이 계획에서 빼기로 결정해야 합니다.

## 작업이 멈췄을 때

### stopped for the human

검토에서 세 번 떨어졌거나, 세 번 되돌아왔거나, 사람이 마련해야 할 환경이 필요합니다. 이유는 메시지에 나옵니다.

1. `.sdlc/work/<slug>/`의 `review.md`와 `evidence.md`를 읽습니다.
2. 계획을 바꿀지, 빠진 것을 마련할지, 그만둘지 정합니다.
3. 계속하려면 `sdlc.sh approve plan <slug> --human "<결정한 내용>"`을, 그만두려면 `sdlc.sh close <slug> dropped "<이유>"`를 실행합니다.

### is locked by another sdlc.sh run

다른 명령이 같은 기능을 바꾸고 있습니다. 끝날 때까지 기다리세요. 실행 중인 `sdlc.sh`가 없다면 메시지에 나온 잠금 파일을 지우세요.

### legacy v0 feature

키트 0 버전에서 시작한 기능입니다. 그 버전으로 끝내거나(`git -C ~/sdlc-kit checkout v0.27.0`) dropped로 닫으세요.

## 자주 묻는 질문

### 내 코드를 어디론가 보내나요?

핵심 스크립트는 네트워크를 쓰지 않으며, 작업하는 컴퓨터의 파일만 읽고 씁니다. AI 도구는 키트가 없을 때와 마찬가지로 자신이 읽은 내용을 그 제공사에 보냅니다. 선택 기능인 워크스페이스는 `127.0.0.1`에서만 열리고, 이미 로그인한 AI 도구를 사용합니다.

### 키트는 어떻게 업데이트하나요?

`git -C ~/sdlc-kit pull`을 실행하세요. 진행 중인 기능의 파일은 그대로 유지됩니다. [변경 내용은 GitHub에서 볼 수 있습니다](https://github.com/cskwork/sdlc-kit/releases).

### 어떻게 지우나요?

스킬 폴더의 링크와 `~/sdlc-kit`, 프로젝트마다 있는 `.sdlc/` 폴더를 지우세요. 워크스페이스를 썼다면 할 일 파일과 설정이 `~/.sdlc/`에 있습니다. 키트는 git이 추적하는 프로젝트 파일을 바꾸지 않습니다.

### 누가 승인했는지 증명할 수 있나요?

증명할 수 없습니다. 승인한 말을 기록하지만, 같은 계정으로 실행되는 프로그램이라면 누구든 승인을 기록할 수 있습니다. 검토도 마찬가지입니다. 스크립트는 판정을 저장할 뿐 누가 썼는지는 알 수 없습니다.

### 다른 문제가 있을 때

`sdlc.sh --version`의 출력, 실행한 명령, 전체 메시지를 적어 [GitHub에 이슈를 남겨 주세요](https://github.com/cskwork/sdlc-kit/issues). 공개하면 안 되는 내용은 먼저 지우세요.
