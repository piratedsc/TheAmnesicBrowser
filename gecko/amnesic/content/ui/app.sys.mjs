const ENGINE_LOGOS = 'chrome://amnesic/content/engines/';

// Draws the state sent by window.sys.mjs and sends commands back.

/** Brings the interface in `shadow` to life; returns { render, focusAddress }. */
export function start(shadow, send) {
const $ = (id) => shadow.getElementById(id);
const document = shadow.ownerDocument;
const root = $('root');
const address = $('q');
let state = null;
let shownPanel = null;

function element(tag, className, text) {
  const e = document.createElement(tag);
  if (className) e.className = className;
  if (text !== undefined) e.textContent = text;
  return e;
}

// State arrives at any time, even between the press and the release of a click, and replacing a
// pressed element would lose the click. So lists are only rebuilt when their content changes...
const built = {};
function fill(id, content, build) {
  const key = JSON.stringify(content);
  if (built[id] === key) return;
  built[id] = key;
  $(id).replaceChildren(...build());
}

// ...and tabs keep their element for life.
const chips = new Map();
function chipFor(id) {
  if (!chips.has(id)) {
    const chip = element('div', 'tab');
    const close = element('button', '', '×');
    close.onmousedown = (e) => e.stopPropagation();
    close.onclick = () => send('closeTab', { id });
    chip.onmousedown = (e) => { if (e.button === 0) send('activate', { id }); };
    chip.append(element('span'), close);
    chips.set(id, chip);
  }
  return chips.get(id);
}

function renderTabs(s) {
  for (const [id, chip] of chips) {
    if (!s.tabs.some((tab) => tab.id === id)) { chip.remove(); chips.delete(id); }
  }
  for (const tab of s.tabs) {
    const chip = chipFor(tab.id);
    chip.className = tab.id === s.active ? 'tab on' : 'tab';
    chip.firstElementChild.textContent = tab.title;
    if (!chip.isConnected) $('tabs').append(chip); // new tabs always come last
  }
}

function render(s) {
  state = s;
  const t = (key) => s.strings[key] || key;
  const engine = s.engines[s.engine];

  root.lang = s.lang;
  root.dir = s.lang === 'ar' ? 'rtl' : 'ltr';
  $('title').textContent = t('app.name');
  for (const e of shadow.querySelectorAll('[data-tip]')) e.title = t(e.dataset.tip);
  $('maximize').title = t(s.maximized ? 'win.restore' : 'win.max');

  renderTabs(s);

  $('back').disabled = !s.back;
  $('forward').disabled = !s.forward;
  if (shadow.activeElement !== address || !document.hasFocus()) address.value = s.display;
  address.placeholder = t('search.placeholder').replace('{0}', engine.name);
  address.title = address.placeholder;
  $('engine').title = engine.name;
  $('engine').firstElementChild.src = ENGINE_LOGOS + engine.logo;

  $('menu').hidden = !s.engineMenu;
  if (s.engineMenu) {
    $('menu-title').textContent = t('search.thisTime');
    fill('menu-list', s.engine, () => s.engines.map((e, id) => {
      const row = element('button', id === s.engine ? 'on' : '');
      const logo = element('img');
      logo.src = ENGINE_LOGOS + e.logo;
      row.append(logo, e.name);
      row.onclick = () => send('engine', { id });
      return row;
    }));
    const at = $('engine').getBoundingClientRect();
    const rtl = s.lang === 'ar';
    $('menu').style.top = at.bottom + 8 + 'px';
    $('menu').style.left = rtl ? 'auto' : at.left - 8 + 'px';
    $('menu').style.right = rtl ? root.clientWidth - at.right - 8 + 'px' : 'auto';
  }

  $('overlay').hidden = !s.panel;
  if (s.panel) {
    $('panel-title').textContent = t('lang.title');
    $('panel-body').textContent = t('lang.desc');
    fill('languages', s.lang, () => s.languages.map((id) => {
      const choice = element('button', id === s.lang ? 'on' : '', t('lang.' + id));
      choice.onclick = () => send('lang', { v: id });
      return choice;
    }));
    if (shownPanel !== s.panel) $('panel-scroll').scrollTop = 0;
  }
  shownPanel = s.panel;
}

for (const e of shadow.querySelectorAll('[data-c]')) {
  e.addEventListener('click', () => send(e.dataset.c, { v: e.dataset.v || '' }));
}

// Address bar: short form when idle, full address while editing.
address.addEventListener('focus', () => {
  $('address').classList.add('focus');
  if (state && state.url) address.value = state.url;
  address.select();
});
address.addEventListener('blur', () => {
  $('address').classList.remove('focus');
  if (state && state.url && address.value.trim()) address.value = state.display;
});
address.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.isComposing) send('go', { v: address.value });
});

// Holding Enter or Space on a button must act once, not once per key repeat.
root.addEventListener('keydown', (e) => {
  if (e.repeat && (e.key === 'Enter' || e.key === ' ') && e.target.closest('button')) e.preventDefault();
}, true);

// A press anywhere else closes the engine menu.
root.addEventListener('mousedown', (e) => {
  if (e.button === 0 && state?.engineMenu && !e.target.closest('#menu, #engine')) send('closeMenu');
}, true);
$('shade').addEventListener('mousedown', () => send('panel'));
$('tabstrip').addEventListener('wheel', (e) => { $('tabstrip').scrollLeft += e.deltaY; }, { passive: true });

return {
  render,
  focusAddress() {
    address.focus();
    address.select();
  },
};
}
