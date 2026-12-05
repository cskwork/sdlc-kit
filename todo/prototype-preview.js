(() => {
  const config = JSON.parse(document.getElementById('prototype-state').textContent);
  const host = document.querySelector('[data-prototype-host]');
  const surface = host.attachShadow({ mode: 'open' });
  surface.append(document.getElementById('prototype-feature').content.cloneNode(true));
  const state = Object.assign(Object.create(null), config);
  const panels = [...surface.querySelectorAll('[data-proto-version]')];
  const switches = [...document.querySelectorAll('[data-prototype-switch]')];
  const bound = [...surface.querySelectorAll('[data-proto-bind]')];
  const conditional = [...surface.querySelectorAll('[data-proto-when]')].map(node => [node, JSON.parse(node.dataset.protoWhen)]);
  const dynamic = [...surface.querySelectorAll('[data-proto-text]')];
  let version;

  function csvField(value) {
    const text = String(value);
    const safe = /^[\s\uFEFF]*[=+@-]|^[\t\r\n]/.test(text) ? "'" + text : text;
    return '"' + safe.replaceAll('"', '""') + '"';
  }
  function expand(text) {
    return text.replace(/\{\{([a-zA-Z][\w-]*)\}\}/g, (_, key) => String(state[key] ?? ''));
  }
  function matches(conditions) {
    return conditions.every(({ key, equals, contains }) => {
      const current = String(state[key] ?? '');
      return contains === undefined
        ? equals.some(value => String(value) === current)
        : expand(contains).toLocaleLowerCase().includes(current.toLocaleLowerCase());
    });
  }
  function render() {
    for (const panel of panels) panel.hidden = panel.dataset.protoVersion !== version;
    for (const button of switches) button.setAttribute('aria-pressed', String(button.dataset.prototypeSwitch === version));
    for (const [node, conditions] of conditional) node.hidden = !matches(conditions);
    for (const node of dynamic) node.textContent = expand(node.dataset.protoText);
    for (const control of bound) {
      const value = state[control.dataset.protoBind] ?? '';
      if (control.type === 'checkbox') control.checked = value === true;
      else if (control.type === 'radio') control.checked = control.value === String(value);
      else if (control.value !== String(value)) control.value = String(value);
    }
  }
  function show(next, updateUrl = false) {
    version = next;
    render();
    if (updateUrl) {
      // A standalone file can remember its view in the URL. An opaque iframe may have no usable history.
      try { history.replaceState(null, '', '#'+ next); } catch { /* still switch the preview */ }
    }
  }
  function download({ filename, content, rows }) {
    const extension = filename.slice(-4).toLowerCase();
    const stem = expand(filename.slice(0, -4)).replace(/[^\p{L}\p{N}._ -]+/gu, '-').replace(/^\.+/, '').slice(0, 116);
    const csv = extension === '.csv';
    const text = csv ? '\uFEFF' + rows.map(row => row.map(field => csvField(expand(field))).join(',')).join('\r\n') + '\r\n' : expand(content);
    const name = (stem || 'prototype') + extension;
    if (parent !== window) {
      parent.postMessage({ type: 'sdlc-prototype-data-download', filename: name, text }, '*');
      return;
    }
    const url = URL.createObjectURL(new Blob([text], { type: csv ? 'text/csv;charset=utf-8' : 'text/plain;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = name;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
  }
  function act(node, trusted) {
    for (const action of JSON.parse(node.dataset.protoActions || '[]')) {
      if (!matches(action.when)) continue;
      if (action.op === 'set') state[action.key] = typeof action.value === 'string' ? expand(action.value) : action.value;
      else if (action.op === 'toggle') state[action.key] = !state[action.key];
      else if (action.op === 'cycle') {
        const at = action.values.indexOf(state[action.key]);
        state[action.key] = action.values[(at + 1) % action.values.length];
      } else if (action.op === 'download' && trusted) download(action);
    }
  }

  for (const button of switches) button.addEventListener('click', () => show(button.dataset.prototypeSwitch, true));
  document.querySelector('[data-prototype-comparison]').addEventListener('keydown', event => {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    const index = ['Home', 'ArrowLeft'].includes(event.key) ? 0 : 1;
    switches[index].focus();
    show(switches[index].dataset.prototypeSwitch, true);
  });
  surface.addEventListener('click', event => {
    const button = event.target.closest('button[data-proto-actions]');
    if (button) { act(button, event.isTrusted); render(); }
  });
  for (const control of bound) {
    const update = () => {
      if (control.type === 'radio' && !control.checked) return;
      state[control.dataset.protoBind] = control.type === 'checkbox' ? control.checked : control.value;
    };
    control.addEventListener('input', () => { update(); render(); });
    control.addEventListener('change', event => { update(); act(control, event.isTrusted); render(); });
  }
  show(location.hash === '#as-is' ? 'as-is' : 'to-be');
})();
