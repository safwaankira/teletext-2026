// Pure navigation reducer and status formatter. No DOM, no clock: time arrives in events.
// Unit-tested under node (test/nav.test.mjs); app.mjs feeds it keyboard, button and timer events.

export const FOUND_MS = 600; // a page that exists arrives after the counter has ticked this long
export const NOT_FOUND_MS = 1500; // a page that does not exist is given up on after this long
export const FIRST_PAGE = 100;
export const LAST_PAGE = 899;
export const FASTEXT_KEYS = ['red', 'green', 'yellow', 'blue'];

/** Page lookup tables for a deck: number of subpages per page number, and pages by "num/sub". */
export function indexDeck(deck) {
  const subs = new Map();
  const byKey = new Map();
  for (const p of deck.pages) {
    subs.set(p.num, Math.max(subs.get(p.num) ?? 0, p.sub));
    byKey.set(`${p.num}/${p.sub}`, p);
  }
  return { subs, byKey, links: deck.links ?? {} };
}

/**
 * Initial state for a deck, showing page 100 (or the lowest page if a deck has no 100).
 * `reducedMotion` lands found pages on the next tick and keeps the counter still.
 */
export function initState(deck, { reducedMotion = false } = {}) {
  const index = indexDeck(deck);
  const start = index.subs.has(FIRST_PAGE) ? FIRST_PAGE : Math.min(...index.subs.keys());
  return {
    deck, index, num: start, sub: 1, entry: '', search: null, message: '',
    reducedMotion, foundMs: reducedMotion ? 0 : FOUND_MS, notFoundMs: NOT_FOUND_MS,
  };
}

/** The deck page currently on screen. */
export function currentPage(state) {
  return state.index.byKey.get(`${state.num}/${state.sub}`);
}

const nextCounter = (c) => (c >= LAST_PAGE ? FIRST_PAGE : c + 1);
const show = (state, num) => ({ ...state, num, sub: 1, entry: '', search: null, message: '' });

function digit(state, d, now) {
  if (!/^[0-9]$/.test(d)) return state;
  if (!state.entry && (d === '0' || d === '9')) {
    return { ...state, message: `Page numbers run from ${FIRST_PAGE} to ${LAST_PAGE}.` };
  }
  const entry = state.entry + d;
  if (entry.length < 3) return { ...state, entry, search: null, message: '' };
  return { ...state, entry: '', message: '', search: { target: Number(entry), start: now, counter: state.num } };
}

function tick(state, now) {
  const s = state.search;
  if (!s) return state;
  const elapsed = now - s.start;
  if (s.target !== null) {
    if (state.index.subs.has(s.target) && elapsed >= state.foundMs) return show(state, s.target);
    if (!state.index.subs.has(s.target) && elapsed >= state.notFoundMs) {
      return { ...state, search: null, message: `Page ${s.target} not found` };
    }
  }
  if (state.reducedMotion) return state;
  return { ...state, search: { ...s, counter: nextCounter(s.counter) } };
}

function subpage(state, dir) {
  const of = state.index.subs.get(state.num) ?? 1;
  if (of < 2) return state;
  const sub = ((state.sub - 1 + Math.sign(dir) + of) % of) + 1;
  return { ...state, sub };
}

function fastext(state, key) {
  if (!FASTEXT_KEYS.includes(key)) return state;
  const target = state.index.links[String(state.num)]?.[key];
  if (!Number.isInteger(target)) return state;
  if (!state.index.subs.has(target)) return { ...state, message: `Page ${target} not found` };
  return show(state, target);
}

/**
 * (state, event) -> state. Events:
 *   {type:'digit', digit:'0'-'9', now}   build a 3-digit entry; the third digit starts a search
 *   {type:'tick', now}                    advance the counter, land on a found page or give up
 *   {type:'subpage', dir: 1 | -1}         next or previous subpage, wrapping
 *   {type:'fastext', key:'red'|'green'|'yellow'|'blue'}  follow the deck's link map
 *   {type:'cancel'}                       clear a partly typed number or a search
 *   {type:'tune-start', now}              the counter ticks with no target until a deck arrives
 *   {type:'tune-fail', message}           stop ticking, show the message, keep the current deck
 *   {type:'deck', deck, message?}         load a new deck at page 100
 */
export function reduce(state, event) {
  switch (event.type) {
    case 'digit': return digit(state, String(event.digit), event.now);
    case 'tick': return tick(state, event.now);
    case 'subpage': return subpage(state, event.dir);
    case 'fastext': return fastext(state, event.key);
    case 'cancel': return { ...state, entry: '', search: state.search?.target === null ? state.search : null };
    case 'tune-start': return { ...state, entry: '', message: '', search: { target: null, start: event.now, counter: state.num } };
    case 'tune-fail': return { ...state, search: state.search?.target === null ? null : state.search, message: event.message };
    case 'deck': return { ...initState(event.deck, { reducedMotion: state.reducedMotion }), message: event.message ?? '' };
    default: return state;
  }
}

/**
 * What the header row shows instead of the page's own number while typing or searching:
 * {page: 'P1' | 'P10' | 'P101', counter: number | null}, or null when nothing is pending.
 */
export function headerOverlay(state) {
  if (state.entry) return { page: `P${state.entry}`, counter: null };
  if (state.search) {
    const t = state.search.target;
    return { page: t === null ? `P${state.num}` : `P${t}`, counter: state.search.counter };
  }
  return null;
}

/**
 * The source(s) behind a page: a story or link page's own source (`page.src`), else every
 * source of the deck (one object when there is one, an array for a total).
 */
export function sourceFor(page, deck) {
  const list = deck?.sources ?? [];
  if (Number.isInteger(page?.src) && list[page.src]) return list[page.src];
  return list.length === 1 ? list[0] : list;
}

const thousands = (n) => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ',');

/**
 * Status bar text from the deck's measured numbers, unchanged.
 * `source` is one source {bytes, truncated}, or an array of them (shown as a total).
 */
export function formatStatus(page, source) {
  const pagePart = page && Number.isFinite(page.bytes) ? `Page ${thousands(page.bytes)} bytes` : 'Page not measured';
  const list = (Array.isArray(source) ? source : [source]).filter((s) => s && Number.isFinite(s.bytes));
  if (!list.length) return `${pagePart} | Source not measured`;
  if (list.length === 1) {
    const s = list[0];
    return `${pagePart} | Source ${s.truncated ? '3 MB or more' : `${thousands(s.bytes)} bytes`} (document only)`;
  }
  const total = list.reduce((sum, s) => sum + s.bytes, 0);
  const more = list.some((s) => s.truncated) ? ' or more' : '';
  return `${pagePart} | ${list.length} sources ${thousands(total)} bytes${more} (documents only)`;
}
