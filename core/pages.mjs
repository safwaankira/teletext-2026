// Page numbers, index, link pages, sources page and the Fastext link map. Pure.
import { ATTR } from './attributes.mjs';
import { wrap, buildFrames, storyFrames, storyLines, titleRow, FASTEXT } from './layout.mjs';

export const INDEX = 100;
export const SOURCES = 500;
export const FIRST_STORY = 101;
export const MAX_STORIES = 399; // 101-499
export const LINK_OFFSET = 400; // story s has its link page at s + 400

const C = (code) => String.fromCharCode(code);
const fit = (s, n) => String(s).slice(0, n).padEnd(n, ' ');
const BAND = '\x23\x2f\x7f\x7f\x7f\x7f\x7f\x3d\x2c'; // 9 sextants, a short mosaic band
const NO_TEXT = 'No readable text found at this address.';

/** Index headline: 35 cells; longer ones cut at the last word boundary within 32 chars plus "...". */
export function indexHeadline(title) {
  if (title.length <= 35) return title;
  const cut = title.slice(0, 33).lastIndexOf(' ');
  return (cut > 0 ? title.slice(0, cut) : title.slice(0, 32)) + '...';
}

const indexEntry = (num, headline) => C(ATTR.WHITE) + String(num) + C(ATTR.CYAN) + fit(indexHeadline(headline), 35);
const indexTitle = (title) => C(ATTR.YELLOW) + C(ATTR.DOUBLE) + fit(title, 28) + C(ATTR.MOS_CYAN) + BAND;
const thousands = (n) => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ',');

function hostOf(url) {
  try { return new URL(url).hostname; } catch { return ''; }
}

const textLines = (text, colour = ATTR.WHITE) => wrap(text).map((r) => ({ ...r, colour }));
const blank = { text: '', cont: false, colour: ATTR.WHITE };

function sourceLines(src) {
  const lines = textLines(src.label, ATTR.YELLOW);
  if (src.url) lines.push(...textLines(String(src.url), ATTR.CYAN));
  let bytes = 'not measured';
  if (Number.isFinite(src.bytes)) bytes = `${thousands(src.bytes)} bytes${src.truncated ? ' or more (read stopped)' : ''}`;
  lines.push(...textLines(`Source document: ${bytes}`));
  if (src.fetchedAt) lines.push(...textLines(`Fetched: ${String(src.fetchedAt)}`));
  lines.push(...textLines(`Stories paged: ${src.paged}. Not paged: ${src.dropped}.`));
  lines.push(...textLines(`Stories cut at 99 subpages: ${src.cut}.`));
  return lines;
}

/**
 * Build a deck from sources [{doc, url, bytes, truncated, fetchedAt, label?}].
 * `label` is a neutral name chosen by the host (for example 'World news'); when given it
 * replaces the document's own title on the index, story, link and sources pages.
 * Returns {pages:[{num, sub, of, kind, frame, src?}], links, dropped, truncatedPages, sources}.
 * `src` (story and link pages) is the index of the page's source in `sources`.
 */
export function buildDeck(sources, { now, maxStories = MAX_STORIES } = {}) {
  const srcs = sources.map((s) => ({
    ...s,
    label: (typeof s.label === 'string' && s.label.trim()) || s.doc.title || hostOf(s.url) || 'A news site',
    paged: 0,
    dropped: s.doc.dropped ?? 0,
    cut: 0,
  }));

  // Round-robin interleave so the index shows a mix of sources.
  const all = [];
  for (let k = 0; srcs.some((s) => k < s.doc.stories.length); k++) {
    srcs.forEach((s, si) => { if (k < s.doc.stories.length) all.push({ story: s.doc.stories[k], si }); });
  }
  const cap = Math.max(0, Math.min(MAX_STORIES, Math.floor(maxStories)));
  const paged = all.slice(0, cap);
  for (const { si } of all.slice(cap)) srcs[si].dropped++;
  for (const { si } of paged) srcs[si].paged++;
  const n = paged.length;

  const pages = [];
  const links = {};
  const truncatedPages = [];
  const add = (num, kind, frames, link, src) => {
    frames.forEach((frame, i) => pages.push({ num, sub: i + 1, of: frames.length, kind, frame, ...(src === undefined ? {} : { src }) }));
    links[String(num)] = { red: INDEX, ...link };
  };
  const first = n ? FIRST_STORY : INDEX;
  const last = n ? FIRST_STORY + n - 1 : INDEX;
  const next = (i) => FIRST_STORY + ((i + 1) % n);
  const prev = (i) => FIRST_STORY + ((i - 1 + n) % n);

  // 100: index.
  const entries = n
    ? paged.map(({ story }, i) => ({ row: indexEntry(FIRST_STORY + i, story.title || story.text) }))
    : textLines(NO_TEXT);
  const indexLabel = srcs.length === 1 ? srcs[0].label : 'TOP STORIES';
  add(INDEX, 'index', buildFrames(entries, { num: INDEX, now, title: indexTitle(indexLabel), fastext: FASTEXT.index }).frames,
    { green: first, yellow: last, blue: SOURCES });

  // 101-499: stories.
  paged.forEach(({ story, si }, i) => {
    const num = FIRST_STORY + i;
    const { frames, droppedChars } = storyFrames(story, { num, label: srcs[si].label, now });
    if (droppedChars > 0) { truncatedPages.push({ num, droppedChars }); srcs[si].cut++; }
    add(num, 'story', frames, { green: next(i), yellow: prev(i), blue: num + LINK_OFFSET }, si);
  });

  // 500: sources.
  const srcBody = srcs.length ? srcs.flatMap((s, i) => (i ? [blank, ...sourceLines(s)] : sourceLines(s))) : textLines('No sources.');
  add(SOURCES, 'sources', buildFrames(srcBody, { num: SOURCES, now, title: titleRow('SOURCES', ATTR.MAGENTA), fastext: FASTEXT.sources }).frames,
    { green: first, yellow: last, blue: SOURCES });

  // 501-899: link pages.
  paged.forEach(({ story, si }, i) => {
    const num = FIRST_STORY + i + LINK_OFFSET;
    const body = storyLines(story.title || story.text.split(' ').slice(0, 8).join(' '), '');
    body.push(blank);
    if (story.link) body.push(...textLines('Read the full story at:'), ...textLines(story.link, ATTR.CYAN));
    else body.push(...textLines('This story came without a link.'));
    body.push(blank, ...textLines(`From: ${srcs[si].label}`));
    const { frames } = buildFrames(body, { num, now, title: titleRow(srcs[si].label, ATTR.GREEN), fastext: FASTEXT.link });
    add(num, 'link', frames, { green: next(i), yellow: FIRST_STORY + i, blue: SOURCES }, si);
  });

  const dropped = srcs.reduce((sum, s) => sum + s.dropped, 0);
  const meta = srcs.map((s) => ({
    url: s.url ?? null, bytes: s.bytes ?? null, truncated: Boolean(s.truncated), fetchedAt: s.fetchedAt ?? null, title: s.label,
  }));
  return { pages, links, dropped, truncatedPages, sources: meta };
}
