'use strict';

const icons = {
  layers: '<path d="m12 3 9 5-9 5-9-5 9-5Z"/><path d="m3 12 9 5 9-5M3 16l9 5 9-5"/>',
  bell: '<path d="M18 8a6 6 0 0 0-12 0c0 7-3 8-3 8h18s-3-1-3-8m-8 12a2 2 0 0 0 4 0"/>',
  hourglass: '<path d="M6 2h12M6 22h12M7 2v4a4 4 0 0 0 1.5 3.1L12 12l3.5-2.9A4 4 0 0 0 17 6V2M7 22v-4a4 4 0 0 1 1.5-3.1L12 12l3.5 2.9A4 4 0 0 1 17 18v4"/>',
  archive: '<rect x="3" y="4" width="18" height="5" rx="1"/><path d="M5 9v10a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V9m-9 4h4"/>',
  radio: '<circle cx="12" cy="12" r="2"/><path d="M8.5 8.5a5 5 0 0 0 0 7m7-7a5 5 0 0 1 0 7M5 5a10 10 0 0 0 0 14M19 5a10 10 0 0 1 0 14"/>',
  plus: '<path d="M12 5v14M5 12h14"/>', search: '<circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 4 4"/>',
  chevron: '<path d="m6 9 6 6 6-6"/>', arrow: '<path d="M5 12h14m-6-6 6 6-6 6"/>', back: '<path d="M19 12H5m6 6-6-6 6-6"/>',
  promise: '<path d="M10 13a4 4 0 0 0 6 0l3-3a4 4 0 0 0-6-6l-1 1m2 6a4 4 0 0 0-6 0l-3 3a4 4 0 0 0 6 6l1-1"/>',
  decision: '<path d="M5 5h8a3 3 0 0 1 0 6h-2a3 3 0 0 0 0 6h8m-4-4 4 4-4 4M5 5l3-3M5 5l3 3"/>',
  question: '<circle cx="12" cy="12" r="9"/><path d="M9.1 9a3 3 0 1 1 5.1 2.1c-1 .8-2.2 1.2-2.2 2.9m0 3h.01"/>',
  'follow-up': '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M7 3v4m10-4v4M3 10h18m-12 5h6"/>',
  email: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="m4 7 8 6 8-6"/>',
  price: '<path d="M3 3v18h18M7 16l4-5 4 3 5-7m-5 0h5v5"/>',
  check: '<path d="m5 12 4 4L19 6"/>', edit: '<path d="m14 6 4 4m-13 9 1-5L16 4a2.8 2.8 0 0 1 4 4L10 18l-5 1Z"/>',
  x: '<path d="m6 6 12 12m0-12L6 18"/>', flask: '<path d="M9 3h6m-5 0v7l-5 8a2 2 0 0 0 2 3h10a2 2 0 0 0 2-3l-5-8V3M8 14h8"/>',
  link: '<path d="M13 4h7v7m0-7-9 9m6 1v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V8a1 1 0 0 1 1-1h5"/>'
};

const viewDetails = {
  all: ['All loops', 'Promises, questions, and decisions still in motion.'],
  ready: ['Ready', 'The event you were waiting for has arrived.'],
  waiting: ['Waiting', 'Loops still waiting for an answer, an event, or a date.'],
  done: ['Archive', 'Loops you’ve closed or dismissed.']
};
const typeLabels = { promise: 'Assistant promise', question: 'Unanswered question', decision: 'Pending decision', 'follow-up': 'Follow-up' };
const statusLabels = { ready: 'Ready', waiting: 'Waiting', open: 'Open', closed: 'Closed', dismissed: 'Dismissed' };
const triggerLabels = { '': 'No trigger', email: 'Email arrives', price: 'Price moves', event: 'Named event arrives', deadline: 'Deadline approaches' };
const priceLabels = { below: 'Falls below', above: 'Goes above', 'crosses-below': 'Crosses below', 'crosses-above': 'Crosses above', change: 'Changes' };
const $ = selector => document.querySelector(selector);
const byId = id => document.getElementById(id);
const token = $('meta[name="loose-ends-token"]').content;
const state = { view: 'all', loops: [], sources: {}, selected: null, mobileDetail: false,
  sample: new URLSearchParams(location.search).get('sample') === '1', query: '', type: '', loaded: false };

function icon(name) {
  const outer = document.createElement('span');
  outer.setAttribute('aria-hidden', 'true');
  outer.innerHTML = `<svg viewBox="0 0 24 24">${icons[name] || icons.layers}</svg>`;
  return outer;
}

function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [name, value] of Object.entries(attrs)) if (value != null) node.setAttribute(name, value);
  node.append(...children.flat().filter(value => value != null && value !== false));
  return node;
}

function button(label, className, iconName, fn) {
  const node = el('button', { type: 'button', class: className }, iconName && icon(iconName), label);
  node.addEventListener('click', fn);
  return node;
}

function chip(status) { return el('span', { class: `chip ${status}` }, el('i', { class: 'chip-dot', 'aria-hidden': 'true' }), statusLabels[status]); }
function kindIcon(type) { return el('span', { class: `kind-icon ${type}` }, icon(type)); }
function timeText(value, full = false) {
  const date = new Date(value);
  const options = { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' };
  if (full || date.getFullYear() !== new Date().getFullYear()) options.year = 'numeric';
  return new Intl.DateTimeFormat(undefined, options).format(date);
}
function briefTime(value) { return new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' }).format(new Date(value)); }
function timeTag(value, full = false) { return el('time', { datetime: value, title: timeText(value, true) }, full ? timeText(value) : briefTime(value)); }
function sourceLink(url, label) {
  if (!url) return null;
  try { if (!['https:', 'http:', 'codex:'].includes(new URL(url).protocol)) return null; } catch { return null; }
  return el('a', { href: url, target: '_blank', rel: 'noopener noreferrer' }, label);
}

function deadlineText(deadline) {
  const minutes = deadline.leadMinutes;
  const lead = minutes % 1440 === 0 ? `${minutes / 1440} ${minutes === 1440 ? 'day' : 'days'}`
    : minutes % 60 === 0 ? `${minutes / 60} ${minutes === 60 ? 'hour' : 'hours'}` : `${minutes} minutes`;
  return minutes ? `${lead} before ${timeText(deadline.at)}` : `At ${timeText(deadline.at)}`;
}

function condition(trigger) {
  if (!trigger) return 'Waiting for an answer or a manual update.';
  let label;
  switch (trigger.kind) {
    case 'email': label = `Email from ${trigger.sender} matching ${trigger.terms.map(term => `“${term}”`).join(' and ')}`; break;
    case 'price': label = `${trigger.subject} ${priceLabels[trigger.direction].toLowerCase()}${trigger.direction === 'change' ? '' : ` ${trigger.currency} ${trigger.threshold}`}`; break;
    case 'event': label = `${trigger.name} for ${trigger.subject}`; break;
    case 'deadline': return deadlineText(trigger);
  }
  return trigger.fallbackDeadline ? `${label} · or ${deadlineText(trigger.fallbackDeadline).toLowerCase()}` : label;
}

function note(loop) {
  if (loop.status === 'ready') {
    const reason = loop.timeline.findLast(item => item.kind === 'triggered');
    if (reason?.event?.kind === 'email') return 'Matching email arrived';
    if (reason?.event?.kind === 'price') return `Latest price · ${reason.event.currency} ${reason.event.price}`;
    if (reason?.event?.kind === 'deadline') return 'Deadline trigger reached';
    return reason?.text || 'Ready for review';
  }
  if (loop.status === 'waiting') return condition(loop.trigger);
  return loop.receipt.source || typeLabels[loop.type];
}

async function request(path, options = {}) {
  let url = path;
  if (state.sample) url += '?sample=1';
  const result = await fetch(url, { method: options.method || 'GET', headers: {
    Authorization: `Bearer ${token}`, ...(options.body && { 'Content-Type': 'application/json' })
  }, body: options.body && JSON.stringify(options.body) });
  const value = await result.json();
  if (!result.ok) throw new Error(value.error || 'Something went wrong.');
  return value;
}

let toastTimer, refreshCounter = 0;
function message(text) {
  clearTimeout(toastTimer);
  byId('toast').textContent = text;
  byId('toast').hidden = false;
  toastTimer = setTimeout(() => { byId('toast').hidden = true; }, 4500);
}

async function refresh() {
  const requestNumber = ++refreshCounter;
  try {
    const result = await request('/api/ledger');
    if (requestNumber !== refreshCounter) return;
    const changed = !state.loaded || JSON.stringify(state.loops) !== JSON.stringify(result.loops);
    state.loops = result.loops;
    state.sources = result.sources;
    state.loaded = true;
    if (changed) render();
    if (byId('source-dialog').open) updateSources();
  } catch (error) { if (requestNumber === refreshCounter) message(error.message); }
}

function shown() {
  const active = state.loops.filter(loop => !['closed', 'dismissed'].includes(loop.status));
  const pool = state.view === 'all' ? active : state.view === 'done' ? state.loops.filter(loop => !active.includes(loop))
    : active.filter(loop => state.view === 'waiting' ? ['waiting', 'open'].includes(loop.status) : loop.status === 'ready');
  return pool.filter(loop => (!state.type || loop.type === state.type) && (!state.query ||
    `${loop.title} ${loop.receipt.text} ${loop.receipt.source || ''} ${note(loop)}`.toLowerCase().includes(state.query)));
}

function empty(iconName, title, text, action) {
  return el('div', { class: 'empty' }, el('span', { class: 'kind-icon' }, icon(iconName)), el('h2', {}, title), el('p', {}, text), action);
}

function render() {
  const [title, subtitle] = viewDetails[state.view];
  byId('page-title').textContent = title;
  byId('crumb').textContent = title;
  byId('page-subtitle').textContent = subtitle;
  byId('switch-mode').textContent = state.sample ? 'My ledger' : 'View sample loops';
  byId('switch-mode').hidden = state.sample;
  byId('sample-banner').hidden = !state.sample;
  for (const node of document.querySelectorAll('[data-view]')) {
    if (node.dataset.view === state.view) node.setAttribute('aria-current', 'page');
    else node.removeAttribute('aria-current');
  }
  for (const status of ['all', 'ready', 'waiting']) {
    $(`[data-count="${status}"]`).textContent = state.loops.filter(loop => status === 'all'
      ? !['closed', 'dismissed'].includes(loop.status) : status === 'waiting' ? ['open', 'waiting'].includes(loop.status) : loop.status === status).length;
  }

  const loops = shown();
  const visibleGroups = [
    ['Ready to review', loops.filter(loop => loop.status === 'ready').sort((a, b) => b.readyAt.localeCompare(a.readyAt))],
    ['Waiting on something', loops.filter(loop => ['waiting', 'open'].includes(loop.status))],
    ['Closed or dismissed', loops.filter(loop => ['closed', 'dismissed'].includes(loop.status))]
  ].filter(([, group]) => group.length);
  if (!loops.some(loop => loop.id === state.selected)) {
    state.selected = visibleGroups[0]?.[1][0]?.id || null;
    state.mobileDetail = false;
  }
  const list = byId('loop-list');
  list.replaceChildren();
  if (!visibleGroups.length) {
    const filtered = state.query || state.type;
    const titles = { all: 'Your ledger is clear', ready: 'Nothing is ready', waiting: 'Nothing is waiting', done: 'The archive is empty' };
    list.append(empty('layers', state.loaded ? (filtered ? 'No matching loops' : titles[state.view]) : 'Opening your ledger',
      state.loaded ? (filtered ? 'Try changing your search or filter.' : state.view === 'all' ? 'Add a loop or let the Codex plugin capture one from a local chat.' : null) : null,
      state.loaded && !filtered && state.view === 'all' ? button('View sample loops', 'text-button', 'arrow', () => changeMode(true)) : null));
  }
  for (const [heading, group] of visibleGroups) {
    const cards = el('div', { class: 'cards' });
    for (const loop of group) {
      const card = el('button', { type: 'button', class: 'loop', id: `loop-${loop.id}`, 'aria-pressed': String(loop.id === state.selected) },
        kindIcon(loop.type), el('span', { class: 'loop-content' }, el('span', { class: 'loop-title' }, loop.title),
          el('span', { class: 'loop-note' }, note(loop))), chip(loop.status));
      card.addEventListener('click', () => {
        state.selected = loop.id;
        state.mobileDetail = true;
        render();
        const target = matchMedia('(max-width: 610px)').matches ? byId('receipt-title') : byId(`loop-${loop.id}`);
        target?.focus({ preventScroll: true });
        if (loop.status === 'ready' && !loop.seenAt) request(`/api/loops/${loop.id}/seen`, { method: 'POST' }).catch(() => {});
      });
      cards.append(card);
    }
    list.append(el('section', { class: 'group' }, el('h2', { class: 'group-title' }, heading, el('span', {}, String(group.length))), cards));
  }
  $('.board').classList.toggle('show-detail', state.mobileDetail);
  renderDetail(loops.find(loop => loop.id === state.selected));
}

function renderDetail(loop) {
  const detail = byId('detail');
  detail.replaceChildren();
  if (!loop) return detail.append(empty('layers', 'Original receipts', 'Select a loop to see what was said, when it was said, and what changed.'));
  const reason = loop.timeline.findLast(item => item.kind === 'triggered');
  const evidence = reason?.event;
  const eventLabel = evidence?.kind === 'email' ? 'Matching email arrived' : evidence?.kind === 'price' ? 'Price condition matched'
    : evidence?.kind === 'deadline' ? 'Deadline trigger reached' : 'Matching event arrived';
  const evidenceText = evidence?.kind === 'email' ? (evidence.text || evidence.subject || reason.text) : evidence?.text || reason?.text;
  const main = el('div', { class: 'detail-main' }, button('Back to loops', 'text-button back', 'back', () => {
    state.mobileDetail = false; render(); byId(`loop-${loop.id}`)?.focus();
  }), el('div', { class: 'detail-kicker' }, el('div', { class: 'kind-label' }, kindIcon(loop.type), typeLabels[loop.type]), chip(loop.status)),
  el('h2', { id: 'receipt-title', tabindex: '-1' }, loop.title));
  if (reason) main.append(el('div', { class: 'detail-block' }, el('h3', {}, 'What changed'),
    el('div', { class: 'evidence' }, el('div', { class: 'evidence-top' }, icon(evidence?.kind === 'deadline' ? 'follow-up' : evidence?.kind || 'bell'), eventLabel),
      evidenceText && el('p', {}, evidenceText),
      el('div', { class: 'receipt-meta' }, evidence?.source, timeTag(evidence?.at || reason.at, true), sourceLink(evidence?.url, 'Open evidence')))));
  const chatLink = /^[a-z0-9_-]{1,100}$/i.test(loop.threadId || '') ? `codex://threads/${loop.threadId}` : null;
  const quote = el('div', { class: 'detail-block' }, el('h3', {}, 'Original receipt'), el('blockquote', { class: 'quote' }, `“${loop.receipt.text}”`),
    el('div', { class: 'receipt-meta' }, loop.receipt.source, timeTag(loop.receipt.at, true),
      loop.receipt.url ? sourceLink(loop.receipt.url, 'Open original') : sourceLink(chatLink, 'Open Codex session')));
  main.append(quote);
  if (loop.trigger) main.append(el('div', { class: 'detail-block' }, el('h3', {}, 'Wake condition'), el('p', { class: 'condition' }, condition(loop.trigger))));
  const entries = loop.timeline.map(item => el('li', {}, el('i', { class: 'trail-dot', 'aria-hidden': 'true' }), item.text, timeTag(item.at)));
  const trail = el('div', { class: 'trail' }, el('h3', {}, 'Timeline'), el('ol', {}, entries));
  const actions = el('div', { class: 'detail-actions' });
  if (['closed', 'dismissed'].includes(loop.status)) actions.append(button('Reopen', 'primary', 'back', event => act(loop, 'reopen', event.target.closest('button'))));
  else actions.append(button('Close loop', 'primary', 'check', event => act(loop, 'close', event.target.closest('button'))),
    button('Edit', 'secondary', 'edit', () => editor(loop)),
    button('Dismiss', 'secondary', null, event => act(loop, 'dismiss', event.target.closest('button'))));
  main.insertBefore(actions, main.children[3] || null);
  detail.append(main, trail);
}

async function act(loop, action, control) {
  control.disabled = true;
  try {
    await request(`/api/loops/${loop.id}/${action}`, { method: 'POST' });
    if (action === 'reopen') state.view = 'all';
    state.selected = action === 'reopen' ? loop.id : null;
    await refresh();
    message({ close: 'Loop closed', dismiss: 'Loop dismissed', reopen: 'Loop reopened' }[action]);
  } catch (error) { message(error.message); } finally { control.disabled = false; }
}

function selectField(name, options, current, attrs = {}) {
  const select = el('select', { name, id: name, ...attrs }, Object.entries(options).map(([value, label]) => el('option', { value }, label)));
  select.value = current;
  return select;
}
function field(label, control, hint) { return el('label', { class: 'field' }, label, control, hint && el('small', {}, hint)); }
function input(name, value = '', attrs = {}) { return el('input', { name, id: name, value, ...attrs }); }

function dateValue(iso) {
  if (!iso) return '';
  const local = new Date(iso);
  return new Date(local.getTime() - local.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}

function deadlineFields(data = {}, fallback = false) {
  return el('div', { class: 'split' }, field(fallback ? 'Fallback date and time' : 'Date and time',
    input('deadline', dateValue(data.at), { type: 'datetime-local', required: fallback ? null : '' }), 'Uses this device’s time zone.'),
  field('Alert ahead by (minutes)', input('lead', data.leadMinutes ?? 0, { type: 'number', min: '0', max: '525600', step: '1' })));
}

function triggerFields(kind, data = {}) {
  const parent = el('div');
  if (!kind) return parent;
  if (kind === 'deadline') { parent.append(deadlineFields(data)); return parent; }
  if (kind === 'email') parent.append(
    field('Sender email', input('sender', data.sender, { type: 'email', required: '', placeholder: 'returns@example.com' })),
    field('Subject must include', input('terms', data.terms?.join(', '), { required: '', placeholder: 'refund, C-1842' }),
      'Separate terms with commas. The built-in IMAP source checks the subject.'));
  if (kind === 'event') parent.append(
    field('Event name', input('event-name', data.name, { required: '', placeholder: 'application.approved' })),
    field('Subject identifier', input('subject', data.subject, { required: '', placeholder: 'application-410' }), 'Use the same identifier in your event source.'));
  if (kind === 'price') {
    const direction = selectField('direction', priceLabels, data.direction || 'below');
    const threshold = field('Threshold', input('threshold', data.threshold, { type: 'number', min: '0', step: 'any' }));
    function updateThreshold() { threshold.hidden = direction.value === 'change'; threshold.firstElementChild.required = !threshold.hidden; }
    direction.addEventListener('change', updateThreshold);
    updateThreshold();
    parent.append(field('Item identifier', input('subject', data.subject, { required: '', placeholder: 'coinbase:BTC-USD or an item ID' }),
      'Coinbase pairs stream automatically. Other prices arrive through local event intake.'),
    el('div', { class: 'split' }, field('Currency', input('currency', data.currency || 'USD', { required: '', pattern: '[a-zA-Z]{3}', maxlength: '3' })),
      field('Condition', direction)),
    el('div', { class: 'split' }, threshold, field('Starting price (optional)', input('baseline', data.baseline, { type: 'number', min: '0', step: 'any' }))));
  }
  const fallback = el('details', { class: 'fallback-form', open: data.fallbackDeadline ? '' : null },
    el('summary', {}, 'Add a fallback deadline'), deadlineFields(data.fallbackDeadline, true));
  parent.append(fallback);
  return parent;
}

function asTrigger(form) {
  const value = name => String(form.get(name) ?? '').trim();
  const date = value('deadline');
  const deadline = date ? { at: new Date(date).toISOString(), leadMinutes: Number(value('lead') || 0) } : null;
  const kind = value('trigger');
  if (!kind) return null;
  if (kind === 'deadline') return { kind, ...deadline };
  const trigger = { kind };
  if (deadline) trigger.fallbackDeadline = deadline;
  if (kind === 'email') return { ...trigger, sender: value('sender'), terms: value('terms').split(',').map(term => term.trim()).filter(Boolean) };
  if (kind === 'event') return { ...trigger, name: value('event-name'), subject: value('subject') };
  return { ...trigger, subject: value('subject'), currency: value('currency'), direction: value('direction'),
    ...(value('direction') !== 'change' && { threshold: Number(value('threshold')) }),
    ...(value('baseline') !== '' && { baseline: Number(value('baseline')) }) };
}

function dialogHeader(dialog, id, title) {
  const close = button(null, 'icon-button', 'x', () => dialog.close());
  close.setAttribute('aria-label', 'Close');
  return el('header', { class: 'dialog-head' }, el('h2', { id }, title), close);
}

function editor(loop) {
  const dialog = byId('editor');
  const type = field('Type', selectField('type', typeLabels, loop?.type || 'promise'));
  const when = selectField('trigger', triggerLabels, loop?.trigger?.kind || '');
  const controls = el('div', {}, triggerFields(when.value, loop?.trigger));
  when.addEventListener('change', () => controls.replaceChildren(triggerFields(when.value, when.value === loop?.trigger?.kind ? loop.trigger : {})));
  const errorLabel = el('p', { class: 'form-error', role: 'alert', hidden: '' });
  const save = el('button', { class: 'primary', type: 'submit' }, loop ? 'Save changes' : 'Add loop');
  const form = el('form', {}, el('div', { class: 'dialog-content' },
    field('Title', input('title', loop?.title, { autofocus: '', required: '', maxlength: '220', placeholder: 'What’s still open?' })), type,
    !loop && field('Original quote or note', el('textarea', { name: 'quote', rows: '3', required: '', maxlength: '16000', placeholder: 'What was said?' })),
    !loop && el('details', {}, el('summary', {}, 'Add original source details'),
      el('div', { class: 'fallback-form' }, field('Source name', input('source', '', { maxlength: '250' })), field('Source link', input('url', '', { type: 'url', maxlength: '2048' })),
        field('When it was said', input('quote-date', '', { type: 'datetime-local' })))),
    field('Bring it back when', when), controls, errorLabel),
    el('div', { class: 'dialog-actions' }, button('Cancel', 'secondary', null, () => dialog.close()), save));
  form.addEventListener('submit', async event => {
    event.preventDefault();
    save.disabled = true;
    errorLabel.hidden = true;
    try {
      const values = new FormData(form);
      const body = { title: values.get('title').trim(), type: values.get('type'), trigger: asTrigger(values) };
      if (!loop) {
        const date = values.get('quote-date');
        body.receipt = { text: values.get('quote'), source: values.get('source'), url: values.get('url'), ...(date && { at: new Date(date).toISOString() }) };
      }
      const result = await request(loop ? `/api/loops/${loop.id}` : '/api/loops', { method: loop ? 'PATCH' : 'POST', body });
      state.view = 'all'; state.selected = result.id; state.mobileDetail = true; state.query = ''; state.type = '';
      byId('search').value = ''; byId('filter').value = '';
      dialog.close();
      await refresh();
      render();
      message(loop ? 'Loop updated' : 'Loop added');
    } catch (error) { errorLabel.textContent = error.message; errorLabel.hidden = false; }
    finally { save.disabled = false; }
  });
  dialog.replaceChildren(dialogHeader(dialog, 'editor-title', loop ? 'Edit loop' : 'New loop'), form);
  dialog.showModal();
  byId('title').focus();
}

function updateSources() {
  const list = byId('source-list');
  if (!list) return;
  const entries = [
    ['mail', 'email', 'Incoming email', 'Run Connect Mail from the Loose Ends folder to watch an IMAP mailbox.'],
    ['price', 'price', 'Live price stream', 'Use a Coinbase pair such as coinbase:BTC-USD as the item identifier.'],
    ['event', 'radio', 'Local event intake', 'A connected source can send named events, email evidence, or other prices. See the package’s setup guide.'],
    ['deadline', 'follow-up', 'Deadlines', 'The monitor watches for the date and any advance notice you set.']
  ];
  list.replaceChildren(...entries.map(([key, symbol, name, detail]) => el('li', {}, kindIcon(symbol),
    el('div', {}, el('strong', {}, name), el('p', {}, detail), el('small', {}, state.sources[key]?.message || 'Checking…')))));
}

function changeMode(sample) {
  if (state.sample === sample) return;
  Object.assign(state, { sample, view: 'all', selected: null, mobileDetail: false, loops: [], query: '', type: '', loaded: false });
  history.replaceState(null, '', sample ? '/?sample=1' : '/');
  byId('search').value = ''; byId('filter').value = '';
  render();
  refresh();
}

for (const slot of document.querySelectorAll('[data-icon]')) slot.replaceWith(icon(slot.dataset.icon));
for (const node of document.querySelectorAll('[data-view]')) node.addEventListener('click', () => {
  state.view = node.dataset.view; state.mobileDetail = false; render();
});
byId('search').addEventListener('input', event => { state.query = event.target.value.toLowerCase().trim(); render(); });
byId('filter').addEventListener('change', event => { state.type = event.target.value; render(); });
byId('switch-mode').addEventListener('click', () => changeMode(!state.sample));
byId('reset-sample').addEventListener('click', () => changeMode(false));
byId('new').addEventListener('click', () => editor());
byId('sources').addEventListener('click', () => {
  const dialog = byId('source-dialog');
  dialog.replaceChildren(dialogHeader(dialog, 'sources-title', 'Event sources'),
    el('div', { class: 'dialog-content' }, el('ul', { id: 'source-list', class: 'source-list' })));
  updateSources();
  dialog.showModal();
});
const updates = new EventSource('/api/stream');
function connection(active) {
  byId('live-dot').classList.toggle('on', active);
  byId('monitor-label').textContent = active ? 'Monitor running' : 'Reconnecting';
}
updates.onopen = () => { connection(true); refresh(); };
updates.onerror = () => connection(false);
updates.addEventListener('update', refresh);
render();
refresh();
