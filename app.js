'use strict';
/* Script Room. Everything people wrote goes into the page as text, never as HTML. */

const $ = (s, el = document) => el.querySelector(s);
const STAGES = ['Not started', 'Animating', 'Animated', 'Rendering', 'Rendered', 'Editing', 'Finished'];
const CURRENCIES = ['USD', 'EUR', 'GBP', 'SAR', 'AED', 'INR', 'PKR', 'CAD', 'AUD'];
const WHO = { owner: 'Animator', client: 'Client', budget: 'Budget' };
const ERRORS = {
  bad_key: 'This link is not valid. Ask Zaid for a new one.', need_name: 'Please write your name.', need_text: 'Please write something first.',
  need_reason: 'Please say why, so Zaid knows what to change.', bad_amount: 'Please enter an amount above 0.', too_long: 'That text is too long. Please make it shorter.',
  old_version: 'A newer version of this script was just uploaded. Close this and read the new one first.', bad_link_url: 'The link must start with https://',
  busy: 'Someone else is saving right now. Please try again.', not_found: 'This script is not on the site any more.', not_allowed: 'Your link cannot do that.',
  offline: 'Could not reach the site. Check your internet and try again.', server: 'Something went wrong while saving. Please try again.'
};

/* ---------- small helpers ---------- */
function h(tag, props, ...kids) {
  const [name, ...cls] = tag.split('.');
  const el = document.createElement(name || 'div');
  if (cls.length) el.className = cls.join(' ');
  for (const [k, v] of Object.entries(props || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'vars') for (const [n, x] of Object.entries(v)) el.style.setProperty(n, x);
    else if (k in el && typeof v !== 'string') el[k] = v;
    else el.setAttribute(k, v);
  }
  el.append(...kids.flat(3).filter(x => x !== undefined && x !== null && x !== false && x !== ''));
  return el;
}
const mem = {
  get(k) { try { return JSON.parse(localStorage.getItem('sr:' + k)); } catch { return null; } },
  set(k, v) { try { v === null ? localStorage.removeItem('sr:' + k) : localStorage.setItem('sr:' + k, JSON.stringify(v)); } catch { /* full or blocked: the site still works */ } }
};
const plural = (n, word) => n + ' ' + word + (n === 1 ? '' : 's');
function when(iso) {
  const d = new Date(iso); if (!iso || isNaN(d)) return '';
  const time = d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  if (d.toDateString() === new Date().toDateString()) return 'today, ' + time;
  return d.toLocaleDateString([], { day: 'numeric', month: 'short', year: d.getFullYear() === new Date().getFullYear() ? undefined : 'numeric' }) + ', ' + time;
}
const money = b => { try { return new Intl.NumberFormat('en', { style: 'currency', currency: b.currency, minimumFractionDigits: b.amount % 1 ? 2 : 0 }).format(b.amount); } catch { return b.amount + ' ' + b.currency; } };
let toastTimer;
function toast(words) { const t = $('#toast'); t.textContent = words; t.classList.add('on'); clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('on'), 4200); }

/* ---------- who is here, and talking to the server ---------- */
let key = mem.get('key') || '', role = mem.get('role') || '', home = null, open = {}, busy = false;

function takeKey() {
  const m = location.hash.match(/^#key-([a-z]-[0-9a-f]{20,64})(\/.*)?$/);
  if (!m) return;
  if (m[1] !== key) { Object.keys(localStorage).filter(k => k.startsWith('sr:') && !k.startsWith('sr:name')).forEach(k => localStorage.removeItem(k)); home = null; open = {}; role = ''; }
  key = m[1]; mem.set('key', key);
  history.replaceState(null, '', '#' + (m[2] || '/'));
}

async function api(action, data) {
  const body = JSON.stringify({ ...data, action, key });
  let out;
  try {
    if (window.SCRIPT_ROOM.local) out = await window.SCRIPT_ROOM.local(body);
    else {
      const stop = new AbortController(), t = setTimeout(() => stop.abort(), 45000);
      const res = await fetch(window.SCRIPT_ROOM.api, { method: 'POST', body, signal: stop.signal });
      out = await res.json(); clearTimeout(t);
    }
  } catch { throw new Error('offline'); }
  if (!out.ok) throw new Error(out.error);
  return out;
}
const say = e => ERRORS[e.message] || ERRORS.server;

async function loadHome() {
  const got = await api('home');
  role = got.role; mem.set('role', role); home = got; mem.set('home', got);
  for (const p of got.projects) if (open[p.meta.id]) open[p.meta.id].state = p.state;
}
async function loadProject(id) {
  const got = await api('open', { id });
  role = got.role; mem.set('role', role); open[id] = got; mem.set('open:' + id, got);
}

/* Pictures are kept in the browser after the first visit, so they show at once next time. */
const pics = {};
function picture(meta, name) {
  const tag = meta.id + '/' + name + '/' + meta.stamp;
  if (!meta.media.includes(name)) return Promise.resolve('');
  return pics[tag] ||= (async () => {
    const url = '/picture/' + tag, box = await caches.open('script-room').catch(() => null), hit = box && await box.match(url);
    if (hit) return URL.createObjectURL(await hit.blob());
    const { data } = await api('media', { id: meta.id, name });
    const [, type, b64] = data.match(/^data:(image\/(?:webp|png|jpeg));base64,(.+)$/) || [];
    if (!b64) return '';
    const blob = new Blob([Uint8Array.from(atob(b64), c => c.charCodeAt(0))], { type });
    if (box) box.put(url, new Response(blob)).catch(() => {});
    return URL.createObjectURL(blob);
  })().catch(() => { delete pics[tag]; return ''; });
}

/* ---------- the theme of each script ---------- */
const HOME_THEME = { blocks: ['#5c3a21', '#6b4527', '#54341d', '#734b2b', '#61401f'], specks: null };
const tiles = {};
function blockTile(colors) {
  if (!colors || !colors.length) return 'none';
  const id = colors.join(); if (tiles[id]) return tiles[id];
  const c = document.createElement('canvas'); c.width = c.height = 64;
  const g = c.getContext('2d'); let seed = 7; const rnd = () => (seed = seed * 16807 % 2147483647) / 2147483647;
  for (let y = 0; y < 64; y++) for (let x = 0; x < 64; x++) { g.fillStyle = colors[rnd() < .62 ? 0 : Math.floor(rnd() * colors.length)]; g.fillRect(x, y, 1, 1); }
  const light = parseInt(colors[0].slice(1, 3), 16) + parseInt(colors[0].slice(3, 5), 16) > 256;
  g.fillStyle = light ? 'rgba(0,0,0,.05)' : 'rgba(0,0,0,.16)';
  for (let i = 0; i < 64; i += 16) { g.fillRect(0, i, 64, 1); g.fillRect(i, 0, 1, 64); }
  return tiles[id] = `url(${c.toDataURL()})`;
}
const COLORS = ['ground', 'ink', 'muted', 'panel', 'edge', 'accent', 'accentInk', 'paper', 'paperInk', 'paperMuted', 'paperEdge', 'sign', 'stop'];
let themeOn = '';
function font(theme) {
  const url = theme?.fonts?.url;
  if (!url || !url.startsWith('https://fonts.googleapis.com/') || [...document.styleSheets].some(s => s.href === url) || $(`link[href="${CSS.escape(url)}"]`)) return;
  document.head.append(h('link', { rel: 'stylesheet', href: url }));
}
function useTheme(id, theme) {
  const now = id + JSON.stringify(theme); if (themeOn === now) return; themeOn = now;
  const root = document.documentElement.style, t = theme || HOME_THEME;
  for (const c of COLORS) t.colors?.[c] ? root.setProperty('--' + c, t.colors[c]) : root.removeProperty('--' + c);
  t.fonts ? root.setProperty('--display', `'${t.fonts.display}',system-ui,sans-serif`) : root.removeProperty('--display');
  t.fonts ? root.setProperty('--body', `'${t.fonts.body}',system-ui,sans-serif`) : root.removeProperty('--body');
  root.setProperty('--blocks', blockTile(t.blocks));
  font(t);
  $('#theme-css')?.remove();
  if (t.css) document.head.append(h('style', { id: 'theme-css' }, t.css));
  specks(t.specks);
}

/* Slow square specks: embers, snow, spores, rain - each theme sets colours, speed and direction. */
let speckRun = 0;
function specks(s) {
  const c = $('#specks'), g = c.getContext('2d'), run = ++speckRun;
  g.clearRect(0, 0, c.width, c.height);
  if (!s || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const size = () => { c.width = innerWidth; c.height = innerHeight; }; size();
  const make = y => ({ x: Math.random() * c.width, y: y ?? Math.random() * c.height, w: s.min + Math.random() * (s.max - s.min), v: .5 + Math.random(), p: Math.random() * 7, c: s.colors[Math.floor(Math.random() * s.colors.length)] });
  const n = Math.round(s.count * Math.min(1, .4 + innerWidth / 1600)), all = Array.from({ length: n }, () => make());
  let last = 0;
  (function draw(t) {
    if (run !== speckRun) return;
    requestAnimationFrame(draw);
    if (t - last < 33) return;
    const dt = Math.min(.1, (t - last) / 1000); last = t;
    if (c.width !== innerWidth || c.height !== innerHeight) size();
    g.clearRect(0, 0, c.width, c.height);
    all.forEach((o, i) => {
      o.y -= s.rise * o.v * dt; o.x += Math.sin(t / 1400 + o.p) * s.drift * dt;
      if (o.y < -10 || o.y > c.height + 10) all[i] = make(s.rise > 0 ? c.height + 8 : -8);
      g.globalAlpha = .35 + .5 * Math.abs(Math.sin(t / 900 + o.p)); g.fillStyle = o.c;
      g.fillRect(Math.round(o.x), Math.round(o.y), Math.round(o.w), Math.round(o.w));
    });
  })(0);
}

/* The hills on the first page, drawn in big pixels. */
function hills(c) {
  const W = c.width = 420, H = c.height = 130, g = c.getContext('2d'); let seed = 41; const rnd = () => (seed = seed * 16807 % 2147483647) / 2147483647;
  const box = (x, y, w, hh, col) => { g.fillStyle = col; g.fillRect(x, y, w, hh); };
  box(0, 0, W, H, '#7cc4f2'); box(0, 52, W, 30, '#96d1f5'); box(0, 74, W, 30, '#b7e0f8');
  box(338, 14, 22, 22, '#fff3b0'); box(341, 17, 16, 16, '#fffbe2');
  for (const [x, y, w] of [[262, 36, 44], [372, 44, 30], [214, 14, 30]]) { box(x, y, w, 7, '#fff'); box(x + 8, y - 5, w - 20, 5, '#fff'); box(x, y + 7, w, 2, '#dcebf5'); }
  const ground = (base, amp, step, top, side, dark) => {
    let y = base;
    for (let x = 0; x < W; x += step) {
      if (rnd() < .55) y = Math.max(base - amp, Math.min(base + amp, y + (rnd() < .5 ? -step / 2 : step / 2)));
      box(x, y, step, H - y, side); box(x, y, step, Math.max(2, step / 3), top);
      for (let i = 0; i < 5; i++) box(x + Math.floor(rnd() * step), y + 4 + Math.floor(rnd() * 40), 2, 2, dark);
      if (step > 7 && rnd() < .16) { const t = 11 + Math.floor(rnd() * 7); box(x + 3, y - t, 3, t, '#5a3a20'); box(x - 4, y - t - 9, 17, 10, '#3f8a2c'); box(x - 1, y - t - 13, 11, 4, '#4f9f38'); box(x - 4, y - t - 1, 17, 2, '#2f6d20'); }
    }
  };
  ground(84, 14, 6, '#8fc7a4', '#7ab890', '#74b189'); ground(98, 10, 8, '#74bf4c', '#5aa23a', '#4f9332'); ground(116, 4, 10, '#62b13c', '#6b4527', '#54341d');
}

/* ---------- shared pieces ---------- */
const STATUS = { waiting: 'Waiting for an answer', changes: 'Has notes', approved: 'Approved', rejected: 'Rejected' };
function work(meta, state) {
  const ids = Object.keys(state.progress), n = meta.scenes || ids.length || 1, at = s => ids.filter(i => state.progress[i] >= s).length;
  const steps = ids.reduce((a, i) => a + Math.floor(state.progress[i] / 2), 0);
  return { n, animated: at(2), rendered: at(4), finished: at(6), percent: Math.round(steps / (n * 3) * 100), started: ids.some(i => state.progress[i] > 0) };
}
const progressWords = w => !w.started ? 'Animation not started yet' : `${w.animated} of ${w.n} scenes animated, ${w.rendered} rendered, ${w.finished} finished`;
const long = t => { const [m, s] = t.split(':').map(Number); return m + ' min' + (s ? ' ' + s + ' sec' : ''); };
const epName = e => (e.short || '').replace(/^Ep\.\s*/, 'Episode '), epScenes = e => e.scenes[0].label + (e.scenes.length > 1 ? ' to ' + e.scenes[e.scenes.length - 1].label : ''); // where an episode begins and ends
const lengthOf = m => (m.estimate ? 'about ' : '') + long(m.runtime) + (m.estimate ? ' (estimate)' : '');
const nameField = (label = 'Your name') => h('label', {}, label, h('input', { id: 'f-name', maxlength: '60', autocomplete: 'name', value: mem.get('name:' + role) || (role === 'owner' ? 'Zaid' : '') }));
const go = (id, view, part) => '#/' + id + (view ? '/' + view : '') + (part ? '/' + part : '');

/* A form that keeps what you typed until it is really saved. */
function form({ fields, button, cls = 'go', draft, send, cancel, done }) {
  const err = h('p.err', { role: 'alert', hidden: true }), ok = h('button.' + cls, { type: 'submit' }, button);
  const el = h('form', { novalidate: true, onsubmit: async e => {
    e.preventDefault(); if (ok.disabled) return;
    const v = Object.fromEntries([...el.querySelectorAll('input,textarea,select')].map(i => [i.id.slice(2), i.value.trim()]));
    ok.disabled = true; ok.textContent = 'Saving...'; err.hidden = true;
    try {
      if (v.name && role) mem.set('name:' + role, v.name);
      await send(v); if (draft) mem.set('draft:' + draft, null); if (done) done();
    } catch (x) { err.textContent = say(x); err.hidden = false; ok.disabled = false; ok.textContent = button; }
  } }, ...fields, err, h('div.form-acts', {}, ok, cancel && h('button.plain', { type: 'button', onclick: cancel }, 'Cancel')));
  const area = $('textarea', el);
  if (draft && area) { area.value = mem.get('draft:' + draft) || area.value; area.addEventListener('input', () => mem.set('draft:' + draft, area.value || null)); }
  return el;
}
function dialog(title, intro, make) {
  const d = h('dialog.on-paper', { 'aria-label': title, onclose: () => { d.remove(); } }, h('h2', {}, title), intro && h('p', { style: 'margin-top:12px' }, intro));
  d.append(make(() => d.close())); document.body.append(d); d.showModal(); return d;
}
/* Save something, then draw the page again with what the server answered. */
async function save(id, action, data, words) {
  const { state } = await api(action, { id, ...data });
  if (open[id]) { open[id].state = state; mem.set('open:' + id, open[id]); }
  if (words) toast(words);
  loadHome().catch(() => {}); draw(true);
}

/* ---------- first page ---------- */
function homePage() {
  const list = home.projects, canvas = h('canvas', { 'aria-hidden': 'true' });
  const wait = list.filter(p => ['waiting', 'changes'].includes(p.state.decision.status)).length;
  const asked = list.filter(p => p.state.budget?.asked).length;
  const line = !list.length ? 'New scripts will show up here.'
    : role === 'budget' ? (asked ? plural(asked, 'animation') + (asked === 1 ? ' needs' : ' need') + ' a budget from you.' : 'No budgets needed right now.')
    : role === 'client' ? (wait ? plural(wait, 'script') + (wait === 1 ? ' is' : ' are') + ' waiting for your answer.' : 'You have answered every script. Follow the work below.')
    : plural(list.length, 'script') + ' on the site, ' + wait + ' without a yes or no.';
  const page = h('div', {},
    h('section.scene', {}, canvas, h('div.wrap', {}, h('h1', {}, 'Zaid’s Script Room'), h('p', {}, line))),
    h('div.wrap', {},
      h('section.list', { 'aria-label': 'Scripts' }, list.length ? list.map(card) : h('div.empty', {}, h('h2', {}, 'No scripts yet'), h('p', {}, 'When Zaid uploads a script, you can read it and answer it here.'))),
      h('section.feed', {}, h('h2', {}, 'What happened lately'),
        home.feed.length ? h('ol', {}, home.feed.map(f => h('li', {}, h('time', { datetime: f.at }, when(f.at)), h('div', {}, h('p', {}, h('b', {}, f.name || WHO[f.role]), ' ' + f.action + ', ', h('a', { href: go(f.project) }, f.title)), f.text && h('p', {}, f.text))))) : h('p.muted', { style: 'margin-top:12px' }, 'Nothing yet. Answers, notes and updates will be listed here.'))));
  hills(canvas); return page;
}
function card({ meta, state }) {
  const t = meta.theme || {}, c = t.colors || {}, w = work(meta, state), st = state.decision.status, id = meta.id; font(t);
  const pic = meta.media.includes('cover') ? h('img', { alt: 'Poster of ' + meta.title }) : h('div.nocover', { 'aria-hidden': 'true' }, meta.title);
  pic.onload = () => pic.classList.toggle('tall', pic.naturalHeight > pic.naturalWidth * 1.6); // a whole 9:16 poster
  if (pic.tagName === 'IMG') picture(meta, 'cover').then(u => { if (u) pic.src = u; });
  const main = role === 'budget' && state.budget.asked ? ['Set the budget', 'budget'] : role === 'client' && st === 'approved' ? ['See the progress', 'progress'] : ['Read the script', 'script'];
  const other = main[1] === 'progress' ? ['Read the script', 'script'] : ['See the progress', 'progress'];
  return h('article.card', { vars: { '--cGround': c.ground || '#222', '--cInk': c.ink || '#fff', '--cMuted': c.muted || '#ccc', '--cAccent': c.accent || '#62b13c', '--cAccentInk': c.accentInk || '#000', '--cDisplay': `'${t.fonts?.display || 'Jersey 15'}'`, '--cBlocks': blockTile(t.blocks) } },
    pic, h('div.in', {},
      h('span.tag.' + st, {}, st === 'waiting' && role === 'client' ? 'Waiting for your answer' : STATUS[st]),
      h('h2', {}, meta.title), h('p.kind', {}, meta.kind + ', version ' + meta.version), meta.runtime && h('p.len', {}, 'Length: ' + lengthOf(meta)), h('p', {}, progressWords(w)),
      role !== 'client' && h('p', {}, state.budget.asked ? 'Budget asked for, not set yet' : state.budget.now ? 'Budget: ' + money(state.budget.now) : 'No budget yet'),
      h('div.row', {}, h('a.btn.go', { href: go(id, main[1]) }, main[0]), h('a.btn.plain', { href: go(id, other[1]) }, other[0]))));
}

/* ---------- one script ---------- */
function projectPage(id, view, part) {
  const p = open[id], { meta, state } = p, title = meta.media.includes('logo') ? h('h1', {}, h('img', { alt: meta.title, style: 'visibility:hidden' })) : h('h1', {}, meta.title);
  const hero = h('section.hero', {}, h('div.wrap', {}, title, meta.tagline && h('p', {}, meta.tagline), h('p.kind', {}, meta.kind + ', version ' + meta.version), meta.runtime && h('p.kind.len', {}, 'Length: ' + lengthOf(meta))));
  picture(meta, 'hero').then(u => { if (u) hero.style.backgroundImage = `url(${u})`; });
  if (meta.media.includes('logo')) picture(meta, 'logo').then(u => { const i = $('img', title); if (u) { i.src = u; i.style.visibility = ''; } else title.textContent = meta.title; });
  const openNotes = state.notes.filter(n => !n.done).length;
  const tabs = [['script', 'Script'], ['progress', 'Progress'], ['notes', 'Notes' + (openNotes ? ' (' + openNotes + ')' : '')], role !== 'client' && ['budget', 'Budget']].filter(Boolean);
  const body = { script: scriptView, progress: progressView, notes: notesView, budget: budgetView }[view](p, part);
  return h('div', {}, hero, h('div.wrap', {}, answerStrip(p)),
    h('nav.tabs', { 'aria-label': 'Parts of this page' }, h('div.wrap.strip', {}, tabs.map(([v, words]) => h('a', { href: go(id, v), 'aria-current': v === view ? 'page' : undefined }, words)))), body);
}

function answerStrip(p) {
  const { meta, state } = p, d = state.decision, id = meta.id, st = d.status, can = role === 'client' || role === 'owner';
  const buttons = !can ? [] : st === 'approved' || st === 'rejected'
    ? [role === 'client' && h('button.plain', { onclick: () => undo(p) }, 'Change the answer')]
    : role === 'client' ? [h('button.go', { onclick: () => approve(p) }, 'Approve'), h('button.plain', { onclick: () => leaveNote(p) }, 'Leave a note'), h('button.no', { onclick: () => reject(p) }, 'Reject')]
    : [h('button.plain', { onclick: () => approve(p) }, 'They said yes on Discord')];
  const words = {
    waiting: role === 'client' ? ['What do you think of this script?', (work(meta, state).started ? 'Approve it if you are happy with it.' : 'Approve it and the animation can start.') + ' If something should change, leave a note.'] : ['Waiting for the client', 'They have not answered version ' + meta.version + ' yet.'],
    changes: role === 'client' ? ['Your notes are with Zaid', 'You can still approve or reject this version, or add more notes.'] : ['The client left notes', 'They have not approved version ' + meta.version + ' yet.'],
    approved: ['Approved', when(d.at) + (d.via === 'Discord' ? ', told on Discord' : '') + ', version ' + d.version], rejected: ['Rejected by ' + d.by, when(d.at) + ', version ' + d.version]
  }[st];
  return h('section.answer', { 'aria-label': 'Answer' }, h('div', {}, h('b', {}, words[0]), h('p', {}, words[1]), (st === 'approved' || st === 'rejected') && d.text && h('p.why', {}, d.text)),
    h('div.acts', {}, st === 'approved' && h('div.sig', { title: 'Signed by ' + d.by }, d.by), buttons));
}
function approve(p) {
  const own = role === 'owner';
  dialog(own ? 'Record their yes' : 'Approve ' + p.meta.title, own ? 'Use this when the client approved it on Discord. It will say so on the page.' : 'You are approving version ' + p.meta.version + '. Sign with your name and Zaid can start the animation.', close => form({
    fields: [h('label', {}, own ? 'Who said yes?' : 'Sign here', h('input.pen', { id: 'f-name', maxlength: '60', autocomplete: 'name', value: own ? '' : mem.get('name:' + role) || '' })), !own && h('label', {}, 'Anything to add? ', h('small', {}, '(you can leave this empty)'), h('textarea', { id: 'f-text', maxlength: '4000' }))],
    button: own ? 'Save their yes' : 'Sign and approve', cancel: close, done: close,
    send: async v => { const keep = mem.get('name:' + role); await save(p.meta.id, 'decide', { status: 'approved', version: p.meta.version, name: v.name, text: v.text }, own ? 'Saved.' : 'Approved. Thank you!'); if (own) mem.set('name:' + role, keep); }
  }));
}
function reject(p) {
  dialog('Reject ' + p.meta.title, 'Say why, so Zaid knows whether to rewrite it or drop it.', close => form({
    fields: [h('label', {}, 'Why?', h('textarea', { id: 'f-text', maxlength: '4000' })), nameField()], button: 'Reject the script', cls: 'no', cancel: close, done: close, draft: p.meta.id + ':no',
    send: v => save(p.meta.id, 'decide', { status: 'rejected', version: p.meta.version, ...v }, 'Rejected. Zaid will see your reason.')
  }));
}
function undo(p) {
  dialog('Change the answer?', 'The script goes back to waiting, and you can approve, reject or leave notes again.', close => form({
    fields: [nameField()], button: 'Take the answer back', cancel: close, done: close,
    send: v => save(p.meta.id, 'decide', { status: 'waiting', version: p.meta.version, ...v }, 'The script is waiting for an answer again.')
  }));
}
function leaveNote(p, scene, label) {
  dialog(label ? 'Note on ' + label : 'Leave a note', label ? '' : 'This note is about the whole script. To write about one scene, use the button under that scene.', close => form({
    fields: [h('label', {}, 'What should change?', h('textarea', { id: 'f-text', maxlength: '4000' })), nameField()], button: 'Send the note', cancel: close, done: close, draft: p.meta.id + ':' + (scene || 'all'),
    send: v => save(p.meta.id, 'note', { scene, ...v }, 'Note sent.')
  }));
}

/* the script itself */
function scriptView(p, part) {
  const { meta, script, state } = p, eps = script.episodes, id = meta.id;
  const i = Math.min(eps.length, Math.max(1, Number(part) || mem.get('part:' + id) || 1)) - 1, ep = eps[i]; mem.set('part:' + id, i + 1);
  const names = meta.theme?.names || {}, colour = who => names[who];
  const sheet = s => {
    const label = (ep.short ? ep.short + ', ' : '') + s.label, notes = state.notes.filter(n => n.scene === s.id); let before = '';
    const lines = s.blocks.map(b => {
      const same = b.say !== undefined && b.who === before; before = b.say !== undefined ? b.who : '';
      if (b.act) return h('p.act', {}, b.act);
      if (b.chat) return h('p.chat', {}, b.chat);
      if (b.end) return h('p.end', {}, b.end);
      return h('div.say' + (same ? '.same' : ''), { 'data-who': b.who, vars: colour(b.who) ? { '--who': colour(b.who) } : {} }, h('b', {}, b.who, b.how && h('i', {}, b.how)), h('p', {}, b.say));
    });
    return h('article.sheet', { id: 'at-' + s.id }, h('header', {}, s.time && h('span.when', {}, s.time), h('p', {}, s.label), h('h2', {}, s.title || s.label)), lines, notes.map(n => noteCard(p, n)),
      h('footer', {}, h('button.plain', { onclick: () => leaveNote(p, s.id, label) }, notes.length ? 'Add another note' : 'Leave a note on this scene')));
  };
  return h('div', {}, h('div.wrap', {},
    eps.length > 1 && h('nav.parts.strip', { 'aria-label': 'Episodes' }, eps.map((e, n) => h('a', { href: go(id, 'script', n + 1), 'aria-current': n === i ? 'true' : undefined }, e.short || e.title || 'Part ' + (n + 1))))),
    h('div.narrow', {},
      script.cast.length > 0 && h('details.cast', {}, h('summary', {}, 'Who is who'), h('dl', {}, script.cast.map(c => h('div', {}, h('dt', {}, c.name), h('dd', {}, c.about))))),
      (ep.title || ep.short) && h('div.part-title', {}, h('p', {}, [ep.title && epName(ep), epScenes(ep), ep.runtime ? long(ep.runtime) : eps.length === 1 && meta.runtime && lengthOf(meta)].filter(Boolean).join(', ')), h('h2', { style: 'font-size:clamp(40px,7vw,62px)' }, ep.title || epName(ep))),
      ep.scenes.map(sheet),
      ep.short && !ep.scenes[ep.scenes.length - 1].blocks.some(b => b.end) && h('p.end.close', {}, 'End of ' + epName(ep)),
      h('div.next', {}, i > 0 ? h('a.btn', { href: go(id, 'script', i) }, 'Back to ' + (eps[i - 1].short || 'the part before')) : h('span'), i < eps.length - 1 ? h('a.btn.go', { href: go(id, 'script', i + 2) }, 'Read ' + (eps[i + 1].short || 'the next part')) : h('a.btn.go', { href: '#', onclick: e => { e.preventDefault(); $('.answer').scrollIntoView({ block: 'center', behavior: 'smooth' }); } }, 'To the answer'))));
}

/* notes */
function noteCard(p, n, where) {
  const id = p.meta.id, box = h('div'), sceneOf = n.scene && p.script.episodes.findIndex(e => e.scenes.some(s => s.id === n.scene)) + 1;
  const reply = () => { box.replaceChildren(form({ fields: [h('label', {}, 'Your reply', h('textarea', { id: 'f-text', maxlength: '4000' })), nameField()], button: 'Send the reply', draft: 'reply:' + n.id, cancel: () => box.replaceChildren(), send: v => save(id, 'reply', { note: n.id, ...v }, 'Reply sent.') })); $('textarea', box).focus(); };
  return h('div.note' + (n.done ? '.done' : ''), {},
    h('div.top', {}, h('b', {}, n.name), h('span', {}, WHO[n.role] + ', ' + when(n.at)), n.version !== p.meta.version && h('span', {}, 'on version ' + n.version), n.done && h('b', {}, 'Fixed')),
    where && h('p.small', {}, n.scene ? h('a', { href: go(id, 'script', sceneOf), onclick: () => { jump = 'at-' + n.scene; } }, n.label) : 'About the whole script'),
    h('p.body', {}, n.text),
    n.replies.map(r => h('div.re', {}, h('div.top', {}, h('b', {}, r.name), h('span', {}, WHO[r.role] + ', ' + when(r.at))), h('p.body', {}, r.text))),
    h('div.tools', {}, h('button.link', { onclick: reply }, 'Reply'), role === 'owner' && h('button.link', { onclick: async e => { e.target.disabled = true; try { await save(id, 'noteDone', { note: n.id, done: !n.done, name: mem.get('name:owner') || 'Zaid' }, n.done ? 'Note opened again.' : 'Marked as fixed.'); } catch (x) { toast(say(x)); e.target.disabled = false; } } }, n.done ? 'Open again' : 'Mark as fixed')), box);
}
function notesView(p) {
  const todo = p.state.notes.filter(n => !n.done).reverse(), fixed = p.state.notes.filter(n => n.done).reverse();
  return h('div.narrow', { style: 'padding:26px 0 80px' }, h('h2', {}, todo.length ? plural(todo.length, 'open note') : 'No open notes'),
    h('p.muted', { style: 'margin:8px 0 18px' }, 'Notes on one scene also show under that scene in the script.'), h('button.go', { onclick: () => leaveNote(p) }, 'Leave a note'),
    todo.map(n => noteCard(p, n, true)), fixed.length > 0 && h('h2', { style: 'margin-top:44px' }, 'Fixed'), fixed.map(n => noteCard(p, n, true)));
}

/* progress */
const edits = {};
function brick(n, inside, props) { const done = Math.floor(n / 2), el = h(props ? 'button.brick' : 'span.brick', props); for (let i = 0; i < done; i++) el.append(h('i', { style: `height:${100 / 3}%;bottom:${i * 100 / 3}%` })); if (n % 2) el.append(h('i.busy', { style: `height:${100 / 3}%;bottom:${done * 100 / 3}%` })); if (inside) el.append(h('span', {}, inside)); return el; }
function progressView(p) {
  const { meta, script, state } = p, id = meta.id, pend = edits[id] ||= {}, now = s => pend[s.id] ?? state.progress[s.id] ?? 0, w = work(meta, { progress: { ...state.progress, ...pend } }), own = role === 'owner';
  const pick = (scenes, title) => dialog(title, 'How far is it?', close => h('div.stages', {}, STAGES.map((words, n) => h('button.plain', { type: 'button', onclick: () => { scenes.forEach(s => { if (n === (state.progress[s.id] ?? 0)) delete pend[s.id]; else pend[s.id] = n; }); close(); draw(true); } }, brick(n), words))));
  const count = Object.keys(pend).length, words = scenes => { const c = {}; scenes.forEach(s => { c[now(s)] = (c[now(s)] || 0) + 1; }); const k = Object.keys(c); return k.length === 1 ? 'All ' + STAGES[k[0]].toLowerCase() : k.reverse().map(n => c[n] + ' ' + STAGES[n].toLowerCase()).join(', '); };
  return h('div.wrap', { style: 'padding-bottom:80px' },
    h('div.sum', {}, h('strong', { style: 'grid-row:span 2' }, w.percent + '%'), h('h2', {}, w.percent === 100 ? 'Everything is finished' : w.started ? 'The work so far' : 'Not started yet'), h('p', {}, progressWords(w) + '.' + (state.progressAt ? ' Last change: ' + when(state.progressAt) + '.' : ''))),
    h('div.key', { 'aria-label': 'What the blocks mean' }, [[0, 'Not started'], [2, 'Animated'], [4, 'Rendered'], [6, 'Edited and finished'], [3, 'Striped = being worked on now']].map(([n, t]) => h('div', {}, brick(n), t))),
    script.episodes.map(ep => h('section.epi', {}, h('h3', {}, epName(ep) || 'Scenes', h('small', {}, ep.title && [ep.title, h('br')], epScenes(ep))),
      h('div.bricks', {}, ep.scenes.map((s, n) => { const t = `${s.label}${s.title ? ', ' + s.title : ''}: ${STAGES[now(s)]}`, b = brick(now(s), String(n + 1), { type: 'button', title: t, 'aria-label': t, onclick: () => own ? pick([s], s.label + (s.title ? ', ' + s.title : '')) : toast(t) }); if (s.id in pend) b.classList.add('edited'); return b; })),
      h('p', {}, words(ep.scenes), own && ep.scenes.length > 1 && [h('br'), h('button.link', { onclick: () => pick(ep.scenes, 'All of ' + (ep.short || meta.title)) }, ep.short ? 'Set the whole episode' : 'Set all scenes')]))),
    own && count > 0 && h('div.save', {}, h('p', {}, plural(count, 'scene') + ' changed, not saved yet'), h('button.plain', { onclick: () => { edits[id] = {}; draw(true); } }, 'Undo'),
      h('button.go', { onclick: async e => { e.target.disabled = true; try { const changes = { ...pend }; edits[id] = {}; try { await save(id, 'progress', { changes, name: mem.get('name:owner') || 'Zaid' }, 'Progress saved.'); } catch (x) { edits[id] = changes; throw x; } } catch (x) { toast(say(x)); e.target.disabled = false; } } }, 'Save the progress')),
    h('h2', { style: 'margin-top:46px' }, 'Updates from Zaid'),
    own && h('div.panel', {}, form({ fields: [h('label', { style: 'margin-top:0' }, 'What is new?', h('textarea', { id: 'f-text', maxlength: '4000' })), h('label', {}, 'Link to a video or picture ', h('small', {}, '(you can leave this empty)'), h('input', { id: 'f-link', type: 'url', inputmode: 'url', placeholder: 'https://', maxlength: '600' }))], button: 'Post the update', draft: id + ':update', send: v => save(id, 'update', { ...v, name: mem.get('name:owner') || 'Zaid' }, 'Update posted.') })),
    state.updates.length ? h('ol.done-list', {}, state.updates.map(u => h('li', {}, h('p.muted.small', {}, when(u.at)), h('p', {}, u.text), u.link && /^https:\/\//.test(u.link) && h('p', {}, h('a', { href: u.link, target: '_blank', rel: 'noopener noreferrer' }, 'Open the link')),
      own && h('button.link', { onclick: async () => { try { await save(id, 'deleteUpdate', { update: u.id }, 'Update removed.'); } catch (x) { toast(say(x)); } } }, 'Remove')))) : h('p.muted', { style: 'margin-top:12px' }, 'No updates yet.'));
}

/* budget: only the animator and the budget person ever get this data */
function budgetView(p) {
  const { meta, state } = p, b = state.budget || { history: [] }, id = meta.id;
  const past = (b.history || []).slice(1);
  return h('div.narrow', { style: 'padding:34px 0 80px' },
    b.now ? [h('p.muted', {}, 'Budget for ' + meta.title), h('p.money', {}, money(b.now)), h('p', { style: 'margin-top:10px' }, 'Set by ' + b.now.by + ', ' + when(b.now.at)), b.now.text && h('p', { style: 'margin-top:8px;white-space:pre-line;overflow-wrap:anywhere' }, b.now.text)]
      : [h('h2', {}, role === 'budget' ? 'What is the budget for ' + meta.title + '?' : 'No budget yet'), h('p.muted', { style: 'margin-top:10px' }, meta.kind + (/scene/.test(meta.kind) ? '. ' : `, ${plural(meta.scenes, 'scene')}. `) + (b.asked ? 'Zaid asked for it ' + when(b.askedAt) + '.' : ''))],
    role === 'owner' && h('div.panel', {}, h('p', {}, b.asked ? 'You asked for a budget. It shows as waiting on the budget person’s page.' : b.now ? 'Need a different number? Ask again and it shows as waiting on their page.' : 'Ask, and it shows as waiting on the budget person’s page. Then tell them to have a look.'),
      h('div.form-acts', {}, h('button' + (b.asked ? '' : '.go'), { onclick: async e => { e.target.disabled = true; try { await save(id, 'askBudget', { asked: !b.asked, name: mem.get('name:owner') || 'Zaid' }, b.asked ? 'Request taken back.' : 'Budget asked for.'); } catch (x) { toast(say(x)); e.target.disabled = false; } } }, b.asked ? 'Take the request back' : 'Ask for a budget'))),
    role === 'budget' && h('div.panel', {}, form({
      fields: [h('div.two', {}, h('label', {}, b.now ? 'New amount' : 'Amount', h('input', { id: 'f-amount', inputmode: 'decimal', autocomplete: 'off', placeholder: '0' })), h('label', {}, 'Currency', h('select', { id: 'f-currency' }, CURRENCIES.map(c => h('option', { value: c, selected: c === (b.now?.currency || mem.get('currency') || 'USD') }, c))))),
        h('label', {}, 'Note ', h('small', {}, '(what it covers, when it is paid; you can leave this empty)'), h('textarea', { id: 'f-text', maxlength: '2000' })), nameField()], button: b.now ? 'Change the budget' : 'Set the budget', draft: id + ':money',
      send: v => { mem.set('currency', v.currency); const n = v.amount.replace(/[\s,]/g, ''); if (!/^\d+(\.\d{1,2})?$/.test(n)) throw new Error('bad_amount'); return save(id, 'setBudget', { ...v, amount: Number(n) }, 'Budget saved.'); }
    })),
    past.length > 0 && [h('h2', { style: 'margin-top:36px' }, 'Before that'), h('ol.done-list', {}, past.map(x => h('li', {}, h('p', {}, h('b', {}, money(x)), ', ' + x.by + ', ' + when(x.at)), x.text && h('p.muted', {}, x.text))))]);
}

/* ---------- drawing the page ---------- */
let jump = '', shown = '';
function route() {
  const [, id = '', view = 'script', part] = location.hash.replace(/^#/, '').split('/');
  return { id: /^[a-z0-9-]+$/.test(id) ? id : '', view: ['script', 'progress', 'notes', role !== 'client' && 'budget'].includes(view) ? view : 'script', part };
}
function message(title, words, again) { useTheme('home', null); $('#app').replaceChildren(h('div.narrow', { style: 'padding:18vh 0;text-align:center' }, h('h1', {}, title), h('p', { style: 'margin:16px 0 24px' }, words), again && h('button.go', { onclick: () => start() }, 'Try again'))); }
function draw(stay) {
  const { id, view, part } = route(), y = scrollY, p = open[id];
  if (id ? !p : !home) return;
  useTheme(id || 'home', id ? p.meta.theme : null);
  document.title = id ? p.meta.title + ' - Script Room' : 'Script Room';
  $('#bar').replaceChildren(h('a', { href: '#/' }, id ? 'Back to all scripts' : 'Script Room'), h('span', {}, role === 'owner' ? 'You run this site' : role === 'client' ? 'Client page' : 'Budget page'), h('div', { id: 'read' }));
  $('#app').replaceChildren(id ? projectPage(id, view, part) : homePage());
  const here = id + '/' + view, into = id && shown.split('/')[0] === id; // moving inside one script keeps the big picture out of the way
  if (stay) scrollTo(0, y);
  else if (jump && document.getElementById(jump)) document.getElementById(jump).scrollIntoView({ block: 'start' });
  else if (id && (into || view !== 'script')) { scrollTo(0, Math.max(0, $('.answer').getBoundingClientRect().bottom + scrollY - 48)); }
  else scrollTo(0, 0);
  jump = ''; shown = id ? here : ''; readBar();
  $('.strip a[aria-current="true"]')?.scrollIntoView({ block: 'nearest', inline: 'center' });
}
function readBar() { const el = $('#read'); if (!el) return; const max = document.documentElement.scrollHeight - innerHeight; el.style.transform = `scaleX(${route().id && route().view === 'script' && max > 0 ? Math.min(1, scrollY / max) : 0})`; }

const typing = () => $('dialog') || [...document.querySelectorAll('#app textarea, #app input')].some(i => i === document.activeElement || (i.value && !['f-name', 'f-currency'].includes(i.id)));
async function start(quiet) {
  if (busy) return; busy = true;
  const { id } = route();
  if (!quiet) {
    if (id && !open[id]) { const old = mem.get('open:' + id); if (old) { open[id] = old; role = old.role; } }
    if (!id && !home) { home = mem.get('home'); role = home?.role || role; }
    if (id ? open[id] : home) draw(); else $('#app').replaceChildren(h('p.wait', {}, 'Opening the script room...'));
  }
  const before = JSON.stringify(id ? open[id] : home), had = !!(id ? open[id] : home);
  try {
    await (id ? loadProject(id) : loadHome());
    if (route().id === id && (!had || (JSON.stringify(id ? open[id] : home) !== before && !typing()))) draw(had);
  } catch (e) {
    if (e.message === 'bad_key') message('Private site', key ? ERRORS.bad_key : 'Open this site with the private link Zaid sent you.');
    else if (e.message === 'not_found') { mem.set('open:' + id, null); delete open[id]; message('Not here any more', ERRORS.not_found); }
    else if (!had) message('Could not open it', say(e), true);
    else if (!quiet) toast(say(e));
  }
  busy = false;
  if (route().id !== id) start();
}

addEventListener('hashchange', () => { $('dialog')?.remove(); const k = key; // Back on a phone also closes an open pop-up; what was typed is kept
  takeKey(); const { id } = route(); if (k === key && (id ? open[id] : home)) { draw(); start(true); } else start(); });
addEventListener('scroll', readBar, { passive: true });
document.addEventListener('visibilitychange', () => { if (!document.hidden && !typing()) start(true); });
setInterval(() => { if (!document.hidden && !typing()) start(true); }, 60000);

(async () => {
  // The test page on this PC uses a pretend server with the same rules.
  if (['127.0.0.1', 'localhost'].includes(location.hostname) && !location.search.includes('live')) for (const f of ['core', 'local']) await new Promise(r => document.head.append(h('script', { src: `/test/${f}.js`, onload: r, onerror: r })));
  takeKey();
  if (!key) message('Private site', 'Open this site with the private link Zaid sent you.'); else start();
})();
