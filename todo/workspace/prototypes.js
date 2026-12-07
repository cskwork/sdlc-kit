const copy = {
  en: {
    title: 'Prototypes',
    sub: 'Try the current and proposed versions of a feature before requesting implementation.',
    source: 'Request source', sourceHelp: 'Choose the part to include in the draft.',
    text: 'Direct input', jira: 'Jira excerpt', advisor: 'Advisor record',
    request: 'Change request', requestHint: 'Describe the current feature and the change you want to try.',
    boardJira: 'Jira-linked task', jiraPasteOption: 'Paste an excerpt',
    jiraBoardHelp: 'Choose a Jira-linked task on this board or paste a passage from Jira.',
    jiraPart: 'Part of the task', taskTitle: 'Task title', taskBrief: 'Task brief', taskNote: 'Task note',
    loadingBrief: 'Loading the attached document…', briefError: 'Couldn’t load the attached document. You can retry or select a task note.',
    jiraRef: 'Jira URL or key (optional)', paste: 'Excerpt to include', jiraHint: 'Paste the requirements or acceptance criteria to put in the draft.',
    advisorRecord: 'Advisor record', pickRecord: 'Choose a conversation or file',
    importRecord: 'Import a local record', savedRecord: 'Saved excerpt',
    file: 'Record file', fileHelp: 'UTF-8 text, Markdown or JSON, up to 256 KB.',
    part: 'Excerpt to include', pickPart: 'Choose a section', summary: 'Summary', message: 'Message', user: 'You', section: 'Section',
    loadingRecord: 'Loading the conversation…', recordEmpty: 'This record has no excerpts. Choose another record or import a file.',
    loadingFile: 'Reading the file…',
    recordError: 'Couldn’t load the conversation. Try again or choose another record.',
    fileError: 'Couldn’t read this record. Choose a valid UTF-8 text, Markdown or JSON file up to 256 KB.',
    tooLong: 'This excerpt exceeds 32 KB. Choose a shorter part or paste an excerpt.',
    project: 'Project folder (optional)', projectPath: 'Project folder path',
    projectHint: 'Enter an absolute path on this computer or a path starting with ~/. If left empty, the board will ask for the project.',
    projectError: 'Enter an absolute folder path or a path starting with ~/.',
    linkedProject: 'Use linked project folder',
    generate: 'Generate HTML draft', generating: 'Generating HTML draft…',
    generateError: 'Draft generation failed. Your source is still here. Generate again to retry.',
    standards: 'Prototype guidelines',
    standardsText: 'Use the AS-IS / TO-BE switch inside the preview to compare the same feature. The switch is also available in full screen and in the downloaded HTML.',
    preview: 'HTML preview', saved: 'Saved drafts', noDrafts: 'No saved drafts', loadingDrafts: 'Loading saved drafts…',
    loadError: 'Couldn’t load saved drafts. Refresh the list to retry.', draftError: 'Couldn’t open the draft. Try opening it again.',
    refresh: 'Refresh drafts', retry: 'Retry', full: 'Full screen', exit: 'Exit full screen', download: 'Download HTML',
    empty: 'Choose a request source and generate an HTML draft to preview it here.',
    generatingPreview: 'The interactive preview will appear here.',
    review: 'Mark as reviewed', reviewed: 'Reviewed', pending: 'Awaiting review', reviewing: 'Saving review…',
    reviewHint: 'Try both versions, then mark the draft as reviewed to enable the implementation request.',
    reviewError: 'Couldn’t save the review. Mark the draft as reviewed again to retry.',
    stale: 'The selected source has changed. Generate a new draft to review and request implementation for it.',
    implement: 'Request implementation', implementing: 'Creating the task…', linked: 'Task created',
    implementHint: 'The request creates a task and follows the workspace’s project approval process.',
    implementError: 'Couldn’t complete the implementation request. Request implementation again to retry.',
    launchError: 'The task was created, but Sol could not start. Retry the handoff or open the task.',
    retryLaunch: 'Retry Sol handoff',
    resumeLaunch: 'Start or resume Sol',
    resumeHint: 'Continue the handoff for this saved task.',
    openTask: 'Open task', taskError: 'The draft is linked to a task, but it could not be opened. Try opening the task again.',
    savedSource: 'Source used in this draft',
    flow: 'Implementation request progress', flowSource: 'Choose source', flowReview: 'Review HTML', flowBoard: 'Send to board',
  },
  ko: {
    title: '프로토타입',
    sub: '구현을 요청하기 전에 같은 기능의 변경 전후 화면을 직접 조작해 보세요.',
    source: '요청 자료', sourceHelp: '초안에 반영할 부분을 고르세요.',
    text: '직접 입력', jira: 'Jira 발췌', advisor: '조언자 기록',
    request: '변경 요청', requestHint: '현재 기능과 적용해 볼 변경 사항을 설명해 주세요.',
    boardJira: 'Jira가 연결된 할 일', jiraPasteOption: '발췌문 붙여넣기',
    jiraBoardHelp: '보드에서 Jira가 연결된 할 일을 고르거나 Jira 티켓의 내용을 붙여넣으세요.',
    jiraPart: '반영할 부분', taskTitle: '할 일 제목', taskBrief: '할 일 개요', taskNote: '할 일 메모',
    loadingBrief: '첨부 문서를 불러오는 중입니다.', briefError: '첨부 문서를 불러오지 못했습니다. 다시 시도하거나 할 일 메모를 고르세요.',
    jiraRef: 'Jira 주소 또는 키(선택)', paste: '붙여넣을 내용', jiraHint: '초안에 반영할 요구 사항이나 완료 기준을 붙여넣으세요.',
    advisorRecord: '조언자 기록', pickRecord: '대화 또는 파일을 고르세요',
    importRecord: '로컬 기록 가져오기', savedRecord: '저장된 발췌문',
    file: '기록 파일', fileHelp: '256KB 이하의 UTF-8 텍스트, 마크다운 또는 JSON 파일을 선택하세요.',
    part: '반영할 부분', pickPart: '반영할 부분을 고르세요', summary: '요약', message: '메시지', user: '나', section: '구간',
    loadingRecord: '대화를 불러오는 중입니다.',
    loadingFile: '파일을 읽는 중입니다.',
    recordEmpty: '반영할 내용이 없습니다. 다른 기록을 고르거나 파일을 가져오세요.',
    recordError: '대화를 불러오지 못했습니다. 다시 시도하거나 다른 기록을 고르세요.',
    fileError: '기록을 읽지 못했습니다. 256KB 이하의 올바른 UTF-8 텍스트, 마크다운 또는 JSON 파일을 선택하세요.',
    tooLong: '발췌문이 32KB를 넘습니다. 더 짧은 구간을 고르거나 필요한 부분만 붙여넣으세요.',
    project: '프로젝트 폴더(선택)', projectPath: '프로젝트 폴더 경로',
    projectHint: '절대 경로나 ~/로 시작하는 경로를 입력하세요. 비워 두면 보드에서 프로젝트를 확인합니다.',
    projectError: '절대 경로나 ~/로 시작하는 폴더 경로를 입력해 주세요.',
    linkedProject: '연결된 프로젝트 폴더 사용',
    generate: 'HTML 초안 만들기', generating: 'HTML 초안을 만드는 중입니다.',
    generateError: '초안을 만들지 못했습니다. 요청 자료를 그대로 두고 다시 시도할 수 있습니다.',
    standards: '프로토타입 제작 기준',
    standardsText: '미리보기 안의 AS-IS / TO-BE 스위치로 같은 기능의 변경 전후를 비교하세요. 전체 화면과 다운로드한 HTML에서도 같은 스위치를 사용할 수 있습니다.',
    preview: 'HTML 미리보기', saved: '저장된 초안', noDrafts: '저장된 초안이 없습니다', loadingDrafts: '저장된 초안을 불러오는 중입니다.',
    loadError: '저장한 초안을 불러오지 못했습니다. 목록을 새로고침해 주세요.', draftError: '초안을 열지 못했습니다. 다시 시도해 주세요.',
    refresh: '초안 목록 새로고침', retry: '다시 시도', full: '전체 화면', exit: '전체 화면 닫기', download: 'HTML 다운로드',
    empty: '요청 자료를 고른 뒤 HTML 초안을 만들면 여기에서 검토할 수 있습니다.',
    generatingPreview: '이곳에 직접 조작할 수 있는 미리보기가 표시됩니다.',
    review: '검토 완료', reviewed: '검토 완료', pending: '검토 대기', reviewing: '검토 상태를 저장하는 중입니다.',
    reviewHint: '변경 전후 화면을 조작해 본 뒤 검토를 완료하면 구현을 요청할 수 있습니다.',
    reviewError: '검토 상태를 저장하지 못했습니다. 검토 완료를 다시 눌러 주세요.',
    stale: '요청 자료가 바뀌었습니다. 변경을 반영하려면 HTML 초안을 다시 만들어 주세요.',
    implement: '구현 요청', implementing: '할 일을 만드는 중입니다.', linked: '할 일 생성 완료',
    implementHint: '구현을 요청하면 할 일이 생성되고 워크스페이스의 프로젝트 승인 절차가 이어집니다.',
    implementError: '구현 요청을 완료하지 못했습니다. 구현 요청을 다시 눌러 주세요.',
    launchError: '할 일을 만들었지만 Sol을 시작하지 못했습니다. 인계를 다시 시도하거나 할 일을 열어 주세요.',
    retryLaunch: 'Sol 인계 다시 시도',
    resumeLaunch: 'Sol 작업 시작·재개',
    resumeHint: '저장된 할 일의 인계를 계속할 수 있습니다.',
    openTask: '할 일 열기', taskError: '초안에 연결된 할 일을 열지 못했습니다. 할 일 열기를 다시 눌러 주세요.',
    savedSource: '이 초안에 반영한 자료',
    flow: '구현 요청 진행 상태', flowSource: '자료 선택', flowReview: 'HTML 검토', flowBoard: '보드 인계',
  },
};

const MAX_SOURCE_BYTES = 32 * 1024;
const MAX_FILE_BYTES = 256 * 1024;
const MAX_DOWNLOAD_BYTES = 512 * 1024;
const SAVED = 'saved-excerpt';
const IMPORTED = 'imported-file';
const LAST_DRAFT = 'sdlc-last-prototype';
const encoder = new TextEncoder();
const recordMetadata = new Set(['id', 'title', 'label', 'name', 'heading', 'role', 'author', 'from', 'at', 'isoAt', 'timestamp', 'createdAt', 'updatedAt', 'model', 'engine', 'url', 'kind', 'type', 'read', 'thread', 'advisorId', 'sessionId', 'version']);
const textOf = value => typeof value === 'string' ? value.trim() : '';
const short = (value, size = 100) => value.replace(/\s+/g, ' ').slice(0, size);
const sourceKey = source => source ? JSON.stringify([source.kind, source.text, source.reference || '', source.project || '']) : '';
export const isProjectPath = value => /^(?:\/|~\/|[a-z]:[\\/]|\\\\[^\\/]+[\\/][^\\/]+)/i.test(textOf(value)) &&
  !/[\u0000-\u001f\u007f\u0085\u2028\u2029]/.test(value);

function markdownSections(text) {
  const sections = [];
  let current = [];
  let fence = '';
  for (const line of text.split('\n')) {
    const marker = line.match(/^\s{0,3}(`{3,}|~{3,})(.*)$/);
    if (marker && (!fence || (marker[1][0] === fence[0] && marker[1].length >= fence.length && !marker[2].trim()))) {
      fence = fence ? '' : marker[1];
    } else if (!fence && /^\s{0,3}#{1,6}\s/.test(line) && current.length) {
      sections.push(current.join('\n'));
      current = [];
    }
    current.push(line);
  }
  sections.push(current.join('\n'));
  return sections;
}

function fileParts(text, name, labelMessage) {
  if (!/\.json$/i.test(name)) {
    const chunks = /\.m(?:d|arkdown)$/i.test(name) ? markdownSections(text) : text.split(/\n\s*\n/);
    return chunks.map(chunk => ({ label: short(chunk.trim().replace(/^#{1,6}\s*/, '')), text: chunk.trim() }))
      .filter(part => part.text).slice(0, 200);
  }
  const parts = [];
  const collect = (value, path = []) => {
    if (parts.length >= 200 || path.length > 8) return;
    if (typeof value === 'string') {
      if (value.trim()) parts.push({ label: short(path.at(-1) || value), text: value.trim() });
      return;
    }
    if (Array.isArray(value)) {
      value.forEach((entry, index) => collect(entry, [...path, `${path.at(-1) || ''} ${index + 1}`.trim()]));
      return;
    }
    if (!value || typeof value !== 'object') return;
    if (Array.isArray(value.messages)) {
      for (const message of value.messages) {
        const excerpt = textOf(message?.text);
        if (excerpt && parts.length < 200) parts.push({ label: labelMessage(message, excerpt), text: excerpt });
      }
      return;
    }
    if (textOf(value.text) && ['me', 'user', 'bot', 'assistant'].includes(value.from)) {
      const excerpt = textOf(value.text);
      parts.push({ label: labelMessage(value, excerpt), text: excerpt });
      return;
    }
    const body = [value.text, value.body, value.content, value.markdown].map(textOf).find(Boolean);
    const label = [value.title, value.label, value.name, value.heading, value.role, value.from].map(textOf).find(Boolean);
    if (body) parts.push({ label: short(label || path.at(-1) || body), text: body });
    for (const [key, entry] of Object.entries(value)) {
      if (recordMetadata.has(key)) continue;
      if (entry && typeof entry === 'object') collect(entry, [...path, key]);
      else if (textOf(entry) && textOf(entry) !== body) collect(entry, [...path, key]);
    }
  };
  collect(JSON.parse(text));
  return parts;
}

export function createPrototypeView(panel, { api, h, icon, viewHead, jiraSources, advisorSources, advisorName, revealItem }) {
  const state = {
    lang: '', kind: 'text', text: '', jiraId: '', jiraPart: '', jiraText: '', jiraRef: '', jiraBrief: null, project: '',
    advisorId: '', advisorPart: '', advisor: null, imported: null, savedAdvisor: null,
    drafts: [], listLoaded: false, listLoading: false, draft: null, draftInput: '', busy: '',
    sourceError: null, draftError: null, listError: null, failedDraft: '', expanded: false,
  };
  let dateFormat;
  let fallbackSiblings = [];
  const $ = name => panel.querySelector(`#proto-${name}`);
  const tr = name => copy[state.lang][name];
  const request = body => api('/api/prototypes', { method: 'POST', body });

  function mount() {
    // Keep the iframe and form in place across workspace updates and language changes.
    panel.innerHTML = `
      <div id="proto-heading"></div>
      <div class="proto-grid">
        <form class="proto-source" id="proto-form" aria-labelledby="proto-source-title">
          <h2 id="proto-source-title" data-copy="source"></h2>
          <p class="proto-meta" data-copy="sourceHelp"></p>
          <div class="seg proto-source-tabs" id="proto-tabs" role="group">
            ${['text', 'jira', 'advisor'].map(kind => `<button type="button" class="seg-btn" data-kind="${kind}" data-copy="${kind}"></button>`).join('')}
          </div>
          <div class="proto-fields" id="proto-text-fields">
            <div class="field">
              <label for="proto-text" data-copy="request"></label>
              <textarea id="proto-text" rows="7" maxlength="${MAX_SOURCE_BYTES}"></textarea>
            </div>
          </div>
          <div class="proto-fields" id="proto-jira-fields" hidden>
            <div class="field">
              <label for="proto-jira" data-copy="boardJira"></label>
              <select id="proto-jira" aria-describedby="proto-jira-help"></select>
              <p class="proto-meta" id="proto-jira-help" data-copy="jiraBoardHelp"></p>
            </div>
            <div class="field" id="proto-jira-part-field" hidden>
              <label for="proto-jira-part" data-copy="jiraPart"></label>
              <select id="proto-jira-part"></select>
              <blockquote class="proto-quote" id="proto-jira-quote" hidden></blockquote>
              <p class="proto-meta" id="proto-brief-status" role="status" hidden></p>
              <button type="button" class="btn" id="proto-retry-brief" data-copy="retry" hidden></button>
            </div>
            <div class="proto-fields" id="proto-jira-paste">
              <div class="field">
                <label for="proto-jira-ref" data-copy="jiraRef"></label>
                <input id="proto-jira-ref" type="text" maxlength="2048" autocomplete="off">
              </div>
              <div class="field">
                <label for="proto-jira-text" data-copy="paste"></label>
                <textarea id="proto-jira-text" rows="5" maxlength="${MAX_SOURCE_BYTES}"></textarea>
              </div>
            </div>
          </div>
          <div class="proto-fields" id="proto-advisor-fields" hidden>
            <div class="field">
              <label for="proto-advisor" data-copy="advisorRecord"></label>
              <select id="proto-advisor"></select>
            </div>
            <div class="field" id="proto-file-field" hidden>
              <label for="proto-file" data-copy="file"></label>
              <input id="proto-file" type="file" accept=".txt,.md,.markdown,.json,text/plain,text/markdown,application/json" aria-describedby="proto-file-help">
              <p class="proto-meta" id="proto-file-help" data-copy="fileHelp"></p>
            </div>
            <div class="field" id="proto-advisor-part-field" hidden>
              <label for="proto-advisor-part" data-copy="part"></label>
              <select id="proto-advisor-part"></select>
              <blockquote class="proto-quote" id="proto-advisor-quote" hidden></blockquote>
            </div>
            <p class="proto-meta" id="proto-record-status" role="status" hidden></p>
            <button type="button" class="btn" id="proto-retry-advisor" data-copy="retry" hidden></button>
          </div>
          <p class="field-error proto-error" id="proto-source-error" role="alert" hidden></p>
          <details class="proto-details" id="proto-project-details">
            <summary data-copy="project"></summary>
            <div class="field">
              <label for="proto-project" data-copy="projectPath"></label>
              <input id="proto-project" type="text" maxlength="4096" autocomplete="off" aria-describedby="proto-project-help">
              <button type="button" class="btn" id="proto-linked-project" data-copy="linkedProject" hidden></button>
              <p class="proto-meta" id="proto-project-help" data-copy="projectHint"></p>
              <p class="field-error proto-error" id="proto-project-error" role="alert" hidden></p>
            </div>
          </details>
          <button type="submit" class="btn btn-primary proto-generate" id="proto-generate"></button>
          <details class="proto-details">
            <summary data-copy="standards"></summary>
            <p class="proto-meta" data-copy="standardsText"></p>
          </details>
        </form>
        <section class="proto-review" aria-labelledby="proto-preview-title">
          <header class="proto-review-head">
            <div>
              <h2 id="proto-preview-title" data-copy="preview"></h2>
              <p class="proto-meta proto-draft-title" id="proto-draft-title" tabindex="-1" hidden></p>
            </div>
            <div class="proto-actions" id="proto-preview-actions" hidden>
              <button type="button" class="btn" id="proto-full">${icon('window')}<span data-copy="full"></span></button>
              <button type="button" class="btn" id="proto-download">${icon('down')}<span data-copy="download"></span></button>
            </div>
          </header>
          <div class="proto-library">
            <div class="field">
              <label for="proto-saved" data-copy="saved"></label>
              <select id="proto-saved"></select>
            </div>
            <button type="button" class="icon-btn" id="proto-refresh">${icon('rotate')}</button>
          </div>
          <p class="field-error proto-error" id="proto-list-error" role="alert" hidden></p>
          <div class="proto-viewport" id="proto-viewport">
            <header class="proto-frame-toolbar" id="proto-frame-toolbar" hidden>
              <span class="proto-file-name"><span aria-hidden="true">${icon('memo', 16)}</span><span id="proto-address"></span></span>
              <button type="button" class="btn btn-quiet" id="proto-exit" data-copy="exit" hidden></button>
            </header>
            <div class="proto-screen" id="proto-screen">
              <p class="proto-empty" id="proto-empty" role="status"></p>
            </div>
          </div>
          <footer class="proto-review-foot" id="proto-foot" hidden>
            <div class="proto-review-line">
              <p class="proto-state" id="proto-state" role="status"></p>
              <div class="proto-actions">
                <button type="button" class="btn" id="proto-review"></button>
                <button type="button" class="btn btn-primary" id="proto-implement"></button>
                <button type="button" class="btn" id="proto-open-task" data-copy="openTask" hidden></button>
              </div>
            </div>
            <p class="proto-meta" id="proto-review-hint"></p>
            <details class="proto-details">
              <summary data-copy="savedSource"></summary>
              <p class="proto-meta" id="proto-saved-source-label" hidden></p>
              <blockquote class="proto-quote" id="proto-saved-source"></blockquote>
            </details>
          </footer>
          <div class="proto-problem">
            <p class="field-error proto-error" id="proto-draft-error" role="alert" hidden></p>
            <button type="button" class="btn" id="proto-retry-draft" data-copy="retry" hidden></button>
            <button type="button" class="btn" id="proto-retry-launch" hidden></button>
          </div>
        </section>
      </div>
      <ol class="proto-flow" id="proto-flow">
        ${['Source', 'Review', 'Board'].map(step => `<li data-step="${step}" data-copy="flow${step}"></li>`).join('')}
      </ol>`;

    $('form').addEventListener('submit', event => { event.preventDefault(); void generate(); });
    $('tabs').addEventListener('click', event => {
      const kind = event.target.closest('[data-kind]')?.dataset.kind;
      if (!kind || state.kind === kind || state.busy) return;
      state.kind = kind;
      state.sourceError = null;
      paint();
    });
    for (const [name, key] of [['text', 'text'], ['jira-text', 'jiraText'], ['jira-ref', 'jiraRef'], ['project', 'project']]) {
      if (state[key]) $(name).value = state[key];
      $(name).addEventListener('input', event => {
        state[key] = event.target.value;
        state.sourceError = null;
        paint();
      });
    }
    $('jira').addEventListener('change', event => {
      state.jiraId = event.target.value;
      state.jiraPart = '';
      state.sourceError = null;
      void loadJiraBrief();
    });
    $('retry-brief').addEventListener('click', () => { void loadJiraBrief(); });
    $('linked-project').addEventListener('click', () => {
      const path = jiraSources().find(record => record.id === state.jiraId)?.project;
      if (path) { state.project = path; paint(); }
    });
    $('jira-part').addEventListener('change', event => {
      state.jiraPart = event.target.value;
      state.sourceError = null;
      paint();
    });
    $('advisor').addEventListener('change', event => { void chooseAdvisor(event.target.value); });
    $('advisor-part').addEventListener('change', event => {
      state.advisorPart = event.target.value;
      if (state.advisorId === IMPORTED && state.imported) state.imported.selected = state.advisorPart;
      state.sourceError = null;
      paint();
    });
    $('retry-advisor').addEventListener('click', () => { void chooseAdvisor(state.advisorId); });
    $('file').addEventListener('change', event => { void readFile(event.target.files[0]); });
    $('saved').addEventListener('change', event => { if (event.target.value) void openDraft(event.target.value); });
    $('refresh').addEventListener('click', () => { void loadDrafts(); });
    $('retry-draft').addEventListener('click', () => { if (state.failedDraft) void openDraft(state.failedDraft); });
    $('review').addEventListener('click', () => { void advance('review'); });
    $('implement').addEventListener('click', () => { void advance('implement'); });
    $('retry-launch').addEventListener('click', () => { void advance('implement', true); });
    $('open-task').addEventListener('click', () => { void openTask(state.draft?.itemId); });
    $('full').addEventListener('click', () => { void enterFullscreen(); });
    $('exit').addEventListener('click', () => { void exitFullscreen(); });
    $('download').addEventListener('click', download);
    window.addEventListener('message', receivePreviewDownload);
    document.addEventListener('fullscreenchange', paintFullscreen);
    document.addEventListener('keydown', event => {
      if (event.key === 'Escape' && state.expanded) void exitFullscreen();
    });
  }

  function applyLanguage() {
    dateFormat = new Intl.DateTimeFormat(state.lang, { dateStyle: 'short', timeStyle: 'short' });
    $('heading').innerHTML = viewHead('prototypes', tr('title'), tr('sub'));
    for (const element of panel.querySelectorAll('[data-copy]')) element.textContent = tr(element.dataset.copy);
    $('tabs').setAttribute('aria-label', tr('source'));
    $('flow').setAttribute('aria-label', tr('flow'));
    $('refresh').setAttribute('aria-label', tr('refresh'));
    $('refresh').title = tr('refresh');
    $('text').placeholder = tr('requestHint');
    $('jira-text').placeholder = tr('jiraHint');
  }

  function selectOptions(element, options, value) {
    const signature = JSON.stringify(options.map(({ id, label }) => [id, label]));
    if (element.dataset.signature !== signature) {
      element.replaceChildren(...options.map(option => new Option(option.label, option.id)));
      element.dataset.signature = signature;
    }
    if (element.value !== value) element.value = value;
  }

  function setText(element, value) {
    if (element.textContent !== value) element.textContent = value;
  }

  function setMessage(element, value) {
    element.hidden = !value;
    setText(element, value || '');
  }

  function errorMessage(error) {
    return error ? [tr(error.key), error.detail].filter(Boolean).join(' ') : '';
  }

  function jiraParts(record) {
    const fields = record?.fields.flatMap((value, index) => {
      const text = textOf(value);
      if (!text) return [];
      const label = index === 0 ? tr('taskTitle') : `${tr('taskNote')} ${index}`;
      return [{ id: String(index), label: `${label} · ${short(text, 60)}`, text }];
    }) || [];
    const sections = record && state.jiraBrief?.id === record.id ? state.jiraBrief.parts || [] : [];
    return fields.concat(sections.map((part, index) => ({
      id: `brief:${index}`, label: `${tr('taskBrief')} · ${part.label}`, text: part.text,
    })));
  }

  function advisorParts(record) {
    if (record?.parts) return record.parts.map((part, index) => ({ ...part, id: String(index) }));
    return (record?.messages || []).flatMap((message, index) => {
      const text = textOf(message?.text);
      if (!text) return [];
      return [{ id: String(index), label: labelAdvisorMessage(message, text), text }];
    }).reverse().concat(record?.summary ? [{ id: 'summary', label: tr('summary'), text: record.summary }] : []);
  }

  function labelAdvisorMessage(message, text) {
    const from = message.from === 'me' || message.from === 'user' ? tr('user') : advisorName(message.advisorId) || tr('advisor');
    return [from, textOf(message.at), short(text, 60)].filter(Boolean).join(' · ');
  }

  function paintSources() {
    const jiraRecords = jiraSources();
    const jira = jiraRecords.find(record => record.id === state.jiraId);
    const jiraExcerpts = jiraParts(jira);
    const advisorRecords = advisorSources();
    const advisor = state.advisorId === IMPORTED ? state.imported
      : state.advisorId === SAVED ? state.savedAdvisor : state.advisor;
    const advisorExcerpts = advisorParts(advisor);

    for (const button of $('tabs').querySelectorAll('button')) {
      button.setAttribute('aria-pressed', String(button.dataset.kind === state.kind));
      button.disabled = Boolean(state.busy);
    }
    for (const kind of ['text', 'jira', 'advisor']) $(`${kind}-fields`).hidden = state.kind !== kind;
    for (const [name, value] of [['text', state.text], ['jira-text', state.jiraText], ['jira-ref', state.jiraRef], ['project', state.project]]) {
      if ($(name).value !== value) $(name).value = value;
      $(name).disabled = Boolean(state.busy);
    }
    const choosePart = { id: '', label: tr('pickPart') };
    selectOptions($('jira'), [{ id: '', label: tr('jiraPasteOption') }, ...jiraRecords], jira ? state.jiraId : '');
    $('jira-paste').hidden = Boolean(jira);
    $('jira-part-field').hidden = !jira;
    $('linked-project').hidden = state.kind !== 'jira' || !jira?.project;
    $('linked-project').disabled = Boolean(state.busy);
    $('linked-project').title = jira?.project || '';
    const brief = jira && state.jiraBrief?.id === jira.id ? state.jiraBrief : null;
    setMessage($('brief-status'), brief?.loading ? tr('loadingBrief') : errorMessage(brief?.error));
    $('retry-brief').hidden = !brief?.error;
    $('retry-brief').disabled = Boolean(state.busy);
    selectOptions($('jira-part'), [choosePart, ...jiraExcerpts], state.jiraPart);
    const jiraPart = jiraExcerpts.find(part => part.id === state.jiraPart);
    setMessage($('jira-quote'), jiraPart?.text);
    selectOptions($('advisor'), [
      { id: '', label: tr('pickRecord') },
      ...advisorRecords,
      ...(state.savedAdvisor ? [{ id: SAVED, label: tr('savedRecord') }] : []),
      { id: IMPORTED, label: tr('importRecord') },
    ], state.advisorId);
    $('file-field').hidden = state.advisorId !== IMPORTED;
    $('advisor-part-field').hidden = !advisorExcerpts.length;
    selectOptions($('advisor-part'), [choosePart, ...advisorExcerpts], state.advisorPart);
    const advisorPart = advisorExcerpts.find(part => part.id === state.advisorPart);
    setMessage($('advisor-quote'), advisorPart?.text);
    const loadingLabel = state.advisorId === IMPORTED ? 'loadingFile' : 'loadingRecord';
    setMessage($('record-status'), advisor?.loading ? tr(loadingLabel) : advisor && !advisor.error && !advisorExcerpts.length ? tr('recordEmpty') : '');
    $('retry-advisor').hidden = !advisor?.error || state.advisorId === IMPORTED;
    for (const name of ['jira', 'jira-part', 'advisor', 'advisor-part', 'file', 'retry-advisor']) {
      $(name).disabled = Boolean(state.busy);
    }

    const project = textOf(state.project);
    const forProject = source => project ? { ...source, project } : source;
    if (state.kind === 'text') return textOf(state.text) ? forProject({ kind: 'text', text: textOf(state.text) }) : null;
    if (state.kind === 'jira') {
      if (jiraPart) return forProject({ kind: 'jira', text: jiraPart.text, label: jira.ticket.slice(0, 180), reference: jira.reference });
      return !jira && textOf(state.jiraText) ? forProject({ kind: 'jira', text: textOf(state.jiraText), reference: textOf(state.jiraRef) }) : null;
    }
    if (!advisorPart) return null;
    if (state.advisorId === SAVED) return forProject({ ...state.savedAdvisor.source, project: undefined });
    const label = (advisor?.name || advisorRecords.find(record => record.id === state.advisorId)?.label || tr('advisor')).slice(0, 180);
    return forProject({ kind: 'advisor', text: advisorPart.text, label, reference: state.advisorId === IMPORTED ? label : state.advisorId });
  }

  function invalidProject() {
    const project = textOf(state.project);
    return project && (!isProjectPath(project) || encoder.encode(project).length > 4096);
  }

  function paint() {
    const source = paintSources();
    const oversized = source && encoder.encode(source.text).length > MAX_SOURCE_BYTES;
    const stale = state.draft && sourceKey(source) !== state.draftInput;
    const recordError = state.advisorId === IMPORTED ? state.imported?.error : state.advisor?.error;
    const issue = state.sourceError || (state.kind === 'advisor' ? recordError : null);
    setMessage($('source-error'), oversized ? tr('tooLong') : errorMessage(issue));
    const projectIssue = invalidProject();
    $('project').setAttribute('aria-invalid', String(Boolean(projectIssue)));
    setMessage($('project-error'), projectIssue ? tr('projectError') : '');
    $('generate').disabled = !source || oversized || Boolean(state.busy) || state.listLoading || Boolean(projectIssue);
    $('generate').classList.toggle('btn-primary', !state.draft || Boolean(stale || state.draft.itemId));
    setText($('generate'), tr(state.busy === 'generate' ? 'generating' : 'generate'));
    paintPreview(Boolean(stale));
  }

  function paintPreview(stale) {
    const { draft, busy } = state;
    const options = state.drafts.map(saved => {
      const date = new Date(saved.createdAt);
      const stamp = Number.isNaN(date.getTime()) ? '' : dateFormat.format(date);
      return { id: saved.id, label: stamp ? `${saved.title} · ${stamp}` : saved.title };
    });
    const placeholder = state.listLoading ? tr('loadingDrafts') : options.length ? tr('saved') : tr('noDrafts');
    selectOptions($('saved'), [{ id: '', label: placeholder }, ...options], draft?.id || '');
    $('saved').disabled = state.listLoading || !options.length || Boolean(busy);
    $('refresh').disabled = state.listLoading || Boolean(busy);
    setMessage($('list-error'), errorMessage(state.listError));
    const launchError = draft?.launchError && { key: 'launchError', detail: draft.launchError };
    setMessage($('draft-error'), errorMessage(state.draftError || launchError));
    $('retry-draft').hidden = !state.failedDraft;
    $('retry-draft').disabled = Boolean(busy);
    $('retry-launch').hidden = !draft?.itemId || !(draft.launchError || draft.canResume);
    $('retry-launch').disabled = Boolean(busy);
    setText($('retry-launch'), tr(draft?.launchError ? 'retryLaunch' : 'resumeLaunch'));
    $('empty').hidden = Boolean(draft?.html);
    setText($('empty'), tr(busy === 'generate' ? 'generatingPreview' : 'empty'));
    $('preview-actions').hidden = !draft?.html;
    $('frame-toolbar').hidden = !draft?.html;
    $('foot').hidden = !draft;
    if (draft) {
      setMessage($('draft-title'), draft.title);
      setText($('address'), filenameOf(draft));
      setText($('state'), tr(busy === 'review' ? 'reviewing' : busy === 'implement' ? 'implementing'
        : draft.itemId ? 'linked' : draft.reviewed ? 'reviewed' : 'pending'));
      $('state').dataset.ready = String(Boolean(draft.reviewed));
      $('review').hidden = Boolean(draft.reviewed || draft.itemId);
      $('review').disabled = Boolean(busy || stale);
      setText($('review'), tr('review'));
      $('implement').hidden = Boolean(draft.itemId);
      $('implement').disabled = Boolean(busy || stale || !draft.reviewed);
      $('implement').classList.toggle('btn-primary', Boolean(!stale && draft.reviewed));
      $('review').classList.toggle('btn-primary', Boolean(!stale && !draft.reviewed));
      setText($('implement'), tr('implement'));
      $('open-task').hidden = !draft.itemId;
      $('open-task').disabled = Boolean(busy);
      setMessage($('review-hint'), draft.itemId ? draft.canResume && !draft.launchError ? tr('resumeHint') : ''
        : tr(stale ? 'stale' : draft.reviewed ? 'implementHint' : 'reviewHint'));
      setMessage($('saved-source-label'), [...new Set([draft.source.label, draft.source.reference, draft.source.project].filter(Boolean))].join(' · '));
      setText($('saved-source'), draft.source.text);
    }
    const current = draft?.itemId ? 'Board' : draft ? 'Review' : 'Source';
    for (const step of $('flow').children) {
      if (step.dataset.step === current) step.setAttribute('aria-current', 'step');
      else step.removeAttribute('aria-current');
    }
    const frame = $('frame');
    if (frame) frame.title = tr('preview');
  }

  function filenameOf(draft) {
    const name = draft.title.normalize('NFC').replace(/[^\p{L}\p{N}.-]+/gu, '-').replace(/^[.-]+|[.-]+$/g, '').slice(0, 80);
    return `${name || 'prototype'}.html`;
  }

  function showDraft(draft) {
    state.draft = draft;
    const currentFrame = $('frame');
    if (currentFrame?.dataset.id !== draft.id) {
      currentFrame?.remove();
      const frame = document.createElement('iframe');
      frame.id = 'proto-frame';
      frame.dataset.id = draft.id;
      frame.title = tr('preview');
      frame.setAttribute('sandbox', 'allow-scripts');
      frame.setAttribute('allow', 'fullscreen');
      frame.setAttribute('allowfullscreen', '');
      frame.referrerPolicy = 'no-referrer';
      frame.addEventListener('load', () => {
        frame.contentWindow?.postMessage({ type: 'sdlc-prototype-preview', html: draft.html }, '*');
      }, { once: true });
      frame.src = '/workspace/prototype-preview.html';
      $('screen').append(frame);
    }
    try { sessionStorage.setItem(LAST_DRAFT, draft.id); } catch {}
  }

  function remember(draft) {
    const { html, ...entry } = draft;
    const index = state.drafts.findIndex(saved => saved.id === draft.id);
    if (index < 0) state.drafts.unshift(entry);
    else state.drafts[index] = entry;
  }

  async function loadDrafts() {
    if (state.listLoading || state.busy) return;
    state.listLoading = true;
    state.listError = null;
    paint();
    try {
      const { drafts } = await request({ op: 'list' });
      state.drafts = drafts;
      if (state.draft) {
        const current = drafts.find(draft => draft.id === state.draft.id);
        if (current) state.draft = { ...state.draft, launchError: '', canResume: false, ...current };
      }
      const untouched = state.kind === 'text' && !state.text && !state.project;
      if (!state.draft && !state.failedDraft && untouched && drafts.length) {
        let selected = '';
        try { selected = sessionStorage.getItem(LAST_DRAFT); } catch {}
        await openDraft(drafts.find(draft => draft.id === selected)?.id || drafts[0].id);
      }
    } catch (error) {
      state.listError = { key: 'loadError', detail: error.message };
    } finally {
      state.listLoading = false;
      paint();
    }
  }

  function restoreSource(source) {
    state.kind = source.kind;
    state.project = source.project || '';
    $('project-details').open = Boolean(state.project);
    state.text = source.kind === 'text' ? source.text : '';
    state.jiraId = '';
    state.jiraBrief = null;
    state.jiraPart = '';
    state.jiraText = source.kind === 'jira' ? source.text : '';
    state.jiraRef = source.kind === 'jira' ? source.reference || '' : '';
    state.advisorId = source.kind === 'advisor' ? SAVED : '';
    state.advisorPart = source.kind === 'advisor' ? '0' : '';
    state.advisor = null;
    state.imported = null;
    state.savedAdvisor = source.kind === 'advisor' ? {
      source, parts: [{ label: source.label || short(source.text), text: source.text }],
    } : null;
    $('file').value = '';
  }

  async function openDraft(id) {
    if (state.busy) return;
    state.busy = 'open';
    state.sourceError = null;
    state.draftError = null;
    state.failedDraft = '';
    paint();
    try {
      const { draft } = await request({ op: 'get', id });
      restoreSource(draft.source);
      state.draftInput = sourceKey(paintSources());
      showDraft(draft);
    } catch (error) {
      state.failedDraft = id;
      state.draftError = { key: 'draftError', detail: error.message };
    } finally {
      state.busy = '';
      paint();
    }
  }

  async function generate() {
    const source = paintSources();
    if (state.busy || state.listLoading || !source || invalidProject() || encoder.encode(source.text).length > MAX_SOURCE_BYTES) return;
    state.busy = 'generate';
    state.sourceError = null;
    state.draftError = null;
    state.failedDraft = '';
    paint();
    try {
      const { draft } = await request({ op: 'generate', source, lang: state.lang });
      state.draftInput = sourceKey(source);
      remember(draft);
      showDraft(draft);
    } catch (error) {
      state.sourceError = { key: 'generateError', detail: error.message };
    } finally {
      state.busy = '';
      paint();
    }
    if (!state.sourceError && !panel.hidden) $('draft-title').focus();
  }

  async function advance(op, retry = false) {
    const { draft } = state;
    if (state.busy || !draft) return;
    if (retry) {
      if (!draft.itemId || !(draft.launchError || draft.canResume)) return;
    } else {
      if (draft.itemId || sourceKey(paintSources()) !== state.draftInput) return;
      if (op === 'review' ? draft.reviewed : !draft.reviewed) return;
    }
    state.busy = op;
    state.draftError = null;
    paint();
    let itemId;
    try {
      const result = await request({ op, id: draft.id });
      itemId = result.itemId;
      state.draft = { ...draft, launchError: '', canResume: false, ...result.draft };
      if (result.launch?.startsWith('failed:')) state.draft.launchError = result.launch.slice('failed:'.length).trim();
      remember(state.draft);
    } catch (error) {
      state.draftError = { key: op === 'review' ? 'reviewError' : 'implementError', detail: error.message };
    } finally {
      state.busy = '';
      paint();
    }
    if (itemId) await openTask(itemId);
    if (op === 'review' && !state.draftError && !panel.hidden) $('implement').focus();
  }

  async function openTask(id) {
    if (!id || state.busy) return;
    state.busy = 'task';
    state.draftError = null;
    paint();
    try {
      if (!await revealItem(id)) state.draftError = { key: 'taskError' };
    } catch (error) {
      state.draftError = { key: 'taskError', detail: error.message };
    } finally {
      state.busy = '';
      paint();
    }
  }

  async function chooseAdvisor(id) {
    state.advisorId = id;
    state.advisorPart = id === SAVED && state.savedAdvisor ? '0' : '';
    state.sourceError = null;
    if (id === IMPORTED && state.imported) state.advisorPart = state.imported.selected || '';
    const conversation = id.startsWith('room:') || id.startsWith('dm:');
    const record = conversation ? { loading: true } : null;
    state.advisor = record;
    paint();
    if (!record) return;
    try {
      const data = await api(`/api/advisor-chat?thread=${encodeURIComponent(id)}`);
      if (data.error) throw new Error(data.error);
      record.messages = Array.isArray(data.messages) ? data.messages : [];
      record.summary = textOf(data.summary);
    } catch (error) {
      record.error = { key: 'recordError', detail: error.message };
    } finally {
      record.loading = false;
      if (record === state.advisor) paint();
    }
  }

  async function loadJiraBrief() {
    const jira = jiraSources().find(record => record.id === state.jiraId);
    const brief = jira?.hasBrief ? { id: jira.id, version: jira.version, loading: true } : null;
    state.jiraBrief = brief;
    paint();
    if (!brief) return;
    try {
      const result = await api(`/api/artifact?id=${encodeURIComponent(jira.id)}`);
      brief.parts = fileParts(textOf(result.markdown), 'brief.md');
    } catch (error) {
      brief.error = { key: 'briefError', detail: error.message };
    } finally {
      brief.loading = false;
      if (brief === state.jiraBrief) paint();
    }
  }

  async function readFile(file) {
    state.sourceError = null;
    state.advisorPart = '';
    const record = file ? { name: file.name, loading: true } : null;
    state.imported = record;
    paint();
    if (!record) return;
    try {
      if (!/\.(?:txt|md|markdown|json)$/i.test(file.name) || file.size > MAX_FILE_BYTES) throw new Error();
      const raw = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer());
      record.parts = fileParts(raw.replace(/\r\n?/g, '\n').trim(), file.name, labelAdvisorMessage);
    } catch {
      record.error = { key: 'fileError' };
    } finally {
      record.loading = false;
      if (record === state.imported) paint();
    }
  }

  async function enterFullscreen() {
    const viewport = $('viewport');
    if (!$('frame')) return;
    try {
      if (viewport.requestFullscreen) await viewport.requestFullscreen();
      else throw new Error();
    } catch {
      state.expanded = true;
      viewport.classList.add('proto-expanded');
      for (let node = viewport; node.parentElement && node.parentElement !== document.body; node = node.parentElement) {
        for (const sibling of node.parentElement.children) {
          if (sibling !== node && !sibling.inert) {
            fallbackSiblings.push(sibling);
            sibling.inert = true;
          }
        }
      }
    }
    paintFullscreen();
  }

  async function exitFullscreen() {
    const viewport = $('viewport');
    if (document.fullscreenElement === viewport) await document.exitFullscreen();
    state.expanded = false;
    viewport.classList.remove('proto-expanded');
    for (const sibling of fallbackSiblings) sibling.inert = false;
    fallbackSiblings = [];
    paintFullscreen();
  }

  function paintFullscreen() {
    const expanded = Boolean(state.expanded || document.fullscreenElement === $('viewport'));
    const exit = $('exit');
    if (exit.hidden === !expanded) return;
    exit.hidden = !expanded;
    (expanded ? exit : $('full')).focus();
  }

  function download() {
    const draft = state.draft;
    if (!draft?.html) return;
    saveDownload(draft.html, filenameOf(draft), 'text/html');
  }

  function receivePreviewDownload(event) {
    const frame = $('frame');
    if (panel.hidden || !frame || event.origin !== 'null' || event.source !== frame.contentWindow) return;
    const { type, filename, text } = event.data || {};
    if (type !== 'sdlc-prototype-data-download' || typeof filename !== 'string' || typeof text !== 'string' ||
        !/^[\p{L}\p{N}_. -]{1,116}\.(?:csv|txt)$/iu.test(filename) || filename.startsWith('.') ||
        text.length > MAX_DOWNLOAD_BYTES || encoder.encode(text).length > MAX_DOWNLOAD_BYTES) return;
    saveDownload(text, filename, filename.toLowerCase().endsWith('.csv') ? 'text/csv' : 'text/plain');
  }

  function saveDownload(content, filename, type) {
    const url = URL.createObjectURL(new Blob([content], { type: `${type};charset=utf-8` }));
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    panel.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function unsavedSourceText() {
    const raw = (state.kind === 'text' ? state.text : state.kind === 'jira' && !state.jiraId ? state.jiraText : '').trim();
    if (!raw) return '';
    if (state.draft) {
      const project = textOf(state.project) || undefined;
      const current = state.kind === 'text'
        ? { kind: 'text', text: raw, ...(project && { project }) }
        : { kind: 'jira', text: raw, ...(textOf(state.jiraRef) && { reference: textOf(state.jiraRef) }), ...(project && { project }) };
      if (sourceKey(current) === state.draftInput) return '';
    }
    return raw;
  }

  function restoreUnsentText(text) {
    const value = String(text || '');
    if (!value.trim()) return;
    state.kind = 'text';
    state.text = value;
    state.draft = null;
    state.draftInput = '';
    if (state.lang && $('text')) {
      $('frame')?.remove();
      $('text').value = value;
      paint();
    }
  }

  return {
    refresh: loadDrafts,
    isBusy: () => Boolean(state.busy),
    getUnsentText: unsavedSourceText,
    restoreUnsentText,
    render(lang) {
      if (!state.lang) mount();
      if (state.lang !== lang) {
        state.lang = lang;
        applyLanguage();
      }
      paint();
      if (state.jiraBrief && jiraSources().some(record => record.id === state.jiraBrief.id && record.version !== state.jiraBrief.version)) {
        void loadJiraBrief();
      }
      if (!state.listLoaded) {
        state.listLoaded = true;
        void loadDrafts();
      }
    },
  };
}
