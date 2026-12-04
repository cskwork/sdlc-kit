// Plannotator: a line-by-line reviewer for a work document (intent.md, PLAN.md or a brief).
// Each non-blank line can carry comments or a strike (delete suggestion). The notes export as structured
// markdown to copy, and as one line to send as a reply (the server takes single-line replies only).

const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const h = value => String(value ?? '').replace(/[&<>"']/g, ch => ESC[ch]);

export const KIND_LABEL = { comment: '의견', strike: '삭제 제안' };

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
export function viewerHtml({ lines, annotations, openLine, composerKind, icon }) {
  if (!lines.length) return '<p class="empty-line">이 문서에는 의견을 달 줄이 없어요.</p>';
  const sign = { heading: '#', list: '•', code: '›', quote: '"', table: '|' };
  return `<ol class="diff" aria-label="문서 줄">${lines.map(line => {
    const mine = annotations.filter(a => a.lineNo === line.lineNo);
    const struck = mine.some(a => a.kind === 'strike');
    const open = openLine === line.lineNo;
    return `<li>
      <button type="button" class="diff-line k-${h(line.kind)}${open ? ' is-open' : ''}" data-action="pl-line" data-id="${line.lineNo}" aria-expanded="${open}">
        <span class="ln mono">${line.lineNo}</span><span class="sign mono" aria-hidden="true">${sign[line.kind] || ''}</span>
        <span class="txt${struck ? ' struck' : ''}${line.kind === 'code' ? ' mono' : ''}">${h(line.text)}</span>
        <span class="sec">${line.kind === 'heading' ? '' : h(line.section)}</span>
        ${mine.length ? `<span class="count" aria-label="의견 ${mine.length}개">${mine.length}</span>` : '<span></span>'}
      </button>
      ${mine.length ? `<ul class="anns">${mine.map(a => `<li class="ann"><span class="ann-kind">${KIND_LABEL[a.kind] || '의견'}</span><span>${h(a.text)}</span>
        <button type="button" class="icon-btn" data-action="pl-remove" data-id="${h(a.id)}" aria-label="${line.lineNo}행 ${KIND_LABEL[a.kind] || '의견'} 지우기">${icon('x', 18)}</button></li>`).join('')}</ul>` : ''}
      ${open ? `<form class="ann-form" data-form="pl-annotate" data-id="${line.lineNo}" novalidate>
        <div class="seg" role="group" aria-label="의견 종류">
          <button type="button" class="seg-btn" data-action="pl-kind" data-id="comment" aria-pressed="${composerKind === 'comment'}">의견</button>
          <button type="button" class="seg-btn" data-action="pl-kind" data-id="strike" aria-pressed="${composerKind === 'strike'}">삭제 제안</button>
        </div>
        <label class="vh" for="pl-text">${line.lineNo}행에 남길 내용</label>
        <textarea id="pl-text" data-enter="pl-annotate" rows="2" placeholder="${composerKind === 'strike' ? '빼는 이유 (선택)' : '이 줄에 남길 의견'} · Enter 저장, Shift+Enter 줄바꿈"></textarea>
        <div class="field-row end"><button type="button" class="btn btn-quiet" data-action="pl-cancel">취소</button><button type="submit" class="btn">저장</button></div>
      </form>` : ''}
    </li>`;
  }).join('')}</ol>`;
}

const quote = text => String(text).split(/\r?\n/).map(line => `> ${line}`).join('\n');

// Structured markdown for copying or pasting into a ticket.
export function exportMarkdown({ key, title, file, sha, lines, annotations, choice }) {
  const byLine = new Map(lines.map(line => [line.lineNo, line]));
  const out = [
    `# 문서 검토 · ${key || '티켓 없음'} · ${title}`, '',
    `- 문서 · ${file || '알 수 없음'}${sha ? ` (버전 ${sha.slice(0, 12)})` : ''}`,
    `- 운영자 선택 · ${choice || '미선택'}`,
    `- 줄 의견 · ${annotations.length}개`, '', '## 줄별 검토 의견', '',
  ];
  if (!annotations.length) out.push('등록한 의견이 없어요.');
  for (const a of [...annotations].sort((x, y) => x.lineNo - y.lineNo)) {
    const line = byLine.get(a.lineNo);
    out.push(`### ${a.lineNo}행${line?.section ? ` · ${line.section}` : ''} · ${KIND_LABEL[a.kind] || '의견'}`, '');
    if (line) out.push(quote(line.text), '');
    if (a.text) out.push('검토 메모', '', quote(a.text), '');
  }
  return out.join('\n').trimEnd() + '\n';
}

// One line (no line breaks) that the reply API accepts: the same notes, compact.
export function replyLine({ file, sha, lines, annotations }) {
  const byLine = new Map(lines.map(line => [line.lineNo, line]));
  const name = String(file || '문서').split(/[\\/]/).pop();
  const parts = [...annotations].sort((x, y) => x.lineNo - y.lineNo).map(a => {
    const line = byLine.get(a.lineNo);
    const cite = line ? ` 「${line.text.replace(/\s+/g, ' ').trim().slice(0, 60)}」` : '';
    return `[${a.lineNo}행 ${KIND_LABEL[a.kind] || '의견'}]${cite} ${String(a.text || '').replace(/\s+/g, ' ').trim()}`.trim();
  });
  return `${name}${sha ? `(${sha.slice(0, 12)})` : ''} 줄 의견 ${annotations.length}개로 수정 요청: ${parts.join(' / ')}`.slice(0, 3800);
}
