// The workspace screens on the front page: tabs, the caption of each screen, and a full-size view.
const SCREENS = {
  decisions: {
    en: ['Decisions screen: five waiting items on the left; on the right the selected one with its progress, the action needed, why a person is needed and answer buttons.',
      'Approvals and choices that wait for you, with the reason you are needed and a button for each answer. The technical log stays folded until you ask for it.'],
    ko: ['결정 화면. 왼쪽에 기다리는 항목이, 오른쪽에 고른 항목의 진행 단계와 해야 할 일, 사람이 필요한 이유, 답 버튼이 보입니다.',
      '사람을 기다리는 승인과 선택을 이유와 함께 보여 주고, 답마다 버튼을 둡니다. 기술 기록은 필요할 때만 펼쳐 봅니다.']
  },
  kanban: {
    en: ['Task board with four columns. Each card shows its priority and a five-step progress bar.',
      'Every task by status, with the most urgent at the top. The bar on each card shows which phase it has reached, and one click switches to a view by phase or a list.'],
    ko: ['네 열로 된 할 일 보드. 카드마다 우선순위와 다섯 칸짜리 진행 막대가 있습니다.',
      '모든 할 일을 상태별로 보여 주고 급한 것을 맨 위에 둡니다. 카드의 막대는 어느 단계까지 왔는지 나타내며, 단계별 보기와 목록으로 바로 바꿀 수 있습니다.']
  },
  advisors: {
    en: ['Advisors screen: suggestions grouped by priority on the left, the selected one with its evidence and an Add to to-do button on the right.',
      'Advisors read your notes, tasks and code on a schedule and suggest what to do next. They cannot change anything. Each suggestion shows its evidence, and one click adds it to your tasks.'],
    ko: ['조언자 화면. 왼쪽에 우선순위별 제안이, 오른쪽에 고른 제안의 근거와 할 일에 추가 버튼이 있습니다.',
      '조언자가 정해진 시각에 기록과 할 일, 코드를 읽고 다음에 할 일을 제안합니다. 무엇도 바꾸지는 못합니다. 제안마다 근거가 있고, 버튼 하나로 할 일에 추가합니다.']
  },
  'prototype-before': {
    en: ['Prototype, current version: consultation notes with two entries and no star buttons.',
      'A prototype starts with the screen as it is today. This example shows two consultation notes. Prototype after shows the proposed favourites.'],
    ko: ['프로토타입의 변경 전 화면. 월별 청구서에 납부 완료와 미납 항목 두 건이 함께 보입니다.',
      '프로토타입은 지금 화면에서 시작합니다. 이 예시는 납부 완료와 미납 항목이 섞인 월별 청구서입니다. 프로토타입 후에서 미납만 고르는 기능을 볼 수 있습니다.']
  },
  'prototype-after': {
    en: ['Prototype, proposed version: both notes are still visible, one is starred, and a message confirms it.',
      'The proposed screen can be clicked. Here one note has been starred. When you mark the prototype as reviewed, you can ask for the real change.'],
    ko: ['프로토타입의 변경 후 화면. 미납만 보기를 골라 11월 미납 항목 한 건만 보입니다.',
      '제안된 화면은 직접 눌러 볼 수 있습니다. 여기서는 미납만 보기를 골랐습니다. 검토 완료를 누르면 실제 변경을 요청할 수 있습니다.']
  },
  wiki: {
    en: ['Wiki screen: shelves of pages on the left; core rules, size meters and a map of linked pages on the right.',
      'What earlier work learned about a project, in short linked pages. People and AIs start from the same facts. Meters warn when there is too much for an AI to read.'],
    ko: ['위키 화면. 왼쪽에 문서 서가가, 오른쪽에 핵심 규칙과 크기 표시, 연결된 문서 지도가 있습니다.',
      '앞선 작업에서 알게 된 내용을 서로 연결된 짧은 문서로 모읍니다. 사람과 AI가 같은 사실에서 출발합니다. AI가 읽기에 양이 너무 많아지면 알려 줍니다.']
  },
  fullqa: {
    en: ['FullQA screen: an error alert at the top, a table of checked areas, sign-in accounts and four levels of checks.',
      'Automatic checks in four levels, from "does the site open" to an AI walking through it every morning. A failure moves to the top with steps to reproduce it.'],
    ko: ['FullQA 화면. 맨 위에 오류 알림이 있고, 점검 영역 표와 로그인 계정, 네 단계의 점검이 보입니다.',
      '사이트가 열리는지부터 AI가 매일 아침 직접 둘러보는 것까지 네 단계로 자동 점검합니다. 실패하면 재현 방법과 함께 맨 위로 올라옵니다.']
  },
  automation: {
    en: ['Automation screen: a 24-hour timeline with a line at the current time, worker lanes and a list of scheduled jobs.',
      'Which scheduled jobs ran today, which are running now, and what they found. The line marks the current time.'],
    ko: ['자동화 화면. 현재 시각 선이 있는 24시간 시간표와 작업 줄, 예약 작업 목록이 보입니다.',
      '오늘 어떤 예약 작업이 실행되었고, 지금 무엇이 돌고 있으며, 무엇을 찾았는지 봅니다. 세로선이 현재 시각입니다.']
  }
};
const KEYS = { ArrowRight: 1, ArrowLeft: -1 };

// Returns a function that redraws the screen and its words in the given language.
export function mountShowcase(language) {
  const tabs = [...document.querySelectorAll('[data-ws-tab]')];
  const [panel, shot, caption, zoom, dialog, title] = ['ws-panel', 'ws-shot', 'ws-caption', 'ws-zoom', 'ws-dialog', 'ws-dialog-title'].map(id => document.getElementById(id));
  const large = dialog.querySelector('img'), stage = shot.parentElement;
  let active = 'decisions';

  const draw = () => {
    const [alt, text] = SCREENS[active][language], src = `./assets/workspace-${active}-${language}.webp`;
    for (const tab of tabs) {
      const selected = tab.dataset.wsTab === active;
      tab.setAttribute('aria-selected', selected);
      tab.tabIndex = selected ? 0 : -1;
      if (selected) { panel.setAttribute('aria-labelledby', tab.id); title.textContent = tab.textContent; }
    }
    if (shot.getAttribute('src') !== src) shot.src = src;
    shot.alt = alt;
    caption.textContent = text;
  };
  const open = tab => {
    active = tab.dataset.wsTab;
    stage.scrollLeft = 0;
    draw();
    // Scrolls only the row of tabs, never the page.
    const row = tab.parentElement;
    row.scrollLeft = tab.offsetLeft - row.offsetLeft - (row.clientWidth - tab.offsetWidth) / 2;
  };
  tabs.forEach((tab, i) => {
    tab.addEventListener('click', () => open(tab));
    tab.addEventListener('keydown', event => {
      const next = event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1
        : KEYS[event.key] ? (i + KEYS[event.key] + tabs.length) % tabs.length : -1;
      if (next < 0) return;
      event.preventDefault();
      open(tabs[next]);
      tabs[next].focus({ preventScroll: true });
    });
  });
  zoom.addEventListener('click', () => { large.src = shot.src; large.alt = shot.alt; dialog.showModal(); });
  dialog.querySelector('[data-close]').addEventListener('click', () => dialog.close());
  dialog.addEventListener('click', event => { if (event.target === dialog) dialog.close(); });

  draw();
  return next => { language = next; draw(); };
}
