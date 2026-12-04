// Plannotator: a line-by-line reviewer for a work document (intent.md, PLAN.md or a brief).
// Each non-blank line can carry comments or a strike (delete suggestion). The notes export as structured
// markdown to copy, and as one line to send as a reply (the server takes single-line replies only).

const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const h = value => String(value ?? '').replace(/[&<>"']/g, ch => ESC[ch]);

export const KIND_LABEL = { comment: '의견', strike: '삭제 제안' };
const KIND_BY_LANG = {
  en: { comment: 'Comment', strike: 'Remove' },
  ko: KIND_LABEL,
};
const kindLabelOf = (kind, lang = 'en') => (KIND_BY_LANG[lang === 'ko' ? 'ko' : 'en']?.[kind]) || (lang === 'ko' ? '의견' : 'Comment');

// Lines worth a note: every non-blank line outside HTML comments, with its 1-based line number and section.
export function parseDoc(markdown) {
  const out = [];
  let section = '', fence = null, comment = false;
  String(markdown ?? '').split(/\r?\n/).forEach((raw, index) => {
    const line = raw.replace(/\s+$/, '');
    if (comment) { if (line.includes('-->')) comment = false; return; }
    if (!fence && /^\s*<!--/.test(line)) { if (!line.includes('-->')) comment = true; return; }
    const open = line.match(/^ {0,3}(`{3,}|~{3,})/);
    if (open) {
      if (!fence) fence = open[1][0];
      else if (open[1][0] === fence) fence = null;
      out.push({ lineNo: index + 1, text: line, kind: 'code', section });
      return;
    }
    if (!line.trim()) return;
    if (fence) { out.push({ lineNo: index + 1, text: line, kind: 'code', section }); return; }
    const heading = line.match(/^(#{1,6})\s+(.*)$/);
    if (heading) { section = heading[2].replace(/[*`_]/g, '').trim(); out.push({ lineNo: index + 1, text: section, kind: 'heading', section, level: heading[1].length }); return; }
    const kind = /^\s*(?:[-*+]|\d+[.)])\s/.test(line) ? 'list' : /^\s*>/.test(line) ? 'quote' : /^\s*\|/.test(line) ? 'table' : 'text';
    out.push({ lineNo: index + 1, text: line.replace(/\*\*|__/g, ''), kind, section });
  });
  return out;
}

// HTML for the interactive viewer. Buttons carry data-action names app.js handles.
export function viewerHtml({ lines, annotations, openLine, composerKind, icon, lang = 'en' }) {
  const ko = lang === 'ko';
  if (!lines.length) {
    return `<p class="empty-line">${ko ? '이 문서에는 의견을 달 줄이 없어요.' : 'No lines available for review in this document.'}</p>`;
  }
  const sign = { heading: '#', list: '•', code: '›', quote: '"', table: '|' };
  return `<ol class="diff" aria-label="${ko ? '문서 줄' : 'Document lines'}">${lines.map(line => {
    const mine = annotations.filter(a => a.lineNo === line.lineNo);
    const struck = mine.some(a => a.kind === 'strike');
    const open = openLine === line.lineNo;
    return `<li>
      <button type="button" class="diff-line k-${h(line.kind)}${open ? ' is-open' : ''}" data-action="pl-line" data-id="${line.lineNo}" aria-expanded="${open}">
        <span class="ln mono">${line.lineNo}</span><span class="sign mono" aria-hidden="true">${sign[line.kind] || ''}</span>
        <span class="txt${struck ? ' struck' : ''}${line.kind === 'code' ? ' mono' : ''}">${h(line.text)}</span>
        <span class="sec">${line.kind === 'heading' ? '' : h(line.section)}</span>
        ${mine.length ? `<span class="count" aria-label="${ko ? `의견 ${mine.length}개` : `${mine.length} note${mine.length === 1 ? '' : 's'}`}">${mine.length}</span>` : '<span></span>'}
      </button>
      ${mine.length ? `<ul class="anns">${mine.map(a => {
        const lbl = kindLabelOf(a.kind, lang);
        const delAria = ko ? `${line.lineNo}행 ${lbl} 지우기` : `Delete ${lbl.toLowerCase()} on line ${line.lineNo}`;
        return `<li class="ann"><span class="ann-kind">${h(lbl)}</span><span>${h(a.text)}</span>
        <button type="button" class="icon-btn" data-action="pl-remove" data-id="${h(a.id)}" aria-label="${h(delAria)}">${icon('x', 18)}</button></li>`;
      }).join('')}</ul>` : ''}
      ${open ? `<form class="ann-form" data-form="pl-annotate" data-id="${line.lineNo}" novalidate>
        <div class="seg" role="group" aria-label="${ko ? '의견 종류' : 'Note type'}">
          <button type="button" class="seg-btn" data-action="pl-kind" data-id="comment" aria-pressed="${composerKind === 'comment'}">${h(kindLabelOf('comment', lang))}</button>
          <button type="button" class="seg-btn" data-action="pl-kind" data-id="strike" aria-pressed="${composerKind === 'strike'}">${h(kindLabelOf('strike', lang))}</button>
        </div>
        <label class="vh" for="pl-text">${ko ? `${line.lineNo}행에 남길 내용` : `Note for line ${line.lineNo}`}</label>
        <textarea id="pl-text" data-enter="pl-annotate" rows="2" placeholder="${h(ko
          ? `${composerKind === 'strike' ? '빼는 이유 (선택)' : '이 줄에 남길 의견'} · Enter 저장, Shift+Enter 줄바꿈`
          : `${composerKind === 'strike' ? 'Reason to remove (optional)' : 'Comment on this line'} · Enter to save, Shift+Enter for new line`)}"></textarea>
        <div class="field-row end"><button type="button" class="btn btn-quiet" data-action="pl-cancel">${ko ? '취소' : 'Cancel'}</button><button type="submit" class="btn">${ko ? '저장' : 'Save'}</button></div>
      </form>` : ''}
    </li>`;
  }).join('')}</ol>`;
}

const quote = text => String(text).split(/\r?\n/).map(line => `> ${line}`).join('\n');

// Structured markdown for copying or pasting into a ticket.
export function exportMarkdown({ key, title, file, sha, lines, annotations, choice, lang = 'en' }) {
  const ko = lang === 'ko';
  const byLine = new Map(lines.map(line => [line.lineNo, line]));
  const out = ko ? [
    `# 문서 검토 · ${key || '티켓 없음'} · ${title}`, '',
    `- 문서 · ${file || '알 수 없음'}${sha ? ` (버전 ${sha.slice(0, 12)})` : ''}`,
    `- 운영자 선택 · ${choice || '미선택'}`,
    `- 줄 의견 · ${annotations.length}개`, '', '## 줄별 검토 의견', '',
  ] : [
    `# Document review · ${key || 'No ticket'} · ${title}`, '',
    `- Document · ${file || 'Unknown'}${sha ? ` (sha ${sha.slice(0, 12)})` : ''}`,
    `- Selected option · ${choice || 'None'}`,
    `- Line notes · ${annotations.length}`, '', '## Line-by-line notes', '',
  ];
  if (!annotations.length) out.push(ko ? '등록한 의견이 없어요.' : 'No line notes added.');
  for (const a of [...annotations].sort((x, y) => x.lineNo - y.lineNo)) {
    const line = byLine.get(a.lineNo);
    const lbl = kindLabelOf(a.kind, lang);
    out.push(ko
      ? `### ${a.lineNo}행${line?.section ? ` · ${line.section}` : ''} · ${lbl}`
      : `### Line ${a.lineNo}${line?.section ? ` · ${line.section}` : ''} · ${lbl}`, '');
    if (line) out.push(quote(line.text), '');
    if (a.text) out.push(ko ? '검토 메모' : 'Review note', '', quote(a.text), '');
  }
  return out.join('\n').trimEnd() + '\n';
}

// One line (no line breaks) that the reply API accepts: the same notes, compact.
export function replyLine({ file, sha, lines, annotations, lang = 'en' }) {
  const ko = lang === 'ko';
  const byLine = new Map(lines.map(line => [line.lineNo, line]));
  const name = String(file || (ko ? '문서' : 'document')).split(/[\\/]/).pop();
  const parts = [...annotations].sort((x, y) => x.lineNo - y.lineNo).map(a => {
    const line = byLine.get(a.lineNo);
    const lbl = kindLabelOf(a.kind, lang);
    const cite = line ? ` 「${line.text.replace(/\s+/g, ' ').trim().slice(0, 60)}」` : '';
    const prefix = ko ? `[${a.lineNo}행 ${lbl}]` : `[L${a.lineNo} ${lbl}]`;
    return `${prefix}${cite} ${String(a.text || '').replace(/\s+/g, ' ').trim()}`.trim();
  });
  const header = ko
    ? `${name}${sha ? `(${sha.slice(0, 12)})` : ''} 줄 의견 ${annotations.length}개로 수정 요청:`
    : `${name}${sha ? `(${sha.slice(0, 12)})` : ''} revision requested (${annotations.length} line note${annotations.length === 1 ? '' : 's'}):`;
  return `${header} ${parts.join(' / ')}`.slice(0, 3800);
}
