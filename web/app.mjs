// App wiring: load the preloaded deck, route keyboard, button and timer events through nav.mjs,
// and draw with render.mjs. All state changes go through the pure reducer.
import { decodeFrame, encodeRows } from './core/encode.mjs';
import { ATTR } from './core/attributes.mjs';
import { initState, reduce, currentPage, headerOverlay, formatStatus, sourceFor, FASTEXT_KEYS } from './nav.mjs';
import { renderGrid, renderHeader, withClock, withOverlay, fastextLabels, pageHeading } from './render.mjs';
import { setupTuneIn } from './tune.mjs';

const $ = (id) => document.getElementById(id);
const grid = $('grid');
const els = {
  heading: $('page-heading'), status: $('status'), msg: $('msg'), announce: $('announce'),
  entry: $('entry').querySelector('span'), screen: $('screen'), scan: $('scanlines'),
  fastext: [...document.querySelectorAll('[data-key]')],
};
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
const TICK_MS = 50;

// ---- Decks ----

const frames = new WeakMap();
function frameOf(page) {
  if (!frames.has(page)) frames.set(page, decodeFrame(page.rows));
  return frames.get(page);
}

/** Check the shape and decode every frame up front, so a corrupt deck fails here and not mid-flip. */
export function checkDeck(deck) {
  if (!deck || !Array.isArray(deck.pages) || !deck.pages.some((p) => p.num === 100 && p.sub === 1)) {
    throw new TypeError('deck has no page 100');
  }
  for (const p of deck.pages) {
    if (!Number.isInteger(p.num) || !Number.isInteger(p.sub) || !Array.isArray(p.rows)) throw new TypeError('bad page in deck');
    frameOf(p);
  }
  return deck;
}

const C = (code) => String.fromCharCode(code);
const fit = (s, n) => String(s).slice(0, n).padEnd(n, ' ');

/** Built-in page 100 for when the preloaded deck cannot load. Its byte size is measured like any other page. */
function fallbackDeck() {
  const body = [
    'The preloaded pages could not load.',
    '',
    'Paste a web address or feed into the',
    'Tune in box to compile it to Teletext.',
  ].map((t) => C(ATTR.WHITE) + fit(t, 39));
  const frame = [
    C(ATTR.WHITE) + 'P100' + C(ATTR.YELLOW) + 'TELETEXT 2026 ' + C(ATTR.WHITE) + 'Thu 01 Jan' + C(ATTR.YELLOW) + '00:00/00',
    C(ATTR.YELLOW) + C(ATTR.DOUBLE) + fit('TELETEXT 2026', 38),
    ' '.repeat(40),
    ...body,
    ...Array.from({ length: 22 - 3 - body.length }, () => ' '.repeat(40)),
    C(ATTR.CYAN) + fit('No pages loaded', 39),
    C(ATTR.RED) + fit('Index', 9) + C(ATTR.GREEN) + fit('', 9) + C(ATTR.YELLOW) + fit('', 9) + C(ATTR.BLUE) + C(ATTR.NEW_BG) + C(ATTR.WHITE) + fit('', 7),
  ];
  const rows = encodeRows(frame);
  return {
    version: 1, source: null, sources: [],
    pages: [{ num: 100, sub: 1, of: 1, kind: 'index', rows, bytes: new TextEncoder().encode(rows.join('\n')).length }],
    links: { 100: { red: 100, green: 100, yellow: 100, blue: 100 } },
    dropped: 0, truncatedPages: [],
  };
}

async function loadDefaultDeck() {
  try {
    const res = await fetch('decks/default.json');
    if (!res.ok) throw new Error(`status ${res.status}`);
    return { deck: checkDeck(await res.json()), message: '' };
  } catch {
    return { deck: fallbackDeck(), message: 'The preloaded pages could not load. You can still tune in to a web page or feed.' };
  }
}

// ---- Drawing ----

let state = null;
let drawn = null; // the page object currently in the grid
let ticker = 0;
let announcedSearch = null; // the search target last announced to screen readers

function setText(el, text) {
  if (el.textContent !== text) el.textContent = text;
}

function drawHeader(frame) {
  renderHeader(grid, withOverlay(withClock(frame[0], new Date()), headerOverlay(state)));
}

function draw() {
  const page = currentPage(state);
  const frame = frameOf(page);
  if (page !== drawn) {
    const first = drawn === null;
    renderGrid(grid, frame);
    const heading = pageHeading(page, frame);
    setText(els.heading, heading);
    if (!first) setText(els.announce, heading);
    setText(els.status, formatStatus(page, sourceFor(page, state.deck)));
    fastextLabels(frame).forEach((label, i) => setText(els.fastext[i], label || FASTEXT_KEYS[i]));
    drawn = page;
  }
  drawHeader(frame);
  const target = state.search?.target ?? null;
  if (target !== null && target !== announcedSearch) setText(els.announce, `Searching for page ${target}`);
  announcedSearch = target;
  const overlay = headerOverlay(state);
  setText(els.entry, overlay ? overlay.page.slice(1).padEnd(3, '-') : String(state.num));
  setText(els.msg, state.message);
  if (state.search && !ticker) ticker = setInterval(() => dispatch({ type: 'tick', now: performance.now() }), TICK_MS);
  if (!state.search && ticker) { clearInterval(ticker); ticker = 0; }
}

export function dispatch(event) {
  const next = reduce(state, event);
  if (next === state) return;
  state = next;
  draw();
}

/** Scale glyph rows so 40 monospace cells span the grid exactly, whatever font the device has. */
function fitGrid() {
  const probe = document.createElement('span');
  probe.textContent = '0'.repeat(40);
  probe.style.cssText = 'position:absolute;visibility:hidden;white-space:pre';
  grid.append(probe);
  const natural = probe.getBoundingClientRect().width;
  probe.remove();
  if (natural > 0) grid.style.setProperty('--sx', (grid.clientWidth / natural).toFixed(4));
}

// ---- Input ----

const KEY_TO_FASTEXT = { r: 'red', g: 'green', y: 'yellow', b: 'blue' };

function onKey(e) {
  if (!state || e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return;
  if (e.target instanceof Element && e.target.closest('input, textarea, select, [contenteditable="true"]')) return;
  const now = performance.now();
  let event = null;
  if (/^[0-9]$/.test(e.key)) event = { type: 'digit', digit: e.key, now };
  else if (e.key === 'ArrowRight') event = { type: 'subpage', dir: 1 };
  else if (e.key === 'ArrowLeft') event = { type: 'subpage', dir: -1 };
  else if (e.key === 'Escape') event = { type: 'cancel' };
  else if (KEY_TO_FASTEXT[e.key.toLowerCase()]) event = { type: 'fastext', key: KEY_TO_FASTEXT[e.key.toLowerCase()] };
  if (!event) return;
  e.preventDefault();
  dispatch(event);
}

function wireControls() {
  document.addEventListener('keydown', onKey);
  for (const b of els.fastext) b.addEventListener('click', () => dispatch({ type: 'fastext', key: b.dataset.key }));
  for (const b of document.querySelectorAll('[data-digit]')) {
    b.addEventListener('click', () => dispatch({ type: 'digit', digit: b.dataset.digit, now: performance.now() }));
  }
  for (const b of document.querySelectorAll('[data-sub]')) {
    b.addEventListener('click', () => dispatch({ type: 'subpage', dir: Number(b.dataset.sub) }));
  }
  els.scan.addEventListener('click', () => {
    const on = els.scan.getAttribute('aria-pressed') !== 'true';
    els.scan.setAttribute('aria-pressed', String(on));
    els.screen.dataset.scanlines = on ? 'on' : 'off';
  });
  let pending = 0;
  addEventListener('resize', () => { cancelAnimationFrame(pending); pending = requestAnimationFrame(fitGrid); });
  document.fonts?.ready.then(fitGrid);
  // Live clock in the header: redraw row 0 when the second changes.
  let second = -1;
  setInterval(() => {
    const s = new Date().getSeconds();
    if (state && s !== second) { second = s; drawHeader(frameOf(currentPage(state))); }
  }, 250);
}

async function start() {
  fitGrid();
  wireControls();
  const { deck, message } = await loadDefaultDeck();
  state = { ...initState(deck, { reducedMotion }), message };
  draw();
  setupTuneIn({
    form: $('tune'), input: $('tune-url'), button: $('tune-go'),
    onStart: () => dispatch({ type: 'tune-start', now: performance.now() }),
    onDeck: (d, msg) => { checkDeck(d); drawn = null; dispatch({ type: 'deck', deck: d, message: msg }); },
    onFail: (msg) => dispatch({ type: 'tune-fail', message: msg }),
  });
}

start();
