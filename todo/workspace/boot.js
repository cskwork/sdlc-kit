// Runs before the first paint (a classic script in <head>, never inline: the page's CSP forbids inline code).
// It applies the last-known theme, menu dock, menu form and density so the screen does not flash, and marks a
// standalone detail window (/?window=task|bot|org|settings). workspace.json stays the source of truth; this
// cache holds only those four display choices, never the token.
(function () {
  var root = document.documentElement;
  var schemes = { bone: 'light', obsidian: 'dark', cyberpunk: 'dark', system: 'light dark' };
  var allowed = {
    theme: Object.keys(schemes),
    dock: ['left', 'right', 'bottom', 'top'],
    form: ['expanded', 'slim', 'compact'],
    density: ['cozy', 'standard', 'dense']
  };
  var fallback = { theme: 'bone', dock: 'left', form: 'slim', density: 'standard' };
  var saved = {};
  try { saved = JSON.parse(localStorage.getItem('sdlc-workspace-view') || '{}') || {}; } catch (e) { saved = {}; }
  root.lang = saved.lang === 'ko' ? 'ko' : 'en';
  for (var key in allowed) {
    var value = saved[key];
    root.dataset[key] = allowed[key].indexOf(value) >= 0 ? value : fallback[key];
  }
  var meta = document.querySelector('meta[name="color-scheme"]');
  if (meta) meta.setAttribute('content', schemes[root.dataset.theme]);
  var kind = new URLSearchParams(location.search).get('window');
  if (['task', 'bot', 'org', 'settings'].indexOf(kind) >= 0) root.dataset.window = kind;
})();
