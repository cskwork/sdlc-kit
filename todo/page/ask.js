// Asking the AI about one card: a read-only conversation, never an answer or an approval. One section, shown in the
// board's panel or the list's details. It imports nothing; board.js gives it the page, so tests can load it alone.
// Every string from the server is shown with textContent; only renderMarkdown output (it escapes first) uses innerHTML.

const named = {
  yours: ['what', 'why', 'then'],
  others: ['what', 'now'],
  devYours: ['what', 'why', 'then', 'code'],
  devOthers: ['what', 'now', 'code']
};
const errorCodes = ['busy', 'login', 'limit', 'timeout', 'engine', 'closed'];
const stepKinds = ['context', 'read', 'search', 'list', 'think'];
export const configSnippet = '{ "ask": { "engines": ["claude", "codex"] } }';

// Reads the answer's lines (one JSON object each, blank lines are heartbeats). Resolves with the last line's
// { done, message } or { error }; a stream that ends without one was cut off.
export async function readAsk(response, on) {
  const reader = response.body.getReader(), decoder = new TextDecoder();
  let rest = '', last = null;
  const take = line => {
    if (!line.trim() || last) return;
    let data;
    try { data = JSON.parse(line); } catch { return; }
    if (data?.step) on.step?.(data.step);
    else if (typeof data?.text === 'string') on.text?.(data.text);
    else if (data?.done || data?.error) last = data;
  };
  for (;;) {
    const { value, done } = await reader.read();
    rest += done ? decoder.decode() : decoder.decode(value, { stream: true });
    const lines = rest.split('\n');
    rest = lines.pop();
    lines.forEach(take);
    if (done) { take(rest); return last || { error: { code: 'closed', detail: '' } }; }
    if (last) { reader.cancel?.().catch?.(() => {}); return last; }
  }
}

// hold(entry) and flush(key): the page's 8-second undo. moveToReply(item, text) fills the answer box.
export function createAsk({ page, $, el, doc, hold, flush, moveToReply, getDetailMode }) {
  const t = (key, vars) => page.t(key, vars);
  const store = {
    get(key) { try { return localStorage.getItem(`sdlc-todo.${key}`) || ''; } catch { return ''; } },
    set(key, value) { try { localStorage.setItem(`sdlc-todo.${key}`, value); } catch { /* this window only */ } }
  };
  const talks = new Map();
  const talkOf = key => {
    if (!talks.has(key)) talks.set(key, { info: null, messages: [], loading: null, loadError: '', draft: '', typing: false, pending: null, error: null, clearing: false, clearTask: null, holdKey: '', again: [] });
    return talks.get(key);
  };
  // Open unless the person closed it. The old key ('askOpen') is not read: under it, never having opened meant closed.
  let open = store.get('askClosed') !== 'yes', chosen = store.get('askEngine');
  let clears = 0;
  let now = null, slot = null, markdown = null; // now: { key, item, yours, canReply } of the card on screen
  const section = $('ask'), field = $('ask-text');

  function load(key, id) {
    const talk = talkOf(key);
    return talk.loading ||= page.api(`/api/ask?id=${encodeURIComponent(id)}`).then(info => {
      talk.info = info || {};
      talk.loadError = '';
      // A question under way or a clear that can still be undone has newer messages than the server.
      const messages = Array.isArray(info?.messages) ? info.messages : [];
      if (!talk.pending && !talk.clearing && JSON.stringify(messages) !== JSON.stringify(talk.messages)) talk.messages = messages;
    }).catch(error => { talk.loadError = page.say(page.sourceOf(error)); })
      .finally(() => { talk.loading = null; render(); });
  }
  // Only a card whose section is open is read, and one card at a time: stepping fast through cards reads the one it stops on.
  let reading = false;
  function refresh() {
    if (!open || !now || reading) return;
    const { key, item } = now;
    reading = true;
    load(key, item.id).finally(() => { reading = false; if (now && now.key !== key) refresh(); });
  }
  const enginesOf = talk => Array.isArray(talk.info?.engines) ? talk.info.engines : [];
  // The window's choice when this card offers it, else the one used last for the card.
  const engineOf = talk => [chosen, talk.info?.engine, enginesOf(talk)[0]?.id].find(id => enginesOf(talk).some(engine => engine.id === id)) || '';
  const labelOf = (talk, id) => enginesOf(talk).find(engine => engine.id === id)?.label || id || '';
  // Whether a question may go to the AI first: yes, unless it is known to be off. A check that failed is no answer, and
  // "off" is looked at again, because the setting may have been added since.
  async function ready(key, id) {
    const talk = talkOf(key);
    if (!enginesOf(talk).length) await load(key, id);
    return !!talk.loadError || enginesOf(talk).length > 0;
  }
  function show(where, card) {
    if (slot !== where) { slot = where; where.append(section); }
    // A ticket link added meanwhile changes the key of the same card: its words and its question go along.
    if (now && now.item.id === card.item.id && now.key !== card.key && !talks.has(card.key)) {
      talks.set(card.key, talkOf(now.key));
      talks.delete(now.key);
      now = { ...now, key: card.key };
      refresh();
    }
    const changed = now?.key !== card.key;
    now = card;
    section.hidden = false;
    if (changed) { field.value = talkOf(card.key).draft; fit(); refresh(); }
    render();
  }
  function setOpen(next) {
    const opened = next && !open;
    open = next;
    store.set('askClosed', open ? 'no' : 'yes');
    if (opened) refresh();
    render();
  }

  // ---------- asking ----------
  const onScreen = talk => !!now && talkOf(now.key) === talk;
  // The field is folded until the person asks for it; words in it keep it open.
  const focusInput = () => ($('ask-form').hidden ? $('ask-own') : field).focus({ preventScroll: true });
  // An unanswered question goes back into the field; when the person is already writing another there, it waits beside it.
  const giveBack = (talk, text) => {
    if (talk.draft.trim() && talk.draft.trim() !== text) { if (!talk.again.includes(text)) talk.again.push(text); return; }
    talk.draft = text;
    if (onScreen(talk)) { field.value = talk.draft; fit(); }
  };
  async function send(key, item, text) {
    const talk = talkOf(key);
    text = text.trim().slice(0, 4000);
    if (!text) { focusInput(); return; }
    // One question at a time on a card: a second one waits in the field, untouched.
    if (talk.pending) { if (talk.draft.trim() !== text) { giveBack(talk, text); render(); } return; }
    const detail = getDetailMode?.() === 'dev' ? 'dev' : 'plain';
    const pending = talk.pending = { text, engine: engineOf(talk), steps: [], answer: '', stopped: false, controller: new AbortController() };
    talk.error = null;
    if (talk.draft.trim() === text) { talk.draft = ''; if (now?.key === key) { field.value = ''; fit(); } }
    const inside = section.contains?.(doc.activeElement) && doc.activeElement !== field;
    page.announce(t('ask.started', { engine: labelOf(talk, pending.engine) }));
    render();
    if (inside && now?.key === key) $('ask-stop').focus({ preventScroll: true });
    try {
      const cleared = await (flush(talk.holdKey) ?? talk.clearTask);
      // A question never goes into the conversation the person just asked to drop.
      if (cleared === false) throw new Error(t('ask.clearFailed'));
      const response = await page.raw('/api/ask', { body: { id: item.id, engine: pending.engine, text, lang: page.lang, detail }, signal: pending.controller.signal });
      if (!response.ok) throw await page.failure(response);
      const end = await readAsk(response, {
        step(step) { pending.steps.push(step); render(); },
        text(answer) { pending.answer = answer; render(); }
      });
      if (pending.stopped) giveBack(talk, text);
      else if (end.done) {
        talk.messages = [...talk.messages, { role: 'you', text, at: new Date().toISOString() }, { role: 'ai', engine: pending.engine, text: pending.answer, ...end.message }];
        page.announce(t('ask.finished'));
      } else fail(end.error);
    } catch (error) {
      if (pending.stopped) giveBack(talk, text);
      else fail({ code: '', detail: page.say(page.sourceOf(error)) });
    }
    function fail({ code, detail }) {
      giveBack(talk, text);
      talk.error = { code: errorCodes.includes(code) ? code : '', detail: typeof detail === 'string' ? detail : '' };
    }
    const stop = doc.activeElement === $('ask-stop');
    talk.pending = null;
    if (pending.stopped) page.announce(t('ask.stopped'));
    render();
    if (stop && onScreen(talk)) focusInput();
  }
  function stop() {
    const pending = now && talkOf(now.key).pending;
    if (!pending) return;
    pending.stopped = true;
    pending.controller.abort();
  }
  // Clearing waits like an answer: undo puts the conversation back, and nothing was sent.
  function clear() {
    const { key, item } = now, talk = talkOf(key), kept = talk.messages;
    const back = () => { talk.clearing = false; talk.messages = [...kept, ...talk.messages]; render(); };
    // Its own key: the card's can change while it waits.
    talk.holdKey = `ask:${++clears}`;
    hold({ key: talk.holdKey, text: t('undo.cleared'), undo: back,
      send: options => talk.clearTask = page.api('/api/ask', { id: item.id, op: 'clear' }, options)
        .then(() => { talk.clearing = false; return true; }, error => { back(); page.showError(page.sourceOf(error)); return false; })
        .finally(() => { talk.clearTask = null; }) });
    talk.clearing = true;
    talk.messages = [];
    talk.error = null;
    render();
    focusInput();
  }

  // ---------- drawing ----------
  // Each part is rebuilt only when what it shows changed, so live updates keep focus, the caret and a selection.
  // Values are compared as they are: a conversation is replaced, never changed in place.
  const once = (node, values, draw) => {
    const shown = [page.lang, ...values];
    if (node._shown?.length === shown.length && shown.every((value, i) => value === node._shown[i])) return;
    node._shown = shown;
    draw();
  };
  const button = (className, text, act) => {
    const node = el('button', className, text);
    node.type = 'button';
    node.addEventListener('click', act);
    return node;
  };
  function fit() {
    if (globalThis.CSS?.supports?.('field-sizing', 'content') !== false) return;
    field.style.height = 'auto';
    field.style.height = `${field.scrollHeight + 2}px`;
  }
  function fill(node, text) {
    if (markdown) { node.innerHTML = markdown.renderMarkdown(text); markdown.addCopyButtons(node, { t, announce: page.announce }); return; }
    node.textContent = text;
    import('./markdown.js').then(module => { markdown = module; fill(node, text); }).catch(() => {});
  }
  function stepText(step) {
    const kind = stepKinds.includes(step?.kind) ? step.kind : 'think';
    return t(`ask.step.${kind}`, { name: typeof step?.name === 'string' ? step.name : '' });
  }
  function exchange(talk, message, canReply) {
    if (message.role !== 'ai') return [el('p', 'ask-q', message.text)];
    const body = el('div', 'ask-a artifact');
    fill(body, message.text);
    const read = Array.isArray(message.read) ? message.read.filter(name => typeof name === 'string') : [];
    const meta = [labelOf(talk, message.engine), read.length ? t('ask.read', { names: read.join(', ') }) : '', message.where || '',
      Number.isFinite(message.seconds) ? t('ask.seconds', { count: message.seconds }) : ''].filter(Boolean).join(' · ');
    const parts = [body, el('p', 'ask-meta', meta)];
    if (canReply) {
      const move = button('secondary ask-move', t('ask.move'), () => {
        const selection = globalThis.getSelection?.();
        const picked = selection && !selection.isCollapsed && body.contains(selection.anchorNode) && body.contains(selection.focusNode) ? String(selection).trim() : '';
        moveToReply(now.item, picked || (body.querySelector('p')?.textContent || body.textContent).trim());
      });
      // Pressing the button must not drop the text the person selected.
      move.addEventListener('mousedown', event => event.preventDefault());
      parts.push(move);
    }
    return parts;
  }
  function render() {
    if (!now) return;
    const talk = talkOf(now.key), engines = enginesOf(talk), pending = talk.pending, on = engines.length > 0;
    $('ask-toggle').setAttribute('aria-expanded', String(open));
    $('ask-body').hidden = !open;
    const off = !talk.info || on ? '' : ['missing', 'invalid'].includes(talk.info.off) ? talk.info.off : 'config';
    const note = talk.loadError && !on ? t('ask.loadFailed', { message: talk.loadError }) : !talk.info ? t('ask.loading') :
      off ? t(`ask.off.${off}`, { error: String(talk.info.error || '') }) : '';
    $('ask-note').hidden = !note;
    $('ask-note').textContent = note;
    $('ask-how').hidden = off !== 'config' && off !== 'invalid';
    once($('ask-snippet'), [off], () => { if (!$('ask-how').hidden) fill($('ask-snippet'), `\`\`\`json\n${configSnippet}\n\`\`\``); });
    $('ask-retry').hidden = on || (!off && !talk.loadError);
    $('ask-on').hidden = !on;
    const names = JSON.stringify(engines.map(({ id, label }) => [id, label]));
    $('ask-engines').hidden = engines.length < 2;
    once($('ask-engines'), [names], () => $('ask-engines').replaceChildren(...engines.map(engine => {
      const node = button('', String(engine.label || engine.id), () => { chosen = engine.id; store.set('askEngine', chosen); render(); });
      node.dataset.engine = engine.id;
      return node;
    })));
    const picked = engineOf(talk);
    for (const node of $('ask-engines').children) node.setAttribute('aria-pressed', String(node.dataset.engine === picked));
    const detail = getDetailMode?.() === 'dev' ? 'dev' : 'plain';
    const modeHint = $('ask-mode-hint');
    if (modeHint) {
      modeHint.hidden = detail !== 'dev';
      modeHint.textContent = detail === 'dev' ? t('ask.modeDev') : '';
    }
    const kind = now.yours ? (detail === 'dev' ? 'devYours' : 'yours') : (detail === 'dev' ? 'devOthers' : 'others');
    once($('ask-named'), [kind], () => $('ask-named').replaceChildren(...named[kind].map(name => {
      const text = t(`ask.named.${name}`);
      return button('secondary', text, () => send(now.key, now.item, text));
    })));
    for (const node of $('ask-named').children) node.disabled = !!pending;
    if (talk.draft.trim()) talk.typing = true;
    // Words given back unfold the field under a focused "own words" button: focus follows rather than falling to the page.
    const unfolding = talk.typing && doc.activeElement === $('ask-own');
    $('ask-form').hidden = !talk.typing;
    $('ask-own').hidden = talk.typing;
    $('ask-own').setAttribute('aria-expanded', String(talk.typing));
    if (unfolding) field.focus({ preventScroll: true });
    $('ask-send').disabled = !!pending;
    const failed = talk.error;
    $('ask-error').hidden = !failed;
    const words = !failed ? '' : failed.code ? t(`ask.error.${failed.code}`, { detail: failed.detail }) : t('ask.error.other', { detail: failed.detail });
    if ($('ask-error').textContent !== words) $('ask-error').textContent = words;
    $('ask-again').hidden = !talk.again.length;
    $('ask-again-text').textContent = talk.again[0] || '';
    $('ask-again-send').disabled = !!pending;
    // The question under way, with its last steps or the answer so far. The newest exchange is right under the field.
    $('ask-pending').hidden = !pending;
    $('ask-pending-q').textContent = pending?.text || '';
    $('ask-steps').textContent = !pending ? '' : pending.steps.length ? pending.steps.slice(-3).map(stepText).join(' · ') : t('ask.waiting');
    once($('ask-partial'), [pending?.answer || ''], () => { if (pending?.answer) fill($('ask-partial'), pending.answer); else $('ask-partial').replaceChildren(); });
    once($('ask-log'), [now.key, talk.messages, now.canReply, names], () => {
      const pairs = [];
      for (const message of talk.messages) {
        if (message?.role !== 'ai' || !pairs.length) pairs.push(el('div', 'ask-pair'));
        pairs.at(-1).append(...exchange(talk, { ...message, text: String(message?.text ?? '') }, now.canReply));
      }
      $('ask-log').replaceChildren(...pairs.reverse());
    });
    $('ask-clear').hidden = !talk.messages.length || !!pending || !on;
  }

  // ---------- controls ----------
  $('ask-toggle').addEventListener('click', () => setOpen(!open));
  $('ask-own').addEventListener('click', () => { if (!now) return; talkOf(now.key).typing = true; render(); field.focus(); });
  $('ask-retry').addEventListener('click', () => { if (now) load(now.key, now.item.id); });
  $('ask-stop').addEventListener('click', stop);
  $('ask-again-drop').addEventListener('click', () => { talkOf(now.key).again.shift(); render(); focusInput(); });
  $('ask-again-send').addEventListener('click', () => { const talk = talkOf(now.key), text = talk.again.shift(); if (text) send(now.key, now.item, text); });
  $('ask-clear').addEventListener('click', clear);
  $('ask-form').addEventListener('submit', event => { event.preventDefault(); if (now) send(now.key, now.item, field.value); });
  field.addEventListener('input', () => { if (now) talkOf(now.key).draft = field.value; fit(); });
  // Enter asks, Shift+Enter breaks the line, and an Enter that confirms a Hangul (IME) syllable never sends.
  field.addEventListener('keydown', event => {
    if (event.key !== 'Enter' || event.shiftKey) return;
    event.preventDefault();
    if (event.isComposing || event.keyCode === 229) return;
    $('ask-form').requestSubmit();
  });

  return {
    show, ready, render,
    focus() {
      if (now) talkOf(now.key).typing = true;
      setOpen(true);
      const key = now?.key, put = () => ($('ask-on').hidden ? $('ask-toggle') : field).focus();
      put();
      section.scrollIntoView?.({ block: 'nearest' });
      // The field appears once the card's engines are known.
      if (key && !talkOf(key).info) load(key, now.item.id).then(() => { if (now?.key === key && doc.activeElement === $('ask-toggle')) put(); });
    },
    // Null when no AI can be asked now; the section says why, and the words stay where they were typed.
    ask(key, item, text) {
      setOpen(true);
      section.scrollIntoView?.({ block: 'nearest' });
      return enginesOf(talkOf(key)).length ? send(key, item, text) : null;
    },
    // A question typed, or under way and not kept by the server yet.
    busy: () => [...talks.values()].some(talk => talk.pending || talk.draft.trim() || talk.again.length),
    take: () => [...talks].map(([key, talk]) => [key, [talk.pending?.text, ...talk.again, talk.draft].filter(part => part?.trim()).join('\n')]).filter(([, text]) => text),
    // Words for a card that went away are shown once; nothing unreachable keeps the window.
    prune(keys) {
      for (const [key, talk] of [...talks]) {
        if (keys.has(key) || talk.pending || key === now?.key && keys.size && page.items.some(item => item.id === now.item.id)) continue;
        talks.delete(key);
        page.lostWords([...talk.again, talk.draft].filter(part => part.trim()).join(' / '));
        if (now?.key === key) { now = null; field.value = ''; section.hidden = true; }
      }
    },
    put(key, text) { talkOf(key).draft = text; if (now?.key === key) { field.value = text; fit(); render(); } }
  };
}
