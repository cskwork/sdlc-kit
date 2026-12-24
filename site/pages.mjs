// The documentation pages of the site: which Markdown file in docs/ becomes which page, in reading order.
// A page with `ko` has a Korean twin (guide.md and guide.ko.md become guide.html and guide.ko.html).

export const SITE_URL = 'https://cskwork.github.io/sdlc-kit/';
export const REPO_URL = 'https://github.com/cskwork/sdlc-kit';

export const GROUPS = [
  { title: { en: 'Start', ko: '시작하기' }, pages: [
    { id: 'guide', title: { en: 'Your first feature', ko: '첫 기능 만들기' }, ko: true }
  ] },
  { title: { en: 'Use', ko: '사용하기' }, pages: [
    { id: 'reference', title: { en: 'Commands and settings', ko: '명령과 설정' }, ko: true },
    { id: 'troubleshooting', title: { en: 'Troubleshooting', ko: '문제 해결' }, ko: true },
    { id: 'workspace', title: { en: 'Workspace and to-do', ko: '워크스페이스와 할 일' }, ko: true },
    { id: 'local-automation', title: { en: 'Local automation', ko: '로컬 자동화' }, ko: true }
  ] },
  { title: { en: 'Design', ko: '설계' }, pages: [
    { id: 'architecture', title: { en: 'Architecture', ko: '아키텍처' } },
    { id: 'adr/0001-four-phases-one-script', title: { en: 'Decision 1: four phases, one script', ko: '결정 1: 네 단계, 스크립트 하나' } },
    { id: 'adr/0002-hash-bound-approvals', title: { en: 'Decision 2: approvals bind the text', ko: '결정 2: 글이 바뀌면 끝나는 승인' } },
    { id: 'adr/0003-script-scores-and-routes-evidence', title: { en: 'Decision 3: the script scores', ko: '결정 3: 스크립트가 채점' } }
  ] }
];

export const PAGES = GROUPS.flatMap(group => group.pages);

// Every file the build writes: one per page and language.
export const OUTPUTS = PAGES.flatMap(page => [
  { page, lang: 'en', source: `${page.id}.md`, file: `${page.id}.html` },
  ...(page.ko ? [{ page, lang: 'ko', source: `${page.id}.ko.md`, file: `${page.id}.ko.html` }] : [])
]);

// The page in the reader's language, or the English one where no translation exists.
export const fileFor = (page, lang) => lang === 'ko' && page.ko ? `${page.id}.ko.html` : `${page.id}.html`;
