// Project Wiki view: an ICM (interpretable context memory) reader, editor and update desk for one project.
// The markup carries no style attribute and no inline handler, so it is safe under the page's strict CSP.
// All interaction is delegated from `panel`; the two native dialogs live inside `panel`, so their events bubble there too.
//
// Request shapes sent to POST /api/wiki (the server owns validation):
//   { op: 'page', project, path }                               -> { page }
//   { op: 'save', project, path, markdown, expectedSha }        -> { page } | HTTP 409 { error, currentSha }
//   { op: 'create', project, template, shelf, title, slug, summary, tags } -> { page } | { path }
//   { op: 'promote', project, text, path }                      -> { ok }
//   { op: 'reindex' | 'scaffold' | 'overview', project }        -> { active? }
//   { op: 'search', project, query }                            -> { hits: [{ path, title, shelf, snippet, line }] }
//   { op: 'projects', action: 'add' | 'remove', path }          -> { projects }
//   { op: 'config', project, config: { schedule } }             -> { config }
//   { op: 'sync', project, mode, focus, engine, lang }          -> NDJSON stream
//   { op: 'ask', project, path, question, engine, lang }        -> NDJSON stream

import { isProjectPath } from './prototypes.js';

const copy = {
  en: {
    title: 'Project Wiki',
    sub: 'Shared project memory that people and agents read before they change code.',
    project: 'Project', noProject: 'No project',
    update: 'Update Wiki', updating: 'Updating…', newPage: 'New page', reindex: 'Rebuild index', ask: 'Ask wiki',
    health: '{pages} pages · {core} core · {issues} issues · ~{tokens} tokens',
    search: 'Search pages', searchHint: 'Search titles, tags, text', searchResults: 'Search results', noResults: 'No pages match this search.',
    searching: 'Searching…', clearSearch: 'Clear search',
    filter: 'Show pages', fAll: 'All', fCore: 'Core', fAttention: 'Attention',
    layerCatalog: 'L0/L1 Catalog', layerImpact: 'L2 Impact & Contracts', layerShelves: 'L3 Shelves', layerTemplates: 'Templates',
    legendHub: 'Hub', legendPage: 'Page', legendOrphan: 'Orphan', tagsLabel: 'Tags',
    unsavedDot: 'Unsaved changes', saveShortcut: '⌘S / Ctrl+S',
    noPages: 'No pages in this view.', tok: 'tok',
    lintTitle: 'ICM Walk-Test & Lint', lintScore: 'Score {score}', walkPass: 'Walk test passed', walkFail: 'Walk test failed',
    noIssues: 'No lint issues.',
    dreamTitle: 'Continuous Update Log', dreamDue: 'Update due', dreamFresh: 'Up to date', dreamSince: '{n} closes since last update',
    schedule: 'Auto-update', sManual: 'Manual', sEvery4h: 'Every 4 hours', sDaily: 'Daily', audit: 'Run audit', noLog: 'No updates recorded yet.',
    lastAt: 'Last update {at}',
    projectsTitle: 'Projects', addProject: 'Add project', projectPath: 'Project folder path',
    projectHint: 'Absolute path or a path starting with ~/.', removeProject: 'Remove {name}', noProjects: 'No registered projects.',
    projectError: 'Enter an absolute folder path or a path starting with ~/.',
    emptyTitle: 'Start with a project folder',
    emptyText: 'The Project Wiki keeps small, linked Markdown pages beside your code: a short core of rules that always loads, and shelves of detail that load only when a task needs them. Add a project folder to begin.',
    noWikiTitle: 'This project has no ICM wiki yet',
    noWikiText: 'An ICM wiki sits between a single huge README and no notes at all. It creates a short core of always-load rules, a catalog, and shelves for objects, processes, lessons and decisions. Agents load only the pages a task needs, so context stays under the token budget.',
    scaffold: 'Scaffold ICM Wiki', scaffolding: 'Creating the wiki…',
    overview: 'Overview', coreTitle: 'Always-load core rules', coreHint: 'These rules load before every task. Keep each one short and link it to the page that proves it.',
    noCore: 'No core rules yet.', addCore: 'Add core rule', coreText: 'Rule', coreLink: 'Proving page (optional)', coreNone: 'No page',
    coreSubmit: 'Add rule', brokenLink: 'broken link', missing: 'missing',
    budgetTitle: 'ICM context budget', bCore: 'Core lines', bTop: 'Top KB', bTotal: 'Total KB', bLoad: 'Single load',
    within: 'within budget', near: 'near limit', over: 'over budget',
    mapTitle: 'Knowledge link map', hubs: 'Hubs', clusters: 'Connected clusters', orphans: 'Orphans',
    noOrphans: 'No orphan pages.', clusterSize: '{n} pages', inLinks: '{n} in', outLinks: '{n} out', mapAlt: 'Link map of {n} pages',
    loadingPage: 'Loading the page…', pageError: 'Couldn’t open this page. Choose it again to retry.',
    loadError: 'Couldn’t load the wiki. Refresh to retry.', retry: 'Retry',
    type: 'Type', layer: 'Layer', status: 'Status', universe: 'Universe', updated: 'Updated',
    loading: 'Loading the wiki…', evidence: 'Evidence', contextSize: 'Context size',
    verified: '{n} verified', sources: '{n} sources', unconfirmed: '{n} unconfirmed',
    pageTokens: '~{n} tokens', bundle: 'with linked pages ~{n} / {max} tokens ({pages} pages)',
    edit: 'Edit', read: 'Read', write: 'Write', split: 'Split', preview: 'Preview', editorMode: 'Editor layout',
    save: 'Save', saving: 'Saving…', saved: 'Page saved.', cancel: 'Cancel', discard: 'Discard unsaved edits?',
    editorLabel: 'Markdown source', promote: 'Promote to Core', promoted: 'Core rule added.',
    conflict: 'Someone changed this page after you opened it. Your edits are not saved.',
    copyDraft: 'Copy my edits', reload: 'Load latest version', copied: 'Copied.', copyFailed: 'Copy failed.',
    outgoing: 'Outgoing links', backlinks: 'Referenced by', pageIssues: 'Page lint findings',
    noOutgoing: 'No outgoing links.', noBacklinks: 'No pages link here yet.',
    streamUpdate: 'Updating the wiki', streamAsk: 'Ask the wiki', engine: 'Engine',
    question: 'Question', questionHint: 'Enter sends. Shift+Enter adds a line.', askAbout: 'Scope: {page}', askAll: 'Scope: whole wiki',
    send: 'Ask', stop: 'Stop', close: 'Close', running: 'Working…', done: 'Done', stopped: 'Stopped', failed: 'Failed',
    loaded: '~{n} / {max} tokens loaded', touched: 'Touched pages',
    streamError: 'The run failed. Your wiki files are unchanged unless a page is listed above.',
    newTitle: 'New page', template: 'Template', shelf: 'Shelf folder', pageTitle: 'Title', slug: 'File name (slug)',
    summary: 'One-line summary', tags: 'Tags (comma separated)', openEditor: 'Open in the editor', create: 'Create page',
    creating: 'Creating…', created: 'Page created.', slugHint: 'Lowercase letters, numbers and hyphens. “.md” is added.',
    tObject: 'Object / Noun Card', tProcess: 'Process / Verb Card', tLesson: 'Lesson / Trap', tConcept: 'Domain Concept',
    tDecision: 'Decision / ADR', tNote: 'Note',
    reindexed: 'Index rebuilt.', scaffolded: 'ICM wiki created.', actionError: 'The action failed: {err}',
    configSaved: 'Schedule saved.', projectAdded: 'Project added.', projectRemoved: 'Project removed.',
    copyLabel: 'Copy', copyDone: 'Copied', copyFail: 'Copy failed',
  },
  ko: {
    title: '프로젝트 위키',
    sub: '사람과 에이전트가 코드를 바꾸기 전에 읽는 프로젝트 공용 기억입니다.',
    project: '프로젝트', noProject: '프로젝트 없음',
    update: '위키 업데이트', updating: '업데이트 중…', newPage: '새 페이지', reindex: '색인 다시 만들기', ask: '위키에 묻기',
    health: '페이지 {pages}개 · 핵심 {core}개 · 문제 {issues}개 · 약 {tokens} 토큰',
    search: '페이지 검색', searchHint: '제목, 태그, 본문 검색', searchResults: '검색 결과', noResults: '검색과 일치하는 페이지가 없습니다.',
    searching: '검색 중…', clearSearch: '검색 지우기',
    filter: '페이지 보기', fAll: '전체', fCore: '핵심', fAttention: '정리 필요',
    layerCatalog: 'L0/L1 목록', layerImpact: 'L2 영향·계약', layerShelves: 'L3 서가', layerTemplates: '템플릿',
    legendHub: '허브', legendPage: '페이지', legendOrphan: '고립', tagsLabel: '태그',
    unsavedDot: '저장되지 않은 변경', saveShortcut: '⌘S / Ctrl+S',
    noPages: '이 보기에 페이지가 없습니다.', tok: '토큰',
    lintTitle: 'ICM 워크 테스트·린트', lintScore: '점수 {score}', walkPass: '워크 테스트 통과', walkFail: '워크 테스트 실패',
    noIssues: '린트 문제가 없습니다.',
    dreamTitle: '지속 업데이트 기록', dreamDue: '업데이트 필요', dreamFresh: '최신 상태', dreamSince: '마지막 업데이트 후 완료 {n}건',
    schedule: '자동 업데이트', sManual: '수동', sEvery4h: '4시간마다', sDaily: '매일', audit: '점검 실행', noLog: '아직 업데이트 기록이 없습니다.',
    lastAt: '마지막 업데이트 {at}',
    projectsTitle: '프로젝트', addProject: '프로젝트 추가', projectPath: '프로젝트 폴더 경로',
    projectHint: '절대 경로나 ~/로 시작하는 경로를 입력하세요.', removeProject: '{name} 제거', noProjects: '등록된 프로젝트가 없습니다.',
    projectError: '절대 경로나 ~/로 시작하는 폴더 경로를 입력해 주세요.',
    emptyTitle: '프로젝트 폴더부터 추가하세요',
    emptyText: '프로젝트 위키는 코드 옆에 서로 연결된 작은 마크다운 페이지를 둡니다. 항상 읽는 짧은 핵심 규칙과, 작업에 필요할 때만 읽는 서가로 나뉩니다. 시작하려면 프로젝트 폴더를 추가하세요.',
    noWikiTitle: '이 프로젝트에는 아직 ICM 위키가 없습니다',
    noWikiText: 'ICM 위키는 거대한 README 하나와 메모가 전혀 없는 상태의 중간입니다. 항상 읽는 짧은 핵심 규칙, 목록, 그리고 객체·절차·교훈·결정 서가를 만듭니다. 에이전트는 작업에 필요한 페이지만 읽으므로 컨텍스트가 토큰 예산 안에 머뭅니다.',
    scaffold: 'ICM 위키 초기화', scaffolding: '위키를 만드는 중…',
    overview: '개요', coreTitle: '항상 읽는 핵심 규칙', coreHint: '이 규칙은 모든 작업 전에 읽힙니다. 짧게 쓰고, 근거가 되는 페이지에 연결하세요.',
    noCore: '아직 핵심 규칙이 없습니다.', addCore: '핵심 규칙 추가', coreText: '규칙', coreLink: '근거 페이지(선택)', coreNone: '페이지 없음',
    coreSubmit: '규칙 추가', brokenLink: '깨진 링크', missing: '없음',
    budgetTitle: 'ICM 컨텍스트 예산', bCore: '핵심 줄 수', bTop: '상위 KB', bTotal: '전체 KB', bLoad: '한 번에 읽는 양',
    within: '예산 이내', near: '한도 근접', over: '예산 초과',
    mapTitle: '지식 연결 지도', hubs: '허브', clusters: '연결 묶음', orphans: '고립 페이지',
    noOrphans: '고립된 페이지가 없습니다.', clusterSize: '{n}개 페이지', inLinks: '들어옴 {n}', outLinks: '나감 {n}', mapAlt: '페이지 {n}개의 연결 지도',
    loadingPage: '페이지를 불러오는 중…', pageError: '페이지를 열지 못했습니다. 다시 선택해 주세요.',
    loadError: '위키를 불러오지 못했습니다. 다시 시도해 주세요.', retry: '다시 시도',
    type: '유형', layer: '층', status: '상태', universe: '범위', updated: '수정일',
    loading: '위키를 불러오는 중…', evidence: '근거', contextSize: '컨텍스트 크기',
    verified: '검증 {n}', sources: '출처 {n}', unconfirmed: '미확인 {n}',
    pageTokens: '약 {n} 토큰', bundle: '연결 페이지 포함 약 {n} / {max} 토큰 ({pages}개 페이지)',
    edit: '편집', read: '읽기', write: '작성', split: '나란히', preview: '미리보기', editorMode: '편집기 배치',
    save: '저장', saving: '저장 중…', saved: '페이지를 저장했습니다.', cancel: '취소', discard: '저장하지 않은 편집 내용을 버릴까요?',
    editorLabel: '마크다운 원문', promote: '핵심 규칙으로 올리기', promoted: '핵심 규칙을 추가했습니다.',
    conflict: '페이지를 연 뒤 다른 사람이 내용을 바꿨습니다. 편집 내용은 저장되지 않았습니다.',
    copyDraft: '내 편집 내용 복사', reload: '최신 버전 불러오기', copied: '복사했습니다.', copyFailed: '복사하지 못했습니다.',
    outgoing: '나가는 링크', backlinks: '이 페이지를 참조하는 곳', pageIssues: '페이지 린트 결과',
    noOutgoing: '나가는 링크가 없습니다.', noBacklinks: '아직 이 페이지로 연결된 페이지가 없습니다.',
    streamUpdate: '위키 업데이트', streamAsk: '위키에 묻기', engine: '엔진',
    question: '질문', questionHint: 'Enter로 보내고 Shift+Enter로 줄을 바꿉니다.', askAbout: '범위: {page}', askAll: '범위: 위키 전체',
    send: '묻기', stop: '중지', close: '닫기', running: '진행 중…', done: '완료', stopped: '중지됨', failed: '실패',
    loaded: '약 {n} / {max} 토큰 읽음', touched: '바뀐 페이지',
    streamError: '실행이 실패했습니다. 위에 표시된 페이지 외의 위키 파일은 바뀌지 않았습니다.',
    newTitle: '새 페이지', template: '템플릿', shelf: '서가 폴더', pageTitle: '제목', slug: '파일 이름(슬러그)',
    summary: '한 줄 요약', tags: '태그(쉼표로 구분)', openEditor: '편집기로 열기', create: '페이지 만들기',
    creating: '만드는 중…', created: '페이지를 만들었습니다.', slugHint: '소문자, 숫자, 하이픈을 씁니다. “.md”는 자동으로 붙습니다.',
    tObject: '객체 / 명사 카드', tProcess: '절차 / 동사 카드', tLesson: '교훈 / 함정', tConcept: '도메인 개념',
    tDecision: '결정 / ADR', tNote: '메모',
    reindexed: '색인을 다시 만들었습니다.', scaffolded: 'ICM 위키를 만들었습니다.', actionError: '작업에 실패했습니다: {err}',
    configSaved: '일정을 저장했습니다.', projectAdded: '프로젝트를 추가했습니다.', projectRemoved: '프로젝트를 제거했습니다.',
    copyLabel: '복사', copyDone: '복사됨', copyFail: '복사 실패',
  },
};

const TEMPLATES = [
  ['object', 'tObject', 'objects'], ['process', 'tProcess', 'processes'], ['lesson', 'tLesson', 'lessons'],
  ['concept', 'tConcept', 'areas'], ['decision', 'tDecision', 'decisions'], ['note', 'tNote', 'notes'],
];
const SCHEDULES = [['manual', 'sManual'], ['every4h', 'sEvery4h'], ['daily', 'sDaily']];
const LOAD_BUDGET = 8000;
const LINK_OPEN = '\uE000';
const LINK_CLOSE = '\uE001';
const BASIS_OPEN = '\uE002';
const BASIS_CLOSE = '\uE003';
const FRONTMATTER_RE = /^---[ \t]*\r?\n[\s\S]*?\r?\n(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/;
const BASIS_TAG_RE = /\[(verified:[^\]\n]+|source:[^\]\n]+|unconfirmed(?::[^\]\n]+)?)\]/gi;
const num = value => Number.isFinite(Number(value)) ? Number(value) : 0;
const str = value => (typeof value === 'string' ? value : value == null ? '' : String(value)).trim();
const isEnter = event => event.key === 'Enter' && !event.isComposing && event.keyCode !== 229;
const composing = event => event.isComposing || event.keyCode === 229;

export const kebab = value => str(value).normalize('NFKD').replace(/[\u0300-\u036F]/g, '').normalize('NFC').toLowerCase()
  .replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '').slice(0, 80);

export const fmtTokens = value => {
  const n = Math.max(0, Math.round(num(value)));
  return n < 1000 ? String(n) : `${(n / 1000).toFixed(n < 10000 ? 1 : 0).replace(/\.0$/, '')}k`;
};

// Resolve a relative Markdown link against the page that holds it. Returns '' when it leaves the wiki root.
export function resolveWikiPath(base, target) {
  let link = str(target).replace(/^<|>$/g, '').split('#')[0].split('?')[0];
  try { link = decodeURI(link); } catch { /* keep the raw text */ }
  if (!link) return '';
  const parts = link.startsWith('/') ? [] : str(base).split('/').slice(0, -1).filter(Boolean);
  for (const part of link.split('/')) {
    if (!part || part === '.') continue;
    if (part === '..') { if (!parts.length) return ''; parts.pop(); } else parts.push(part);
  }
  return parts.join('/');
}

const SCHEME = /^[a-z][a-z0-9+.-]*:/i;
const MD_LINK = /\[([^\]\n]*)\]\(\s*<?([^()\s<>]+?\.md(?:#[^()\s<>]*)?)>?(?:\s+"[^"\n]*")?\s*\)/gi;
const MD_AUTO = /<([^<>\s]+?\.md(?:#[^<>\s]*)?)>/gi;

export function stripFrontmatter(markdown) {
  return String(markdown ?? '').replace(/^\ufeff/, '').replace(FRONTMATTER_RE, '');
}

export function stripLeadingTitleAndSummary(markdown, title = '', summary = '') {
  const lines = String(markdown ?? '').replace(/\r\n?/g, '\n').split('\n');
  let i = 0;
  const norm = s => str(s).replace(/[`*_#]/g, '').replace(/\s+/g, ' ').toLowerCase();
  while (i < lines.length && !lines[i].trim()) i++;
  if (title && i < lines.length && /^#[ \t]+/.test(lines[i]) && norm(lines[i].replace(/^#[ \t]+/, '')) === norm(title)) {
    i++;
    while (i < lines.length && !lines[i].trim()) i++;
  }
  if (summary && i < lines.length && /^[ \t>*_-]*summary[ \t*_]*:/i.test(lines[i])) {
    const rest = lines[i].replace(/^[^:]*:[ \t*_]*/, '');
    if (norm(rest) === norm(summary)) {
      i++;
      while (i < lines.length && !lines[i].trim()) i++;
    }
  }
  return lines.slice(i).join('\n');
}

export function formatInline(text, h) {
  return String(text ?? '').split(/(`[^`\n]+`)/g).map((part, index) => {
    if (index % 2) return `<code>${h(part.slice(1, -1))}</code>`;
    return h(part).replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>');
  }).join('');
}

export function truncateMapLabel(title, maxUnits = 16) {
  const chars = [...String(title ?? '')];
  const widthOf = ch => (ch.codePointAt(0) > 0x2e7f ? 2 : 1);
  let total = 0;
  for (const ch of chars) total += widthOf(ch);
  if (total <= maxUnits) return chars.join('');
  let used = 0;
  let out = '';
  for (const ch of chars) {
    const w = widthOf(ch);
    if (used + w > maxUnits - 1) break;
    out += ch;
    used += w;
  }
  return `${out.trimEnd()}…`;
}

// Wiki Markdown = the workspace renderer plus in-app page links and quiet basis micro-badges. Relative `.md` links
// and [verified:/source:/unconfirmed] tags (outside code) become placeholder tokens before rendering, then safe HTML.
export function renderWikiMarkdown(markdown, basePath, renderMarkdown, h) {
  const links = [];
  const bases = [];
  const token = (label, target) => {
    const resolved = resolveWikiPath(basePath, target);
    links.push({ label: str(label) || target, resolved });
    return `${LINK_OPEN}${links.length - 1}${LINK_CLOSE}`;
  };
  const basisToken = (whole, inner) => {
    const low = inner.toLowerCase();
    const kind = low.startsWith('verified:') ? 'verified' : low.startsWith('source:') ? 'source' : 'unconfirmed';
    bases.push({ kind, text: inner.trim() });
    return `${BASIS_OPEN}${bases.length - 1}${BASIS_CLOSE}`;
  };
  const linkify = text => text
    .replace(MD_LINK, (whole, label, target) => SCHEME.test(target) ? whole : token(label, target))
    .replace(MD_AUTO, (whole, target) => SCHEME.test(target) ? whole : token(target, target))
    .replace(BASIS_TAG_RE, basisToken);
  let fence = '';
  const source = String(markdown ?? '').replace(/[\uE000-\uE003]/g, '').replace(/\r\n?/g, '\n').split('\n').map(line => {
    const marker = line.match(/^\s{0,3}(`{3,}|~{3,})(.*)$/);
    if (marker && (!fence || (marker[1][0] === fence[0] && marker[1].length >= fence.length && !marker[2].trim()))) {
      fence = fence ? '' : marker[1];
      return line;
    }
    if (fence) return line;
    return line.split(/(`+[^`]*`+)/).map((part, index) => index % 2 ? part : linkify(part)).join('');
  }).join('\n');
  const plain = label => h(label.replace(/[`*_]/g, ''));
  return renderMarkdown(source)
    .replace(new RegExp(`${LINK_OPEN}(\\d+)${LINK_CLOSE}`, 'g'), (whole, index) => {
      const link = links[Number(index)];
      if (!link) return '';
      return link.resolved
        ? `<button type="button" class="wiki-link" data-wiki-link="${h(link.resolved)}">${plain(link.label)}</button>`
        : `<span class="wiki-link-out">${plain(link.label)}</span>`;
    })
    .replace(new RegExp(`${BASIS_OPEN}(\\d+)${BASIS_CLOSE}`, 'g'), (whole, index) => {
      const item = bases[Number(index)];
      if (!item) return '';
      return `<span class="wiki-basis" data-basis="${item.kind}">${h(item.text)}</span>`;
    });
}

function statusTone(status) {
  const value = str(status).toLowerCase();
  if (!value) return 'mute';
  if (/^(verified|current|active|stable|ok|healthy|accepted)$/.test(value)) return 'live';
  if (/(stale|broken|deprecated|conflict|error|superseded|outdated|missing)/.test(value)) return 'risk';
  if (/(draft|unconfirmed|review|pending|proposed|todo)/.test(value)) return 'warn';
  return 'mute';
}

function layerGroup(layer) {
  const digit = Number(String(layer ?? '').match(/\d/)?.[0] ?? 3);
  return digit <= 1 ? 'catalog' : digit === 2 ? 'impact' : 'shelves';
}

const budgetLevel = (value, max) => !max ? 'ok' : value > max ? 'over' : value > max * 0.8 ? 'near' : 'ok';

export function createWikiView(panel, deps) {
  const { api, h, icon, viewHead, renderMarkdown, addCopyButtons, toast, copyText, authToken } = deps;
  const state = {
    lang: '', loaded: false, loading: false, error: '',
    projects: [], config: {}, engines: [], lastRun: null, active: null, project: '',
    filter: 'all', query: '', results: null, searching: false,
    view: 'overview', pagePath: '', page: null, pageLoading: false, pageError: '',
    editing: false, editMode: 'write', draft: '', conflict: false,
    busy: '', stream: null, pending: '',
  };
  let previewTimer = 0;
  let streamFrame = 0;
  const $ = name => panel.querySelector(`#wiki-${name}`);
  const tr = (name, vars) => {
    const text = copy[state.lang]?.[name] ?? copy.en[name] ?? name;
    return vars ? text.replace(/\{(\w+)\}/g, (whole, key) => vars[key] ?? whole) : text;
  };
  const post = body => api('/api/wiki', { method: 'POST', body });
  const copyOpts = {
    t: key => ({ 'copy.label': tr('copyLabel'), 'copy.done': tr('copyDone'), 'copy.failed': tr('copyFail') }[key] || key),
    announce: message => toast?.(message),
  };
  const fail = error => toast?.(tr('actionError', { err: error?.message || String(error) }));
  const md = (markdown, base) => renderWikiMarkdown(markdown, base, renderMarkdown, h);
  const allPages = () => (state.active?.shelves || []).flatMap(shelf => (shelf.pages || []).map(page => ({ ...page, shelf: page.shelf || shelf.name || shelf.id })));
  const pageTitle = path => allPages().find(page => page.path === path)?.title || path;
  const projectName = project => str(project?.name || project?.projectName) || str(project?.path || project?.projectPath).split(/[\\/]/).filter(Boolean).pop() || '';
  const projectPathOf = project => str(project?.path || project?.projectPath || project);
  const unsaved = () => state.editing && state.page && state.draft !== String(state.page.markdown ?? '');
  const streaming = () => state.stream?.status === 'running';
  const confirmLeave = () => !unsaved() || window.confirm(tr('discard'));

  /* ───────── mount (once) ───────── */
  function mount() {
    panel.innerHTML = `
      <div id="wiki-heading"></div>
      <div class="wiki-desk">
        <nav class="wiki-rail" id="wiki-rail">
          <div class="wiki-search" role="search">
            <label class="vh" for="wiki-q" data-copy="search"></label>
            <span class="wiki-search-icon" aria-hidden="true">${icon('search', 18)}</span>
            <input type="search" id="wiki-q" autocomplete="off" enterkeyhint="search" maxlength="200">
          </div>
          <div class="seg wiki-filter" id="wiki-filter" role="group">
            ${['all', 'core', 'attention'].map(id => `<button type="button" class="seg-btn" data-filter="${id}" aria-pressed="false" data-copy="f${id[0].toUpperCase()}${id.slice(1)}"></button>`).join('')}
          </div>
          <div class="wiki-tree" id="wiki-tree"></div>
          <details class="wiki-fold" id="wiki-lint-fold">
            <summary><span data-copy="lintTitle"></span><span class="wiki-fold-meta" id="wiki-lint-meta"></span></summary>
            <div id="wiki-lint"></div>
          </details>
          <details class="wiki-fold" id="wiki-dream-fold">
            <summary><span data-copy="dreamTitle"></span><span class="wiki-fold-meta" id="wiki-dream-meta"></span></summary>
            <div class="wiki-fold-body">
              <div class="field">
                <label for="wiki-schedule" data-copy="schedule"></label>
                <select id="wiki-schedule">${SCHEDULES.map(([id, key]) => `<option value="${id}" data-copy="${key}"></option>`).join('')}</select>
              </div>
              <div id="wiki-dream"></div>
              <button type="button" class="btn btn-quiet" data-wiki-act="audit">${icon('shield', 16)}<span data-copy="audit"></span></button>
            </div>
          </details>
          <details class="wiki-fold" id="wiki-projects-fold">
            <summary><span data-copy="projectsTitle"></span><span class="wiki-fold-meta" id="wiki-projects-meta"></span></summary>
            <div class="wiki-fold-body">
              <ul class="wiki-project-list" id="wiki-project-list"></ul>
              <form class="wiki-add-project" data-wiki-form="add-project" novalidate>
                <div class="field">
                  <label for="wiki-project-input" data-copy="projectPath"></label>
                  <input id="wiki-project-input" name="path" type="text" maxlength="4096" autocomplete="off" spellcheck="false" aria-describedby="wiki-project-help">
                  <p class="wiki-meta" id="wiki-project-help" data-copy="projectHint"></p>
                  <p class="field-error" data-error="add-project" role="alert" hidden></p>
                </div>
                <button type="submit" class="btn">${icon('plus', 16)}<span data-copy="addProject"></span></button>
              </form>
            </div>
          </details>
        </nav>
        <section class="wiki-paper" id="wiki-paper" aria-labelledby="h-wiki">
          <section class="wiki-stream" id="wiki-stream" aria-labelledby="wiki-stream-title" hidden>
            <header class="wiki-stream-head">
              <div class="wiki-stream-title">
                <h2 id="wiki-stream-title"></h2>
                <p class="wiki-meta" id="wiki-stream-status" role="status"></p>
              </div>
              <div class="wiki-actions">
                <label class="vh" for="wiki-engine" data-copy="engine"></label>
                <select id="wiki-engine" class="wiki-engine" hidden></select>
                <button type="button" class="btn" data-wiki-act="stop" id="wiki-stop">${icon('pause', 16)}<span data-copy="stop"></span></button>
                <button type="button" class="icon-btn" data-wiki-act="close-stream" id="wiki-stream-close">${icon('x', 18)}</button>
              </div>
            </header>
            <form class="wiki-ask-form" id="wiki-ask-form" data-wiki-form="ask" novalidate hidden>
              <div class="field">
                <label for="wiki-question" data-copy="question"></label>
                <textarea id="wiki-question" name="question" rows="2" maxlength="4000" aria-describedby="wiki-question-help"></textarea>
                <p class="wiki-meta" id="wiki-question-help"></p>
              </div>
              <button type="submit" class="btn">${icon('send', 16)}<span data-copy="send"></span></button>
            </form>
            <ol class="wiki-steps" id="wiki-steps"></ol>
            <div class="doc wiki-stream-doc" id="wiki-stream-doc"></div>
            <div class="wiki-touched" id="wiki-touched"></div>
          </section>
          <div class="wiki-body" id="wiki-body"></div>
          <div class="wiki-editor" id="wiki-editor" data-mode="write" hidden>
            <div class="wiki-conflict" id="wiki-conflict" role="alert" hidden>
              <p><span aria-hidden="true">${icon('alert', 16)}</span><span data-copy="conflict"></span></p>
              <div class="wiki-actions">
                <button type="button" class="btn" data-wiki-act="copy-draft">${icon('copy', 16)}<span data-copy="copyDraft"></span></button>
                <button type="button" class="btn" data-wiki-act="reload">${icon('rotate', 16)}<span data-copy="reload"></span></button>
              </div>
            </div>
            <div class="wiki-editor-bar">
              <div class="seg wiki-mode" id="wiki-mode" role="group">
                ${['write', 'split', 'preview'].map(mode => `<button type="button" class="seg-btn" data-mode="${mode}" aria-pressed="false" data-copy="${mode}"></button>`).join('')}
              </div>
              <span class="wiki-editor-meta">
                <span class="wiki-path" id="wiki-editor-path"></span>
                <span class="wiki-dirty-dot" id="wiki-editor-dirty" hidden></span>
              </span>
              <div class="wiki-actions">
                <button type="button" class="btn btn-quiet" data-wiki-act="promote">${icon('up', 16)}<span data-copy="promote"></span></button>
                <button type="button" class="btn btn-quiet" data-wiki-act="cancel-edit" data-copy="cancel"></button>
                <button type="button" class="btn btn-primary" data-wiki-act="save" id="wiki-save"></button>
              </div>
            </div>
            <div class="wiki-editor-panes">
              <div class="wiki-editor-source">
                <label class="vh" for="wiki-source" data-copy="editorLabel"></label>
                <textarea id="wiki-source" class="wiki-source" spellcheck="false" autocomplete="off"></textarea>
              </div>
              <div class="doc wiki-doc wiki-editor-preview" id="wiki-editor-preview"></div>
            </div>
          </div>
          <footer class="wiki-links" id="wiki-links" hidden></footer>
        </section>
      </div>
      <dialog class="sheet wiki-dialog" id="wiki-new" aria-labelledby="wiki-new-title">
        <form method="dialog" class="wiki-dialog-form" data-wiki-form="create" novalidate>
          <header class="wiki-dialog-head">
            <h2 id="wiki-new-title" data-copy="newTitle"></h2>
            <button type="button" class="icon-btn" data-wiki-act="close-dialog" id="wiki-new-close">${icon('x', 18)}</button>
          </header>
          <fieldset class="wiki-templates">
            <legend data-copy="template"></legend>
            ${TEMPLATES.map(([id, key], index) => `<label class="wiki-template"><input type="radio" name="template" value="${id}"${index ? '' : ' checked'}><span data-copy="${key}"></span></label>`).join('')}
          </fieldset>
          <div class="wiki-dialog-grid">
            <div class="field"><label for="wiki-new-shelf" data-copy="shelf"></label><input id="wiki-new-shelf" name="shelf" list="wiki-shelves" maxlength="80" autocomplete="off" spellcheck="false"><datalist id="wiki-shelves"></datalist></div>
            <div class="field"><label for="wiki-new-name" data-copy="pageTitle"></label><input id="wiki-new-name" name="title" maxlength="160" autocomplete="off" required></div>
            <div class="field"><label for="wiki-new-slug" data-copy="slug"></label><input id="wiki-new-slug" name="slug" maxlength="80" autocomplete="off" spellcheck="false" aria-describedby="wiki-new-slug-help" required><p class="wiki-meta" id="wiki-new-slug-help" data-copy="slugHint"></p></div>
            <div class="field"><label for="wiki-new-summary" data-copy="summary"></label><input id="wiki-new-summary" name="summary" maxlength="240" autocomplete="off"></div>
            <div class="field"><label for="wiki-new-tags" data-copy="tags"></label><input id="wiki-new-tags" name="tags" maxlength="240" autocomplete="off"></div>
          </div>
          <label class="wiki-check"><input type="checkbox" name="openEditor" checked><span data-copy="openEditor"></span></label>
          <p class="field-error" data-error="create" role="alert" hidden></p>
          <footer class="wiki-dialog-foot">
            <button type="button" class="btn btn-quiet" data-wiki-act="close-dialog" data-copy="cancel"></button>
            <button type="submit" class="btn btn-primary" id="wiki-create"></button>
          </footer>
        </form>
      </dialog>
      <dialog class="sheet sheet-sm wiki-dialog" id="wiki-promote" aria-labelledby="wiki-promote-title">
        <form method="dialog" class="wiki-dialog-form" data-wiki-form="promote" novalidate>
          <header class="wiki-dialog-head">
            <h2 id="wiki-promote-title" data-copy="promote"></h2>
            <button type="button" class="icon-btn" data-wiki-act="close-dialog" id="wiki-promote-close">${icon('x', 18)}</button>
          </header>
          <p class="wiki-meta" data-copy="coreHint"></p>
          <div class="field"><label for="wiki-promote-text" data-copy="coreText"></label><textarea id="wiki-promote-text" name="text" rows="2" maxlength="400" required></textarea></div>
          <input type="hidden" name="path" id="wiki-promote-path">
          <p class="field-error" data-error="promote" role="alert" hidden></p>
          <footer class="wiki-dialog-foot">
            <button type="button" class="btn btn-quiet" data-wiki-act="close-dialog" data-copy="cancel"></button>
            <button type="submit" class="btn btn-primary" data-copy="coreSubmit"></button>
          </footer>
        </form>
      </dialog>`;

    panel.addEventListener('click', onClick);
    panel.addEventListener('change', onChange);
    panel.addEventListener('input', onInput);
    panel.addEventListener('submit', onSubmit);
    panel.addEventListener('keydown', onKeydown);
  }

  function applyLanguage() {
    for (const element of panel.querySelectorAll('[data-copy]')) element.textContent = tr(element.dataset.copy);
    $('q').placeholder = tr('searchHint');
    $('filter').setAttribute('aria-label', tr('filter'));
    $('mode').setAttribute('aria-label', tr('editorMode'));
    $('rail').setAttribute('aria-label', tr('title'));
    for (const id of ['stream-close', 'new-close', 'promote-close']) $(id).setAttribute('aria-label', tr('close'));
    $('question-help').textContent = tr('questionHint');
  }

  /* ───────── data ───────── */
  async function refresh({ project, silent = false } = {}) {
    const target = project ?? state.project;
    state.loading = true;
    if (!silent) paint();
    try {
      const data = await api(`/api/wiki${target ? `?project=${encodeURIComponent(target)}` : ''}`);
      state.projects = Array.isArray(data.projects) ? data.projects : [];
      state.config = data.config && typeof data.config === 'object' ? data.config : {};
      state.engines = Array.isArray(data.engines) ? data.engines : [];
      state.lastRun = data.lastRun || null;
      state.active = data.active || null;
      state.project = str(state.active?.projectPath) || target || '';
      state.error = '';
    } catch (error) {
      state.error = error?.message || String(error);
    } finally {
      state.loading = false;
      state.loaded = true;
    }
    if (state.view === 'page' && state.pagePath && !state.editing && state.active?.hasWiki) await loadPage(state.pagePath, { quiet: true });
    else paint();
  }

  async function loadPage(path, { quiet = false, edit = false } = {}) {
    state.view = 'page';
    state.pagePath = path;
    state.pageError = '';
    if (!quiet) { state.pageLoading = true; state.page = null; paint(); }
    try {
      const data = await post({ op: 'page', project: state.project, path });
      state.page = data.page || null;
      if (!state.page) throw new Error('empty');
    } catch (error) {
      state.page = null;
      state.pageError = error?.message || String(error);
    } finally {
      state.pageLoading = false;
    }
    if (edit && state.page) startEdit();
    paint();
    if (!quiet) {
      panel.querySelector('#wiki-page-title')?.focus({ preventScroll: true });
      $('paper').scrollIntoView?.({ block: 'start' });
    }
  }

  function goOverview() {
    if (!confirmLeave()) return;
    stopEdit();
    state.view = 'overview';
    state.page = null;
    state.pagePath = '';
    paint();
  }

  function openPath(path) {
    if (!path || !confirmLeave()) return;
    stopEdit();
    void loadPage(path);
  }

  async function action(name, body, done) {
    if (state.busy) return;
    state.busy = name;
    paint();
    try {
      const data = await post({ project: state.project, ...body });
      state.busy = '';
      await done?.(data);
    } catch (error) {
      state.busy = '';
      fail(error);
      paint();
    }
  }

  async function runSearch() {
    const query = str($('q').value);
    state.query = query;
    if (!query) { state.results = null; paint(); return; }
    state.searching = true;
    paint();
    try {
      const data = await post({ op: 'search', project: state.project, query });
      const hits = Array.isArray(data.hits) ? data.hits : Array.isArray(data.results) ? data.results : [];
      if (state.query === query) state.results = hits;
    } catch (error) {
      state.results = [];
      fail(error);
    } finally {
      state.searching = false;
      paint();
    }
  }

  /* ───────── editor ───────── */
  function startEdit() {
    if (!state.page) return;
    state.editing = true;
    state.conflict = false;
    state.draft = String(state.page.markdown ?? '');
    $('source').value = state.draft;
    paintPreview();
  }

  function stopEdit() {
    state.editing = false;
    state.conflict = false;
    state.draft = '';
    clearTimeout(previewTimer);
  }

  function paintPreview() {
    const host = $('editor-preview');
    if (state.editMode === 'write') { host.replaceChildren(); return; }
    host.innerHTML = md(stripFrontmatter(state.draft), state.pagePath);
    addCopyButtons?.(host, copyOpts);
  }

  async function save() {
    if (!state.page || state.busy) return;
    state.busy = 'save';
    paint();
    try {
      const res = await fetch('/api/wiki', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(authToken?.() ? { 'X-Todo-Token': authToken() } : {}) },
        body: JSON.stringify({ op: 'save', project: state.project, path: state.pagePath, markdown: state.draft, expectedSha: state.page.sha }),
      });
      const text = await res.text();
      let data = {};
      try { data = text ? JSON.parse(text) : {}; } catch { data = { error: text }; }
      if (res.status === 409) {
        state.conflict = true;
        state.busy = '';
        paint();
        $('conflict').focus?.();
        return;
      }
      if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
      state.busy = '';
      stopEdit();
      if (data.page) state.page = data.page;
      toast?.(tr('saved'));
      await refresh({ silent: true });
    } catch (error) {
      state.busy = '';
      fail(error);
      paint();
    }
  }

  async function copyDraft() {
    let ok = false;
    try {
      if (copyText) ok = (await copyText(state.draft)) !== false;
      else { await navigator.clipboard.writeText(state.draft); ok = true; }
    } catch { ok = false; }
    toast?.(tr(ok ? 'copied' : 'copyFailed'));
  }

  /* ───────── streaming (sync / ask) ───────── */
  function openStream(kind) {
    if (streaming()) return;
    state.stream = { kind, status: kind === 'ask' ? 'idle' : 'running', steps: [], text: '', tokens: 0, touched: [], error: '', controller: null };
    paint();
    paintStream();
    if (kind === 'ask') $('question').focus();
  }

  async function runStream(body) {
    const stream = state.stream;
    const controller = new AbortController();
    Object.assign(stream, { status: 'running', steps: [], text: '', tokens: 0, touched: [], error: '', controller });
    const engine = $('engine').value || undefined;
    paint();
    paintStream();
    try {
      const res = await fetch('/api/wiki', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(authToken?.() ? { 'X-Todo-Token': authToken() } : {}) },
        body: JSON.stringify({ project: state.project, engine, lang: state.lang, ...body }),
        signal: controller.signal,
      });
      if (!res.ok || !res.body) {
        const text = await res.text().catch(() => '');
        let message = text;
        try { message = JSON.parse(text).error || text; } catch { /* plain text */ }
        throw new Error(message || `HTTP ${res.status}`);
      }
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      for (;;) {
        const { value, done } = await reader.read();
        buffer += decoder.decode(value || new Uint8Array(), { stream: !done });
        const lines = buffer.split('\n');
        buffer = done ? '' : lines.pop();
        for (const line of lines) if (line.trim()) handleEvent(stream, line);
        if (done) break;
      }
      if (stream.status === 'running') stream.status = 'done';
    } catch (error) {
      if (controller.signal.aborted) stream.status = 'stopped';
      else { stream.status = 'error'; stream.error = error?.message || String(error); }
    }
    stream.controller = null;
    paint();
    paintStream();
    if (stream.status === 'done' || stream.touched.length) {
      await refresh({ silent: true });
    }
  }

  function handleEvent(stream, line) {
    let event;
    try { event = JSON.parse(line); } catch { return; }
    if (!event || typeof event !== 'object') return;
    const type = str(event.type || event.event || event.kind);
    const donePayload = event.done && typeof event.done === 'object' ? event.done : null;
    const touched = [].concat(
      event.touched || [], event.touchedFiles || [], event.pages || [],
      donePayload?.touchedFiles || [], donePayload?.touched || [],
      type === 'touched' || type === 'page' ? event.path || [] : [],
    );
    for (const entry of touched) {
      const path = str(entry?.path || entry);
      if (path && !stream.touched.includes(path)) stream.touched.push(path);
    }
    const tokenVal = event.tokens ?? event.loadedTokens ?? event.tokensLoaded ?? event.contextTokens ?? donePayload?.tokensLoaded ?? donePayload?.tokens;
    if (Number.isFinite(Number(tokenVal))) {
      stream.tokens = Number(tokenVal);
    }
    const step = str(event.step || event.label || event.message || event.status);
    if (step && (type === 'step' || type === 'progress' || type === 'status' || type === 'context' || !type)) {
      if (stream.steps.at(-1) !== step) stream.steps.push(step);
      if (stream.steps.length > 40) stream.steps.shift();
    }
    const chunk = event.delta ?? event.chunk ?? (type === 'text' || type === 'delta' ? event.text : undefined);
    if (typeof chunk === 'string') stream.text += chunk;
    if (donePayload || type === 'done' || type === 'result' || type === 'end') {
      const finalText = donePayload?.text ?? donePayload?.answer ?? event.text ?? event.answer;
      if (typeof finalText === 'string' && finalText.length >= stream.text.length) stream.text = finalText;
      stream.status = 'done';
    }
    if (event.error || type === 'error') {
      stream.status = 'error';
      const errObj = event.error;
      stream.error = str(typeof errObj === 'object' && errObj ? (errObj.detail || errObj.message || errObj.code) : (errObj || event.message)) || tr('failed');
    }
    if (!streamFrame) streamFrame = requestAnimationFrame(() => { streamFrame = 0; paintStream(); });
  }

  function paintStream() {
    const stream = state.stream;
    const box = $('stream');
    box.hidden = !stream;
    if (!stream) return;
    const running = stream.status === 'running';
    $('stream-title').textContent = tr(stream.kind === 'ask' ? 'streamAsk' : 'streamUpdate');
    const words = { idle: '', running: tr('running'), done: tr('done'), stopped: tr('stopped'), error: tr('failed') };
    const tokens = stream.tokens ? ` · ${tr('loaded', { n: fmtTokens(stream.tokens), max: LOAD_BUDGET.toLocaleString(state.lang) })}` : '';
    const status = $('stream-status');
    status.textContent = `${words[stream.status] || ''}${tokens}`.replace(/^ · /, '');
    status.dataset.tone = stream.status === 'error' ? 'risk' : stream.tokens > LOAD_BUDGET ? 'risk' : stream.status === 'done' ? 'live' : 'mute';
    $('stop').hidden = !running;
    const form = $('ask-form');
    form.hidden = stream.kind !== 'ask' || running;
    form.querySelector('button[type="submit"]').disabled = running;
    $('question-help').textContent = `${tr('questionHint')} ${state.view === 'page' && state.pagePath ? tr('askAbout', { page: state.page?.title || state.pagePath }) : tr('askAll')}`;
    const engineSelect = $('engine');
    const engines = state.engines.map(engine => ({ id: str(engine?.id || engine?.name || engine), label: str(engine?.label || engine?.name || engine?.id || engine) })).filter(engine => engine.id);
    const signature = JSON.stringify(engines);
    if (engineSelect.dataset.signature !== signature) {
      engineSelect.replaceChildren(...engines.map(engine => new Option(engine.label, engine.id)));
      engineSelect.dataset.signature = signature;
      if (state.config.engine) engineSelect.value = state.config.engine;
    }
    engineSelect.hidden = engines.length < 2;
    engineSelect.disabled = running;
    $('steps').innerHTML = stream.steps.map((step, index) => {
      const live = running && index === stream.steps.length - 1;
      return `<li${live ? ' aria-current="step"' : ''}><span class="wiki-step-dot${live ? ' is-live' : ''}" aria-hidden="true"></span>${h(step)}</li>`;
    }).join('');
    const doc = $('stream-doc');
    doc.innerHTML = stream.text ? md(stream.text, state.pagePath) : '';
    if (!running) addCopyButtons?.(doc, copyOpts);
    const error = stream.error ? `<p class="field-error">${h(stream.error)}</p><p class="wiki-meta">${h(tr('streamError'))}</p>` : '';
    $('touched').innerHTML = `${error}${stream.touched.length ? `<h3 class="wiki-subhead">${h(tr('touched'))}</h3><ul class="wiki-chips">${stream.touched.map(path => `<li><button type="button" class="wiki-chip" data-wiki-open="${h(path)}">${h(pageTitle(path))}</button></li>`).join('')}</ul>` : ''}`;
  }

  /* ───────── paint ───────── */
  function paint() {
    if (!state.lang) return;
    const focusId = panel.contains(document.activeElement) ? document.activeElement.id : '';
    paintHeading();
    paintRail();
    paintBody();
    paintEditor();
    paintLinks();
    if (focusId && document.activeElement !== panel.querySelector(`#${CSS.escape(focusId)}`)) {
      panel.querySelector(`#${CSS.escape(focusId)}`)?.focus({ preventScroll: true });
    }
  }

  function paintHeading() {
    const active = state.active;
    const stats = active?.stats || {};
    const issues = num(active?.lint?.counts?.total ?? active?.lint?.issues?.length);
    const summary = active?.hasWiki ? tr('health', {
      pages: num(stats.pageCount), core: num(stats.coreLines ?? active?.core?.length), issues, tokens: fmtTokens(stats.estAvgLoadTokens ?? stats.estCoreTokens),
    }) : tr('sub');
    const options = state.projects.map(project => {
      const path = projectPathOf(project);
      return `<option value="${h(path)}"${path === state.project ? ' selected' : ''}>${h(projectName(project))}</option>`;
    }).join('');
    const ready = Boolean(active?.hasWiki);
    const busy = Boolean(state.busy) || streaming();
    const off = cond => cond ? ' disabled' : '';
    const actions = `
      <label class="vh" for="wiki-project">${h(tr('project'))}</label>
      <select id="wiki-project" class="wiki-project"${off(!state.projects.length || busy)}>${options || `<option value="">${h(tr('noProject'))}</option>`}</select>
      <span class="wiki-head-sep" aria-hidden="true"></span>
      <button type="button" class="btn btn-quiet" data-wiki-act="new"${off(!ready || busy)}>${icon('plus', 16)}<span>${h(tr('newPage'))}</span></button>
      <button type="button" class="btn btn-quiet" data-wiki-act="reindex"${off(!ready || busy)}>${icon('rotate', 16)}<span>${h(tr('reindex'))}</span></button>
      <button type="button" class="btn btn-quiet" data-wiki-act="ask"${off(!ready || busy)}>${icon('comment', 16)}<span>${h(tr('ask'))}</span></button>
      <button type="button" class="btn btn-primary" data-wiki-act="update"${off(!ready || busy)}>${icon('sparkles', 16)}<span>${h(tr(streaming() && state.stream.kind === 'sync' ? 'updating' : 'update'))}</span></button>`;
    $('heading').innerHTML = viewHead('wiki', tr('title'), summary, actions);
  }

  function visiblePages() {
    const corePaths = new Set((state.active?.core || []).map(rule => rule.resolvedPath).filter(Boolean));
    const needle = state.query.toLowerCase();
    return allPages().filter(page => {
      if (state.filter === 'core' && !(corePaths.has(page.path) || layerGroup(page.layer) === 'catalog')) return false;
      if (state.filter === 'attention' && !(num(page.issueCount) > 0 || num(page.unconfirmed) > 0 || page.moved || ['warn', 'risk'].includes(statusTone(page.status)))) return false;
      if (!needle) return true;
      return [page.title, page.path, page.summary, ...(page.tags || [])].some(value => str(value).toLowerCase().includes(needle));
    });
  }

  function pageRow(page) {
    const current = state.view === 'page' && state.pagePath === page.path;
    const tone = statusTone(page.status);
    const status = str(page.status);
    const showStatus = status && status.toLowerCase() !== 'active' && !page.template;
    const issues = num(page.issueCount);
    const meta = showStatus || issues
      ? `<span class="wiki-row-meta">${showStatus ? `<span class="wiki-status" data-tone="${tone}"><span class="wiki-dot" aria-hidden="true"></span>${h(status)}</span>` : ''}${issues ? `<span class="wiki-status" data-tone="risk">${icon('alert', 14)}${issues}</span>` : ''}</span>`
      : '';
    return `<li><button type="button" class="wiki-row" data-wiki-open="${h(page.path)}"${current ? ' aria-current="page"' : ''}>
      <span class="wiki-row-top"><span class="wiki-row-title">${h(page.title || page.path)}</span><span class="wiki-tok">${fmtTokens(page.estTokens)}</span></span>${meta}
    </button></li>`;
  }

  function paintRail() {
    const ready = Boolean(state.active?.hasWiki);
    for (const button of $('filter').querySelectorAll('[data-filter]')) button.setAttribute('aria-pressed', String(button.dataset.filter === state.filter));
    $('q').disabled = !ready;
    $('filter').hidden = !ready;
    $('lint-fold').hidden = !ready;
    $('dream-fold').hidden = !ready;
    const tree = $('tree');
    if (!ready) tree.innerHTML = '';
    else if (state.searching) tree.innerHTML = `<p class="wiki-meta" role="status">${h(tr('searching'))}</p>`;
    else if (state.results) {
      tree.innerHTML = `<div class="wiki-tree-head"><h2 class="wiki-subhead">${h(tr('searchResults'))}</h2><button type="button" class="btn btn-quiet" data-wiki-act="clear-search">${h(tr('clearSearch'))}</button></div>
        ${state.results.length ? `<ul class="wiki-rows">${state.results.map(result => `<li><button type="button" class="wiki-row" data-wiki-open="${h(result.path)}"><span class="wiki-row-title">${h(result.title || result.path)}</span>${result.snippet ? `<span class="wiki-row-snippet">${h(result.snippet)}</span>` : ''}</button></li>`).join('')}</ul>` : `<p class="wiki-meta">${h(tr('noResults'))}</p>`}`;
    } else {
      const pages = visiblePages();
      const groups = { catalog: [], impact: [], shelves: [], templates: [] };
      for (const shelf of state.active.shelves || []) {
        const id = str(shelf.id || shelf.name);
        const name = str(shelf.name || shelf.id);
        const paths = new Set((shelf.pages || []).map(item => item.path));
        const rows = pages.filter(page => paths.has(page.path));
        if (!rows.length) continue;
        if (id === '_templates' || rows.every(r => r.template)) { groups.templates.push({ name, rows }); continue; }
        groups[layerGroup(shelf.layer ?? rows[0].layer)].push({ name, rows });
      }
      const open = tree.dataset.open ? JSON.parse(tree.dataset.open) : { catalog: true, impact: true, shelves: true, templates: false };
      const shelfOpen = tree.dataset.shelves ? JSON.parse(tree.dataset.shelves) : {};
      const l3Total = groups.shelves.reduce((sum, g) => sum + g.rows.length, 0);
      const isShelfOpen = (group, idx) => {
        if (group.name in shelfOpen) return Boolean(shelfOpen[group.name]);
        if (state.query || l3Total <= 24) return true;
        if (state.view === 'page' && group.rows.some(r => r.path === state.pagePath)) return true;
        return idx === 0;
      };
      const renderGroup = ([id, key]) => {
        const list = groups[id];
        const total = list.reduce((sum, g) => sum + g.rows.length, 0);
        const defaultOpen = id === 'templates' ? false : true;
        const inner = id === 'shelves'
          ? list.map((group, idx) => `<details class="wiki-shelf-group" data-shelf="${h(group.name)}"${isShelfOpen(group, idx) ? ' open' : ''}>
              <summary><span>${h(group.name)}</span><span class="wiki-count">${group.rows.length}</span></summary>
              <ul class="wiki-rows">${group.rows.map(pageRow).join('')}</ul>
            </details>`).join('')
          : list.map(group => `${list.length > 1 ? `<h3 class="wiki-shelf">${h(group.name)}</h3>` : ''}<ul class="wiki-rows">${group.rows.map(pageRow).join('')}</ul>`).join('');
        return `<details class="wiki-group" data-group="${id}"${(open[id] ?? defaultOpen) ? ' open' : ''}>
          <summary><span>${h(tr(key))}</span><span class="wiki-count">${total}</span></summary>
          ${inner}
        </details>`;
      };
      const html = [['catalog', 'layerCatalog'], ['impact', 'layerImpact'], ['shelves', 'layerShelves'], ['templates', 'layerTemplates']]
        .filter(([id]) => groups[id].length)
        .map(renderGroup).join('');
      tree.innerHTML = `<button type="button" class="wiki-row wiki-row-home" data-wiki-act="overview"${state.view === 'overview' ? ' aria-current="page"' : ''}>${icon('board', 16)}<span class="wiki-row-title">${h(tr('overview'))}</span></button>${html || `<p class="wiki-meta">${h(tr('noPages'))}</p>`}`;
    }
    paintLint();
    paintDream();
    paintProjects();
  }

  function paintLint() {
    const lint = state.active?.lint;
    if (!lint) return;
    const issues = Array.isArray(lint.issues) ? lint.issues : [];
    $('lint-meta').textContent = `${lint.score ?? '–'} · ${issues.length}`;
    $('lint').innerHTML = `<div class="wiki-fold-body">
      <p class="wiki-lint-score"><strong>${h(tr('lintScore', { score: lint.score ?? '–' }))}</strong> <span class="wiki-status" data-tone="${lint.passedWalkTest ? 'live' : 'risk'}"><span class="wiki-dot" aria-hidden="true"></span>${h(tr(lint.passedWalkTest ? 'walkPass' : 'walkFail'))}</span></p>
      ${issues.length ? `<ul class="wiki-issues">${issues.slice(0, 60).map(issueItem).join('')}</ul>` : `<p class="wiki-meta">${h(tr('noIssues'))}</p>`}
    </div>`;
  }

  function issueItem(issue) {
    const path = str(issue?.path || issue?.page || issue?.file);
    const message = str(issue?.message || issue?.text || issue?.rule || issue?.code || issue);
    const tone = /^(error|high|fail)/i.test(str(issue?.severity || issue?.level)) ? 'risk' : 'warn';
    const body = `<span class="wiki-status" data-tone="${tone}"><span class="wiki-dot" aria-hidden="true"></span>${h(str(issue?.rule || issue?.code || issue?.severity) || tr('status'))}</span><span>${h(message)}</span>${path ? `<span class="wiki-row-snippet">${h(path)}</span>` : ''}`;
    return `<li>${path ? `<button type="button" class="wiki-issue" data-wiki-open="${h(path)}">${body}</button>` : `<div class="wiki-issue">${body}</div>`}</li>`;
  }

  function paintDream() {
    const dream = state.active?.dream;
    if (!dream) return;
    const schedule = str(state.config?.autoSync?.schedule || state.config?.schedule) || 'manual';
    $('schedule').value = SCHEDULES.some(([id]) => id === schedule) ? schedule : 'manual';
    $('schedule').disabled = Boolean(state.busy);
    $('dream-meta').innerHTML = `<span class="dream-state" data-due="${dream.due ? 'true' : 'false'}">${h(tr(dream.due ? 'dreamDue' : 'dreamFresh'))}</span>`;
    const log = (Array.isArray(dream.recentLog) ? dream.recentLog : str(dream.recentLog).split('\n')).map(str).filter(Boolean).slice(-8).reverse();
    $('dream').innerHTML = `
      <p class="wiki-meta">${[dream.reason && h(dream.reason), num(dream.closesSince) ? h(tr('dreamSince', { n: num(dream.closesSince) })) : '', dream.lastAt ? h(tr('lastAt', { at: dream.lastAt })) : ''].filter(Boolean).join(' · ')}</p>
      ${log.length ? `<ol class="wiki-log">${log.map(line => `<li>${h(line)}</li>`).join('')}</ol>` : `<p class="wiki-meta">${h(tr('noLog'))}</p>`}`;
  }

  function paintProjects() {
    $('projects-meta').textContent = String(state.projects.length);
    $('project-list').innerHTML = state.projects.length ? state.projects.map(project => {
      const path = projectPathOf(project);
      const name = projectName(project);
      return `<li><span class="wiki-project-name"><span>${h(name)}</span><span class="wiki-row-snippet">${h(path)}</span></span><button type="button" class="icon-btn" data-wiki-remove="${h(path)}" aria-label="${h(tr('removeProject', { name }))}" title="${h(tr('removeProject', { name }))}"${state.busy ? ' disabled' : ''}>${icon('trash', 16)}</button></li>`;
    }).join('') : `<li class="wiki-meta">${h(tr('noProjects'))}</li>`;
  }

  function skeleton(label) {
    return `<div class="wiki-skeleton" role="status"><span class="vh">${h(label)}</span><span class="wiki-skel-bar wiki-skel-title"></span><span class="wiki-skel-bar wiki-skel-sub"></span><span class="wiki-skel-bar"></span><span class="wiki-skel-bar wiki-skel-short"></span></div>`;
  }

  function paintBody() {
    const body = $('body');
    body.hidden = state.editing;
    if (state.editing) return;
    if (!state.loaded || (state.loading && !state.active)) { body.innerHTML = skeleton(tr('loading')); return; }
    if (state.error && !state.active) {
      body.innerHTML = `<div class="wiki-empty"><p class="field-error" role="alert">${h(tr('loadError'))} (${h(state.error)})</p><button type="button" class="btn" data-wiki-act="refresh">${icon('rotate', 16)}<span>${h(tr('retry'))}</span></button></div>`;
      return;
    }
    if (!state.projects.length && !state.active) {
      body.innerHTML = `<div class="wiki-empty">
        <h2 class="wiki-title">${h(tr('emptyTitle'))}</h2>
        <p class="wiki-lede">${h(tr('emptyText'))}</p>
        <form class="wiki-add-project wiki-first-project" data-wiki-form="add-project" novalidate>
          <div class="field">
            <label for="wiki-first-path">${h(tr('projectPath'))}</label>
            <input id="wiki-first-path" name="path" type="text" maxlength="4096" autocomplete="off" spellcheck="false" placeholder="~/code/example">
            <p class="field-error" data-error="add-project" role="alert" hidden></p>
          </div>
          <button type="submit" class="btn btn-primary"${state.busy ? ' disabled' : ''}>${icon('plus', 16)}<span>${h(tr('addProject'))}</span></button>
        </form>
      </div>`;
      return;
    }
    if (!state.active?.hasWiki) {
      body.innerHTML = `<div class="wiki-empty">
        <h2 class="wiki-title">${h(tr('noWikiTitle'))}</h2>
        <p class="wiki-lede">${h(tr('noWikiText'))}</p>
        ${state.active?.projectPath ? `<p class="wiki-meta wiki-path">${h(state.active.projectPath)}</p>` : ''}
        <button type="button" class="btn btn-primary" data-wiki-act="scaffold"${state.busy ? ' disabled' : ''}>${icon('sparkles', 16)}<span>${h(tr(state.busy === 'scaffold' ? 'scaffolding' : 'scaffold'))}</span></button>
      </div>`;
      return;
    }
    if (state.view === 'page') { paintPage(body); return; }
    paintOverview(body);
  }

  function paintOverview(body) {
    const active = state.active;
    const core = Array.isArray(active.core) ? active.core : [];
    const pages = allPages();
    const lint = active.lint || {};
    const dream = active.dream || {};
    body.innerHTML = `
      <div class="wiki-overview-bar">
        <span class="wiki-status" data-tone="${lint.passedWalkTest ? 'live' : 'risk'}"><span class="wiki-dot" aria-hidden="true"></span>${h(tr(lint.passedWalkTest ? 'walkPass' : 'walkFail'))} · ${h(tr('lintScore', { score: lint.score ?? '–' }))}</span>
        <span class="dream-state" data-due="${dream.due ? 'true' : 'false'}">${h(tr(dream.due ? 'dreamDue' : 'dreamFresh'))}</span>
        ${active.projectPath ? `<span class="wiki-meta wiki-path wiki-overview-path">${h(active.projectPath)}</span>` : ''}
      </div>
      ${budgetStrip(active)}
      <section class="wiki-section" aria-labelledby="wiki-core-title">
        <div class="wiki-section-head">
          <div>
            <h2 class="wiki-title" id="wiki-core-title">${h(tr('coreTitle'))}</h2>
            <p class="wiki-meta">${h(tr('coreHint'))}</p>
          </div>
        </div>
        ${core.length ? `<ol class="wiki-core">${core.map(rule => `<li>
          <span class="wiki-core-text">${formatInline(rule.text || rule.raw, h)}</span>
          ${rule.resolvedPath || rule.link ? rule.exists !== false && rule.resolvedPath
            ? `<button type="button" class="wiki-core-proof" data-wiki-open="${h(rule.resolvedPath)}">${h(rule.linkLabel || pageTitle(rule.resolvedPath))}<span aria-hidden="true"> →</span></button>`
            : `<span class="wiki-broken">${icon('alert', 14)}${h(rule.linkLabel || rule.link)} · ${h(tr('brokenLink'))}</span>` : ''}
        </li>`).join('')}</ol>` : `<p class="wiki-meta">${h(tr('noCore'))}</p>`}
        <details class="wiki-disclosure">
          <summary>${icon('plus', 16)}<span>${h(tr('addCore'))}</span></summary>
          <form class="wiki-core-form" data-wiki-form="promote" novalidate>
            <div class="field"><label for="wiki-core-text">${h(tr('coreText'))}</label><input id="wiki-core-text" name="text" maxlength="400" autocomplete="off" required></div>
            <div class="field"><label for="wiki-core-path">${h(tr('coreLink'))}</label><select id="wiki-core-path" name="path"><option value="">${h(tr('coreNone'))}</option>${pages.map(page => `<option value="${h(page.path)}">${h(page.title || page.path)}</option>`).join('')}</select></div>
            <p class="field-error" data-error="promote" role="alert" hidden></p>
            <button type="submit" class="btn"${state.busy ? ' disabled' : ''}>${h(tr('coreSubmit'))}</button>
          </form>
        </details>
      </section>
      ${linkMap(active, pages)}`;
  }

  function meter(label, value, max, display) {
    const level = budgetLevel(value, max);
    const pct = max ? Math.min(100, Math.round((value / max) * 100)) : 0;
    const tone = level === 'over' ? 'risk' : level === 'near' ? 'warn' : 'live';
    return `<li class="wiki-meter">
      <span class="wiki-meter-label">${h(label)}</span>
      <span class="wiki-meter-value">${h(display)}</span>
      <svg class="wiki-bar" data-tone="${tone}" viewBox="0 0 100 4" preserveAspectRatio="none" aria-hidden="true" focusable="false"><rect class="wiki-bar-track" width="100" height="4" rx="2"/><rect class="wiki-bar-fill" width="${pct}" height="4" rx="2"/></svg>
      <span class="wiki-status" data-tone="${tone}"><span class="wiki-dot" aria-hidden="true"></span>${h(tr(level === 'ok' ? 'within' : level))}</span>
    </li>`;
  }

  function budgetStrip(active) {
    const stats = active.stats || {};
    const budgets = active.budgets || {};
    const kb = bytes => Math.round((num(bytes) / 1024) * 10) / 10;
    const loadMax = num(budgets.loadTokens) || LOAD_BUDGET;
    const load = num(stats.estAvgLoadTokens ?? stats.estCoreTokens);
    return `<section class="wiki-section" aria-labelledby="wiki-budget-title">
      <h2 class="wiki-title" id="wiki-budget-title">${h(tr('budgetTitle'))}</h2>
      <ul class="wiki-budget">
        ${meter(tr('bCore'), num(stats.coreLines), num(budgets.coreLines) || 25, `${num(stats.coreLines)} / ${num(budgets.coreLines) || 25}`)}
        ${meter(tr('bTop'), kb(stats.topBytes), num(budgets.topKb), `${kb(stats.topBytes)} / ${num(budgets.topKb) || '–'} KB`)}
        ${meter(tr('bTotal'), kb(stats.totalBytes), num(budgets.totalKb), `${kb(stats.totalBytes)} / ${num(budgets.totalKb) || '–'} KB`)}
        ${meter(tr('bLoad'), load, loadMax, `~${fmtTokens(load)} / ${fmtTokens(loadMax)} ${tr('tok')}`)}
      </ul>
    </section>`;
  }

  function graphOf(active, pages) {
    const nodes = new Map();
    for (const page of pages) nodes.set(page.path, { id: page.path, title: page.title || page.path, shelf: page.shelf, in: 0, out: 0 });
    for (const node of active.graph?.nodes || []) {
      const id = str(node?.id || node?.path);
      if (id && !nodes.has(id)) nodes.set(id, { id, title: str(node.title) || id, shelf: str(node.shelf), in: 0, out: 0 });
    }
    const edges = [];
    for (const edge of active.graph?.edges || []) {
      const from = str(edge?.from || edge?.source), to = str(edge?.to || edge?.target);
      if (!nodes.has(from) || !nodes.has(to) || from === to) continue;
      edges.push([from, to]);
      nodes.get(from).out++;
      nodes.get(to).in++;
    }
    const parent = new Map([...nodes.keys()].map(id => [id, id]));
    const root = id => { while (parent.get(id) !== id) { parent.set(id, parent.get(parent.get(id))); id = parent.get(id); } return id; };
    for (const [from, to] of edges) parent.set(root(from), root(to));
    const clusters = new Map();
    for (const id of nodes.keys()) clusters.set(root(id), [...(clusters.get(root(id)) || []), id]);
    return { nodes, edges, clusters: [...clusters.values()].filter(group => group.length > 1).sort((a, b) => b.length - a.length) };
  }

  function linkMap(active, pages) {
    const { nodes, edges, clusters } = graphOf(active, pages);
    if (!nodes.size) return '';
    const list = [...nodes.values()];
    const hubs = list.filter(node => node.in + node.out > 0).sort((a, b) => (b.in + b.out) - (a.in + a.out)).slice(0, 8);
    const orphans = list.filter(node => node.in === 0 && !/^(index|readme|catalog|context)\.md$/i.test(node.id.split('/').pop()));
    const nodeButton = node => `<button type="button" class="wiki-chip" data-wiki-open="${h(node.id)}">${h(node.title)}</button>`;
    return `<section class="wiki-section" aria-labelledby="wiki-map-title">
      <h2 class="wiki-title" id="wiki-map-title">${h(tr('mapTitle'))}</h2>
      ${miniMap(list, edges)}
      <div class="wiki-map-lists">
        <div><h3 class="wiki-subhead">${h(tr('hubs'))}</h3><ul class="wiki-chips">${hubs.map(node => `<li>${nodeButton(node)}<span class="wiki-row-snippet">${h(tr('inLinks', { n: node.in }))} · ${h(tr('outLinks', { n: node.out }))}</span></li>`).join('')}</ul></div>
        <div><h3 class="wiki-subhead">${h(tr('clusters'))}</h3><ul class="wiki-clusters">${clusters.slice(0, 6).map(group => `<li><span class="wiki-row-snippet">${h(tr('clusterSize', { n: group.length }))}</span><span class="wiki-chips">${group.slice(0, 6).map(id => nodeButton(nodes.get(id))).join('')}</span></li>`).join('')}</ul></div>
        <div><h3 class="wiki-subhead">${h(tr('orphans'))}</h3>${orphans.length ? `<ul class="wiki-chips">${orphans.slice(0, 20).map(node => `<li>${nodeButton(node)}</li>`).join('')}</ul>` : `<p class="wiki-meta">${h(tr('noOrphans'))}</p>`}</div>
      </div>
    </section>`;
  }

  // Pure SVG: positions are attributes, so the strict CSP still holds. The lists above stay the accessible path.
  function miniMap(nodes, edges) {
    const shown = nodes.filter(n => !n.id.startsWith('_templates/')).slice(0, 60);
    if (shown.length < 2) return '';
    const shelves = [...new Set(shown.map(node => node.shelf || ''))];
    const hubs = shown.filter(n => n.in + n.out >= 4).sort((a, b) => (b.in + b.out) - (a.in + a.out)).slice(0, 8);
    const hubIds = new Set(hubs.map(n => n.id));
    const outer = shown.filter(n => !hubIds.has(n.id))
      .sort((a, b) => shelves.indexOf(a.shelf || '') - shelves.indexOf(b.shelf || '') || a.id.localeCompare(b.id));
    const at = new Map();
    const placeRing = (ring, rx, ry, offset = -Math.PI / 2) => {
      ring.forEach((node, index) => {
        const angle = (index / Math.max(1, ring.length)) * Math.PI * 2 + offset;
        at.set(node.id, [Math.round(340 + Math.cos(angle) * rx), Math.round(160 + Math.sin(angle) * ry), angle]);
      });
    };
    if (hubs.length && outer.length) {
      placeRing(hubs, hubs.length === 1 ? 0 : hubs.length === 2 ? 96 : 126, hubs.length <= 2 ? 0 : 72, hubs.length === 2 ? Math.PI : -Math.PI / 2);
      placeRing(outer, 288, 134, -Math.PI / 2 + 0.14);
    } else {
      placeRing(shown, 260, 120);
    }
    const lines = edges.filter(([from, to]) => at.has(from) && at.has(to)).map(([from, to]) => {
      const [x1, y1] = at.get(from), [x2, y2] = at.get(to);
      return `<line class="wiki-map-edge" x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}"/>`;
    }).join('');
    const dots = [...outer, ...hubs].map(node => {
      const [cx, cy, angle] = at.get(node.id);
      const deg = node.in + node.out;
      const r = Math.min(8, Math.max(3.5, 3 + Math.sqrt(deg) * 1.4));
      const kind = node.in === 0 && !/^(index|context)\.md$/i.test(node.id.split('/').pop()) ? 'orphan' : hubIds.has(node.id) ? 'hub' : 'page';
      let label = '';
      if (hubIds.has(node.id)) {
        const cos = Math.cos(angle), sin = Math.sin(angle);
        let anchor = 'middle', lx = cx, ly = sin <= 0 ? cy - r - 7 : cy + r + 14;
        if (hubs.length > 1 && Math.abs(cos) >= 0.35) {
          anchor = cos > 0 ? 'start' : 'end';
          lx = cos > 0 ? cx + r + 7 : cx - r - 7;
          ly = cy + (sin < -0.25 ? -3 : sin > 0.25 ? 10 : 4);
        }
        lx = Math.min(670, Math.max(10, Math.round(lx)));
        ly = Math.min(308, Math.max(14, Math.round(ly)));
        label = `<text class="wiki-map-label" x="${lx}" y="${ly}" text-anchor="${anchor}">${h(truncateMapLabel(node.title))}</text>`;
      }
      return `<g class="wiki-map-node" data-kind="${kind}" data-wiki-open="${h(node.id)}"><title>${h(node.title)}</title><circle cx="${cx}" cy="${cy}" r="${r.toFixed(1)}"/>${label}</g>`;
    }).join('');
    return `<figure class="wiki-map">
      <svg viewBox="0 0 680 320" role="img" aria-label="${h(tr('mapAlt', { n: shown.length }))}" focusable="false">${lines}${dots}</svg>
      <figcaption class="wiki-map-legend">
        <span class="wiki-legend-item" data-kind="hub"><span class="wiki-dot" aria-hidden="true"></span>${h(tr('legendHub'))}</span>
        <span class="wiki-legend-item" data-kind="page"><span class="wiki-dot" aria-hidden="true"></span>${h(tr('legendPage'))}</span>
        <span class="wiki-legend-item" data-kind="orphan"><span class="wiki-dot" aria-hidden="true"></span>${h(tr('legendOrphan'))}</span>
      </figcaption>
    </figure>`;
  }

  function paintPage(body) {
    if (state.pageLoading) { body.innerHTML = skeleton(tr('loadingPage')); return; }
    if (!state.page) {
      body.innerHTML = `<div class="wiki-empty"><p class="field-error" role="alert">${h(tr('pageError'))}${state.pageError ? ` (${h(state.pageError)})` : ''}</p>
        <button type="button" class="btn" data-wiki-open="${h(state.pagePath)}">${icon('rotate', 16)}<span>${h(tr('retry'))}</span></button></div>`;
      return;
    }
    const page = state.page;
    const crumbs = page.path.split('/');
    const tone = statusTone(page.status);
    const bundleMax = num(state.active?.budgets?.loadTokens) || LOAD_BUDGET;
    const bundle = num(page.contextBundleTokens);
    const tags = Array.isArray(page.tags) ? page.tags.filter(Boolean) : [];
    const metaItem = (key, value) => str(value) ? `<div><dt>${h(tr(key))}</dt><dd>${h(value)}</dd></div>` : '';
    const articleSource = stripLeadingTitleAndSummary(page.body ?? page.markdown, page.title, page.summary);
    body.innerHTML = `
      <nav class="wiki-crumbs" aria-label="${h(tr('title'))}">
        <button type="button" class="wiki-link" data-wiki-act="overview">${h(tr('overview'))}</button>
        ${crumbs.map(part => `<span aria-hidden="true">/</span><span>${h(part)}</span>`).join('')}
      </nav>
      <header class="wiki-page-head">
        <h2 class="wiki-page-title" id="wiki-page-title" tabindex="-1">${h(page.title || page.path)}</h2>
        <div class="wiki-actions">
          <button type="button" class="btn btn-quiet" data-wiki-act="promote"${state.busy ? ' disabled' : ''}>${icon('up', 16)}<span>${h(tr('promote'))}</span></button>
          <button type="button" class="btn" data-wiki-act="edit"${state.busy || streaming() ? ' disabled' : ''}>${icon('edit', 16)}<span>${h(tr('edit'))}</span></button>
        </div>
      </header>
      ${page.summary ? `<p class="wiki-lede">${formatInline(page.summary, h)}</p>` : ''}
      <dl class="wiki-metabar">
        ${metaItem('type', page.type)}${metaItem('layer', page.layer)}
        ${page.status ? `<div><dt>${h(tr('status'))}</dt><dd><span class="wiki-status" data-tone="${tone}"><span class="wiki-dot" aria-hidden="true"></span>${h(page.status)}</span></dd></div>` : ''}
        ${metaItem('universe', page.universe)}${metaItem('updated', page.updated)}
        ${tags.length ? `<div class="wiki-metabar-tags"><dt class="vh">${h(tr('tagsLabel'))}</dt><dd>${tags.map(tag => `<span class="wiki-tag">${h(tag)}</span>`).join('')}</dd></div>` : ''}
        <div class="wiki-metabar-wide wiki-metabar-foot">
          <dt class="vh">${h(tr('evidence'))}</dt>
          <dd><span>${h(tr('verified', { n: num(page.verified) }))} · ${h(tr('sources', { n: num(page.source) }))} · <span${num(page.unconfirmed) ? ' class="wiki-warn"' : ''}>${h(tr('unconfirmed', { n: num(page.unconfirmed) }))}</span></span><span class="wiki-meta-sep" aria-hidden="true">·</span><span>${h(tr('pageTokens', { n: fmtTokens(page.estTokens) }))}${bundle ? ` · <span class="wiki-status" data-tone="${bundle > bundleMax ? 'risk' : 'mute'}">${h(tr('bundle', { n: fmtTokens(bundle), max: bundleMax.toLocaleString(state.lang), pages: num(Array.isArray(page.contextBundlePages) ? page.contextBundlePages.length : page.contextBundlePages) }))}${bundle > bundleMax ? ` · ${h(tr('over'))}` : ''}</span>` : ''}</span></dd>
        </div>
      </dl>
      <article class="doc wiki-doc" id="wiki-article">${md(articleSource, page.path)}</article>`;
    addCopyButtons?.($('article'), copyOpts);
  }

  function paintEditor() {
    const editor = $('editor');
    editor.hidden = !state.editing;
    if (!state.editing) return;
    editor.dataset.mode = state.editMode;
    for (const button of $('mode').querySelectorAll('[data-mode]')) button.setAttribute('aria-pressed', String(button.dataset.mode === state.editMode));
    $('editor-path').textContent = state.pagePath || '';
    const dirty = $('editor-dirty');
    dirty.hidden = !unsaved();
    dirty.title = tr('unsavedDot');
    dirty.setAttribute('aria-label', tr('unsavedDot'));
    $('conflict').hidden = !state.conflict;
    $('conflict').tabIndex = -1;
    const saveButton = $('save');
    saveButton.textContent = tr(state.busy === 'save' ? 'saving' : 'save');
    saveButton.title = tr('saveShortcut');
    saveButton.disabled = Boolean(state.busy) || state.conflict || !unsaved();
  }

  function paintLinks() {
    const footer = $('links');
    const page = state.view === 'page' && state.active?.hasWiki ? state.page : null;
    footer.hidden = !page;
    if (!page) { footer.innerHTML = ''; return; }
    const outgoing = Array.isArray(page.outgoing) ? page.outgoing : [];
    const backlinks = Array.isArray(page.backlinks) ? page.backlinks : [];
    const issues = Array.isArray(page.issues) ? page.issues : [];
    const out = link => {
      const external = /^(https?:)?\/\//i.test(str(link.raw)) || link.kind === 'external';
      if (external) {
        let safe = false;
        try { safe = /^https?:$/.test(new URL(link.raw).protocol); } catch { safe = false; }
        return safe ? `<li><a class="wiki-chip" href="${h(link.raw)}" rel="noopener noreferrer" target="_blank">${h(link.label || link.raw)}${icon('external', 14)}</a></li>` : `<li><span class="wiki-chip">${h(link.label || link.raw)}</span></li>`;
      }
      if (link.exists === false || !link.resolved) return `<li><span class="wiki-chip wiki-broken">${icon('alert', 14)}${h(link.label || link.raw)} · ${h(tr('brokenLink'))}</span></li>`;
      return `<li><button type="button" class="wiki-chip" data-wiki-open="${h(link.resolved)}">${h(link.title || link.label || link.resolved)}</button></li>`;
    };
    footer.innerHTML = `
      <section aria-labelledby="wiki-out-title"><h3 class="wiki-subhead" id="wiki-out-title">${h(tr('outgoing'))} <span class="wiki-count">${outgoing.length}</span></h3>
        ${outgoing.length ? `<ul class="wiki-chips">${outgoing.map(out).join('')}</ul>` : `<p class="wiki-meta">${h(tr('noOutgoing'))}</p>`}</section>
      <section aria-labelledby="wiki-back-title"><h3 class="wiki-subhead" id="wiki-back-title">${h(tr('backlinks'))} <span class="wiki-count">${backlinks.length}</span></h3>
        ${backlinks.length ? `<ul class="wiki-chips">${backlinks.map(link => `<li><button type="button" class="wiki-chip" data-wiki-open="${h(link.path)}">${h(link.title || link.path)}${link.shelf ? `<span class="wiki-row-snippet">${h(link.shelf)}</span>` : ''}</button></li>`).join('')}</ul>` : `<p class="wiki-meta">${h(tr('noBacklinks'))}</p>`}</section>
      ${issues.length ? `<section aria-labelledby="wiki-issue-title"><h3 class="wiki-subhead" id="wiki-issue-title">${h(tr('pageIssues'))} <span class="wiki-count">${issues.length}</span></h3><ul class="wiki-issues">${issues.map(issueItem).join('')}</ul></section>` : ''}`;
  }

  /* ───────── dialogs ───────── */
  function openNewPage() {
    const dialog = $('new');
    const form = dialog.querySelector('form');
    form.reset();
    delete $('new-slug').dataset.touched;
    $('shelves').replaceChildren(...(state.active?.shelves || []).map(shelf => new Option(str(shelf.name || shelf.id))));
    $('new-shelf').value = TEMPLATES[0][2];
    showError('create', '');
    $('create').textContent = tr('create');
    $('create').disabled = false;
    dialog.showModal();
    $('new-name').focus();
  }

  function openPromote(path, text) {
    const dialog = $('promote');
    dialog.querySelector('form').reset();
    $('promote-path').value = path || '';
    $('promote-text').value = text || '';
    showError('promote', '');
    dialog.showModal();
    $('promote-text').focus();
  }

  function showError(name, message) {
    for (const element of panel.querySelectorAll(`[data-error="${name}"]`)) {
      element.textContent = message;
      element.hidden = !message;
    }
  }

  async function createPage(form) {
    const data = new FormData(form);
    const title = str(data.get('title'));
    const slug = kebab(data.get('slug') || title);
    if (!title || !slug) { showError('create', `${tr('pageTitle')} · ${tr('slug')}`); return; }
    const button = $('create');
    button.disabled = true;
    button.textContent = tr('creating');
    state.busy = 'create';
    try {
      const result = await post({
        op: 'create', project: state.project, template: str(data.get('template')) || 'note', shelf: str(data.get('shelf')),
        title, slug, summary: str(data.get('summary')), tags: str(data.get('tags')).split(',').map(str).filter(Boolean),
      });
      state.busy = '';
      $('new').close();
      toast?.(tr('created'));
      const path = str(result.page?.path || result.path);
      await refresh({ silent: true });
      if (path) await loadPage(path, { edit: data.get('openEditor') === 'on' });
    } catch (error) {
      state.busy = '';
      showError('create', error?.message || String(error));
      button.disabled = false;
      button.textContent = tr('create');
    }
  }

  async function promote(form) {
    const data = new FormData(form);
    const text = str(data.get('text'));
    if (!text) { showError('promote', tr('coreText')); return; }
    await action('promote', { op: 'promote', text, path: str(data.get('path')) || undefined }, async () => {
      if ($('promote').open) $('promote').close();
      toast?.(tr('promoted'));
      await refresh({ silent: true });
    });
  }

  async function addProject(form) {
    const path = str(new FormData(form).get('path'));
    if (!isProjectPath(path)) { showError('add-project', tr('projectError')); return; }
    showError('add-project', '');
    await action('projects', { op: 'projects', action: 'add', path }, async data => {
      form.reset();
      toast?.(tr('projectAdded'));
      if (Array.isArray(data.projects)) state.projects = data.projects;
      await refresh({ project: path });
    });
  }

  /* ───────── events ───────── */
  function onClick(event) {
    const target = event.target;
    const link = target.closest('[data-wiki-link]');
    if (link) { event.preventDefault(); openPath(link.dataset.wikiLink); return; }
    const open = target.closest('[data-wiki-open]');
    if (open) { event.preventDefault(); openPath(open.dataset.wikiOpen); return; }
    const filter = target.closest('[data-filter]');
    if (filter) { state.filter = filter.dataset.filter; paint(); return; }
    const mode = target.closest('#wiki-mode [data-mode]');
    if (mode) { state.editMode = mode.dataset.mode; paintEditor(); paintPreview(); return; }
    const remove = target.closest('[data-wiki-remove]');
    if (remove) {
      const path = remove.dataset.wikiRemove;
      void action('projects', { op: 'projects', action: 'remove', path }, async () => {
        toast?.(tr('projectRemoved'));
        if (path === state.project) { state.project = ''; state.view = 'overview'; state.page = null; }
        await refresh({ project: state.project });
      });
      return;
    }
    const button = target.closest('[data-wiki-act]');
    if (!button || button.disabled) return;
    const act = button.dataset.wikiAct;
    if (act === 'overview') goOverview();
    else if (act === 'refresh') void refresh();
    else if (act === 'update') { openStream('sync'); void runStream({ op: 'sync', mode: 'dream' }); }
    else if (act === 'audit') { openStream('sync'); void runStream({ op: 'sync', mode: 'audit' }); }
    else if (act === 'ask') openStream('ask');
    else if (act === 'stop') state.stream?.controller?.abort();
    else if (act === 'close-stream') { if (!streaming()) { state.stream = null; paintStream(); paint(); } }
    else if (act === 'new') openNewPage();
    else if (act === 'reindex') void action('reindex', { op: 'reindex' }, async () => { toast?.(tr('reindexed')); await refresh({ silent: true }); });
    else if (act === 'scaffold') void action('scaffold', { op: 'scaffold' }, async () => { toast?.(tr('scaffolded')); state.view = 'overview'; await refresh(); });
    else if (act === 'edit') { startEdit(); paint(); $('source').focus(); }
    else if (act === 'cancel-edit') { if (confirmLeave()) { stopEdit(); paint(); } }
    else if (act === 'save') void save();
    else if (act === 'copy-draft') void copyDraft();
    else if (act === 'reload') { stopEdit(); void loadPage(state.pagePath); }
    else if (act === 'promote' && state.page) openPromote(state.page.path, state.page.summary || state.page.title);
    else if (act === 'clear-search') { $('q').value = ''; state.query = ''; state.results = null; paint(); }
    else if (act === 'close-dialog') button.closest('dialog')?.close();
  }

  function onChange(event) {
    const target = event.target;
    if (target.id === 'wiki-project') {
      if (!confirmLeave()) { target.value = state.project; return; }
      stopEdit();
      state.view = 'overview';
      state.page = null;
      state.pagePath = '';
      state.results = null;
      state.query = '';
      $('q').value = '';
      void refresh({ project: target.value });
    } else if (target.id === 'wiki-schedule') {
      const schedule = target.value;
      void action('config', { op: 'config', config: { schedule } }, async data => {
        state.config = data.config && typeof data.config === 'object' ? data.config : { ...state.config, schedule };
        toast?.(tr('configSaved'));
        paint();
      });
    } else if (target.name === 'template' && target.closest('#wiki-new')) {
      const shelf = TEMPLATES.find(([id]) => id === target.value)?.[2];
      if (shelf) $('new-shelf').value = shelf;
    }
  }

  function onInput(event) {
    const target = event.target;
    if (target.id === 'wiki-q') {
      state.query = target.value.trim();
      if (!state.query) state.results = null;
      if (!state.results) paintRail();
    } else if (target.id === 'wiki-source') {
      state.draft = target.value;
      paintEditor();
      clearTimeout(previewTimer);
      previewTimer = setTimeout(paintPreview, 180);
    } else if (target.id === 'wiki-new-name' && !$('new-slug').dataset.touched) {
      $('new-slug').value = kebab(target.value);
    } else if (target.id === 'wiki-new-slug') {
      target.dataset.touched = target.value ? 'true' : '';
    }
  }

  function onSubmit(event) {
    const form = event.target.closest('[data-wiki-form]');
    if (!form) return;
    event.preventDefault();
    const kind = form.dataset.wikiForm;
    if (kind === 'create') void createPage(form);
    else if (kind === 'promote') void promote(form);
    else if (kind === 'add-project') void addProject(form);
    else if (kind === 'ask') submitAsk();
  }

  function submitAsk() {
    const question = str($('question').value);
    if (!question || streaming()) return;
    $('question').value = '';
    void runStream({ op: 'ask', question, path: state.view === 'page' ? state.pagePath || undefined : undefined });
  }

  function onKeydown(event) {
    const target = event.target;
    if (event.key !== 'Enter' && !(event.key === 's' && (event.metaKey || event.ctrlKey))) return;
    if (event.key === 's') {
      if (target.id === 'wiki-source') { event.preventDefault(); void save(); }
      return;
    }
    // IME-safe Enter: never act while a composition (Korean, Japanese, Chinese input) is still open.
    if (composing(event)) {
      if (target.matches('input')) event.preventDefault();
      return;
    }
    if (target.id === 'wiki-q' && isEnter(event)) { event.preventDefault(); void runSearch(); }
    else if (target.id === 'wiki-question' && isEnter(event) && !event.shiftKey) { event.preventDefault(); submitAsk(); }
  }

  panel.addEventListener('toggle', event => {
    const tree = $('tree');
    const shelf = event.target.closest?.('.wiki-shelf-group');
    if (shelf) {
      const open = tree.dataset.shelves ? JSON.parse(tree.dataset.shelves) : {};
      open[shelf.dataset.shelf] = shelf.open;
      tree.dataset.shelves = JSON.stringify(open);
      return;
    }
    const group = event.target.closest?.('.wiki-group');
    if (!group) return;
    const open = tree.dataset.open ? JSON.parse(tree.dataset.open) : {};
    open[group.dataset.group] = group.open;
    tree.dataset.open = JSON.stringify(open);
  }, true);

  return {
    isBusy: () => Boolean(state.busy) || streaming(),
    hasUnsaved: unsaved,
    refresh: opts => refresh(opts),
    async openPage(project, path) {
      if (!confirmLeave()) return;
      stopEdit();
      if (project && project !== state.project) await refresh({ project, silent: true });
      if (path) await loadPage(path);
    },
    render(lang) {
      const next = copy[lang] ? lang : 'en';
      if (!state.lang) { state.lang = next; mount(); applyLanguage(); }
      else if (state.lang !== next) { state.lang = next; applyLanguage(); }
      paint();
      paintStream();
      if (!state.loaded && !state.loading) void refresh();
    },
  };
}
