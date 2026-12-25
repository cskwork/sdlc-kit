// The frame around a documentation page: header, page list, contents, previous and next, footer.
import { posix } from 'node:path';
import { GROUPS, OUTPUTS, PAGES, REPO_URL, SITE_URL, fileFor } from './pages.mjs';

const COPY = {
  en: {
    skip: 'Skip to content', home: 'Home', docs: 'Docs', why: 'What differs', asks: 'When it asks you', app: 'App', pages: 'Documentation pages', menu: 'All pages',
    toc: 'On this page', previous: 'Previous', next: 'Next', edit: 'Suggest a change to this page', other: '한국어', otherLabel: 'Read in Korean',
    foot: 'sdlc-kit is an independent project based on a guide published by Anthropic. It is not affiliated with Anthropic.',
    issues: 'Report a problem', license: 'MIT licence', around: 'Previous and next page'
  },
  ko: {
    skip: '본문으로 건너뛰기', home: '첫 화면', docs: '문서', why: '다른 점', asks: '내가 확인할 때', app: '앱', pages: '문서 목록', menu: '전체 문서',
    toc: '이 문서의 내용', previous: '이전', next: '다음', edit: '이 문서에 수정 제안하기', other: 'English', otherLabel: '영어로 보기',
    foot: 'sdlc-kit은 Anthropic이 공개한 안내서를 바탕으로 만든 독립 프로젝트로, Anthropic과는 관계가 없습니다.',
    issues: '문제 알리기', license: 'MIT 라이선스', around: '이전 문서와 다음 문서'
  }
};
const plain = html => html.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
const attribute = text => plain(text).replace(/"/g, '&quot;');
const shortened = (text, limit) => text.length <= limit ? text : `${text.slice(0, limit).replace(/\s+\S*$/, '')}…`;

export function renderPage({ page, lang, file, source }, { title, lead, body, headings }) {
  const t = COPY[lang], up = posix.relative(posix.dirname(file), '.') || '.', to = path => `${up}/${path}`;
  const home = lang === 'ko' ? to('?lang=ko') : to('');
  const twin = OUTPUTS.find(output => output.page === page && output.lang !== lang);
  const at = PAGES.indexOf(page), around = [PAGES[at - 1], PAGES[at + 1]];
  const english = other => lang === 'ko' && !other.ko ? ' <small lang="en">English</small>' : '';
  const list = GROUPS.map(group => `
        <li><span>${group.title[lang]}</span>
          <ul>${group.pages.map(other => `
            <li><a href="${to(fileFor(other, lang))}"${other === page ? ' aria-current="page"' : ''}>${other.title[lang]}${english(other)}</a></li>`).join('')}
          </ul>
        </li>`).join('');
  const contents = headings.filter(heading => heading.level === 2)
    .map(heading => `<li><a href="#${heading.id}">${heading.name}</a></li>`).join('\n          ');
  const description = attribute(shortened(plain(lead), 155));
  return `<!DOCTYPE html>
<!-- Generated from docs/${source} by site/build.mjs. Edit the Markdown, then run: node site/build.mjs -->
<html lang="${lang}">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; object-src 'none'; base-uri 'self'; form-action 'self'">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${plain(title)} | sdlc-kit</title>
<meta name="description" content="${description}">
<meta property="og:type" content="article">
<meta property="og:title" content="${attribute(title)} | sdlc-kit">
<meta property="og:description" content="${description}">
<meta property="og:url" content="${SITE_URL}${file}">
<meta property="og:image" content="${SITE_URL}assets/share.png">
<meta name="twitter:card" content="summary_large_image">
<meta name="theme-color" content="#14110d">
<link rel="canonical" href="${SITE_URL}${file}">${twin ? `
<link rel="alternate" hreflang="${twin.lang}" href="${SITE_URL}${twin.file}">
<link rel="alternate" hreflang="${lang}" href="${SITE_URL}${file}">` : ''}
<link rel="icon" href="${to('assets/icon.svg')}" type="image/svg+xml">
<link rel="preload" href="${to('assets/fonts/bitter-latin.woff2')}" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="${to('site.css')}">
<link rel="stylesheet" href="${to('docs.css')}">
<script type="module" src="${to('docs-page.mjs')}"></script>
</head>
<body>
<a class="skip" href="#main">${t.skip}</a>
<header class="topbar">
  <div class="wrap">
    <a class="wordmark" href="${home}" aria-label="sdlc-kit, ${t.home}">sdlc<b>-kit</b></a>
    <nav class="top-actions" aria-label="${t.docs}">
      <a class="wide" href="${home}#why">${t.why}</a>
      <a class="wide" href="${home}#asks">${t.asks}</a>
      <a class="wide" href="${home}#workspace">${t.app}</a>
      <a href="${to(fileFor(PAGES[0], lang))}" aria-current="true">${t.docs}</a>
      ${twin ? `<a class="lang" href="${to(twin.file)}" lang="${twin.lang}" hreflang="${twin.lang}" data-set-lang="${twin.lang}">${t.other}</a>
      ` : ''}<a href="${REPO_URL}">GitHub</a>
    </nav>
  </div>
</header>
<div class="wrap doc-frame">
  <aside class="doc-nav">
    <details class="doc-menu">
      <summary>${t.menu}</summary>
      <nav aria-label="${t.pages}">
        <ul>${list}
        </ul>
      </nav>
    </details>
  </aside>
  <main id="main" class="doc" tabindex="-1">
    <h1>${title}</h1>${lead ? `
    <p class="lead">${lead}</p>` : ''}${headings.length > 2 ? `
    <nav class="toc" aria-label="${t.toc}">
      <details>
        <summary>${t.toc}</summary>
        <ul>
          ${contents}
        </ul>
      </details>
    </nav>` : ''}
    <article>
${body}
    </article>
    <nav class="around" aria-label="${t.around}">${around.map((other, i) => other ? `
      <a class="${i ? 'after' : 'before'}" href="${to(fileFor(other, lang))}"><small>${i ? t.next : t.previous}</small>${other.title[lang]}</a>` : '').join('')}
    </nav>
    <p class="edit"><a href="${REPO_URL}/edit/main/docs/${source}">${t.edit}</a></p>
  </main>
</div>
<footer class="site">
  <div class="wrap">
    <p>${t.foot}</p>
    <nav aria-label="sdlc-kit">
      <a href="${REPO_URL}">GitHub</a>
      <a href="${REPO_URL}/issues">${t.issues}</a>
      <a href="${REPO_URL}/blob/main/LICENSE">${t.license}</a>
    </nav>
  </div>
</footer>
</body>
</html>
`;
}
