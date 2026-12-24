// A copy button for each command block. Example output (console) gets none.
const COPY = {
  en: { label: 'Copy', done: 'Copied', failed: 'Press Ctrl+C or ⌘C' },
  ko: { label: '복사', done: '복사함', failed: 'Ctrl+C 또는 ⌘C' }
};
const words = () => COPY[document.documentElement.lang] ?? COPY.en;

function select(code) {
  const range = document.createRange(), selection = getSelection();
  range.selectNodeContents(code);
  selection.removeAllRanges();
  selection.addRange(range);
}

export function addCopyButton(pre) {
  const code = pre.querySelector('code'), button = document.createElement('button'), box = document.createElement('div');
  let timer;
  const show = state => { button.dataset.state = state; button.textContent = words()[state]; };
  button.type = 'button';
  button.className = 'copy';
  // The label change is announced: the button keeps the focus while it says so.
  button.setAttribute('aria-live', 'polite');
  show('label');
  button.addEventListener('click', async () => {
    clearTimeout(timer);
    // Without clipboard access the text is left selected, so the keyboard shortcut still works.
    try { await navigator.clipboard.writeText(code.textContent.trimEnd()); show('done'); } catch { select(code); show('failed'); }
    timer = setTimeout(() => show('label'), 2500);
  });
  box.className = 'code-box';
  pre.replaceWith(box);
  box.append(pre, button);
  return () => { if (button.dataset.state === 'label') show('label'); };
}
