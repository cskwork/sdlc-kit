// The score demo on the front page: draws the controls once, then shows what the rules decide.
import { LAB_COPY } from './copy.mjs';
import { score, scoreLines } from './rules.mjs';
import * as lab from './state.mjs';

const OUTCOMES = ['pass', 'code', 'plan', 'blocked'];
const DESTINATIONS = ['plan', 'build', 'deliver', 'human'];

function element(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [name, value] of Object.entries(props)) name in node ? node[name] = value : node.setAttribute(name, value);
  node.append(...children);
  return node;
}

// Returns a function that redraws every word in the given language.
export function mountLab(root, language) {
  let state = lab.preset(lab.FIRST_PRESET), active = lab.FIRST_PRESET, copy = LAB_COPY[language];
  const change = (next, name = null) => { state = next; active = name; update(); };

  // ---------- controls ----------
  const presets = Object.keys(lab.PRESETS).map(name => ({ name, button: element('button', { type: 'button', className: 'chip', onclick: () => change(lab.preset(name), name) }) }));
  const presetsTitle = element('h3', { id: 'lab-presets' });
  const resultsTitle = element('h3', { id: 'lab-results' });
  const rows = state.rows.map(({ id }) => {
    const name = element('p', { className: 'lab-name' });
    const options = OUTCOMES.map(value => element('option', { value }));
    const outcome = element('select', { onchange: () => change(lab.setOutcome(state, id, outcome.value)) }, ...options);
    const must = element('input', { type: 'checkbox', onchange: () => change(lab.setMust(state, id, must.checked)) });
    const mustText = element('span'), mustLabel = element('label', { className: 'check' }, must, mustText);
    const repeat = element('input', { type: 'checkbox', onchange: () => change(lab.setFailedBefore(state, id, repeat.checked)) });
    const repeatText = element('span'), repeatLabel = element('label', { className: 'check' }, repeat, repeatText);
    const item = element('li', {}, element('b', { textContent: id }), name, element('div', { className: 'lab-controls' }, outcome, mustLabel, repeatLabel));
    return { id, item, name, options, outcome, must, mustText, mustLabel, repeat, repeatText, repeatLabel };
  });
  const stepper = (read, write, max) => {
    const label = element('span'), value = element('output');
    const step = by => element('button', { type: 'button', onclick: () => { const next = read(state) + by; if (next >= 0 && next <= max) change(write(state, next)); } });
    const less = step(-1), more = step(1);
    less.textContent = '−'; more.textContent = '+';
    const node = element('div', { className: 'stepper' }, label, element('div', {}, less, value, more));
    const draw = text => {
      label.textContent = text; value.textContent = read(state);
      less.setAttribute('aria-label', copy.less(text)); more.setAttribute('aria-label', copy.more(text));
      // aria-disabled keeps the focus on the button when it reaches its limit.
      less.setAttribute('aria-disabled', read(state) <= 0); more.setAttribute('aria-disabled', read(state) >= max);
    };
    return { node, draw };
  };
  const extra = stepper(s => s.extra, lab.setExtra, lab.MAX_EXTRA);
  const build = stepper(s => s.returns.build, (s, n) => lab.setReturns(s, 'build', n), 3);
  const plan = stepper(s => s.returns.plan, (s, n) => lab.setReturns(s, 'plan', n), 3);
  const reset = element('button', { type: 'button', className: 'quiet', onclick: () => change(lab.preset(lab.FIRST_PRESET), lab.FIRST_PRESET) });

  // ---------- result ----------
  const resultTitle = element('h3');
  const destinations = DESTINATIONS.map(route => ({ route, node: element('li') }));
  const headline = element('p', { className: 'lab-headline' }), reason = element('p', { className: 'lab-reason' });
  const outputTitle = element('p', { className: 'lab-output-title' }), output = element('code');

  // On a phone the result can be off the screen, so its headline follows the reader from the first example to the last control. Screen readers hear the status instead.
  const echoLabel = element('span'), echo = element('b');
  const echoLine = element('p', { className: 'lab-echo', 'aria-hidden': 'true' }, echoLabel, echo);

  root.replaceChildren(
    element('div', { className: 'lab-presets' }, presetsTitle, element('div', { className: 'chips', role: 'group', 'aria-labelledby': 'lab-presets' }, ...presets.map(({ button }) => button))),
    element('div', { className: 'lab-input' }, element('div', { className: 'lab-head' }, resultsTitle, reset),
      element('ol', { className: 'lab-rows', 'aria-labelledby': 'lab-results' }, ...rows.map(row => row.item)),
      element('div', { className: 'steppers' }, extra.node, build.node, plan.node)),
    element('div', { className: 'lab-result' }, resultTitle, element('ul', { className: 'lab-track' }, ...destinations.map(({ node }) => node)),
      element('div', { role: 'status' }, headline, reason),
      outputTitle, element('pre', { tabIndex: 0 }, output)),
    echoLine);
  // It leaves while the headline itself is in view.
  new IntersectionObserver(([entry]) => echoLine.classList.toggle('off', entry.isIntersecting)).observe(headline);

  function update() {
    const result = { ...score(lab.toResults(state), state.returns), returns: state.returns };
    presetsTitle.textContent = copy.presets; resultsTitle.textContent = copy.results; reset.textContent = copy.reset;
    for (const { name, button } of presets) { button.textContent = copy.preset[name]; button.setAttribute('aria-pressed', name === active); }
    for (const view of rows) {
      const item = state.rows.find(other => other.id === view.id), last = lab.isLastMust(state, view.id);
      view.name.textContent = copy.scenario[view.id];
      view.options.forEach(option => { option.textContent = copy.outcome[option.value]; });
      view.outcome.value = item.outcome; view.outcome.setAttribute('aria-label', copy.outcomeLabel(view.id));
      view.item.dataset.outcome = item.outcome;
      view.mustText.textContent = copy.must; view.must.checked = item.must; view.must.disabled = last;
      view.mustLabel.title = last ? copy.lastMust : '';
      view.repeatText.textContent = copy.repeat; view.repeat.checked = item.failedBefore; view.repeatLabel.hidden = !lab.showsRepeat(item);
    }
    extra.draw(copy.extra); build.draw(copy.build); plan.draw(copy.plan);

    const [title, text] = copy.verdict[result.rule];
    resultTitle.textContent = echoLabel.textContent = copy.decision;
    headline.textContent = echo.textContent = title;
    reason.textContent = typeof text === 'function' ? text(result) : text;
    headline.dataset.route = result.route;
    for (const { route, node } of destinations) {
      node.textContent = copy.destination[route];
      route === result.route ? node.setAttribute('aria-current', 'true') : node.removeAttribute('aria-current');
      node.dataset.route = route;
    }
    outputTitle.textContent = copy.output; output.textContent = scoreLines(result).join('\n');
  }
  update();
  return next => { copy = LAB_COPY[next]; update(); };
}
