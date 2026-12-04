// Word wrap and frame builders. Pure: the clock is passed in as `now`.
import { ATTR } from './attributes.mjs';
import { norm } from './text.mjs';

/**
 * Greedy word wrap. Words of `width` characters or fewer are never split.
 * Longer words start on a fresh row and are cut into (width - 1)-character chunks,
 * each row marked `cont: true` (the hard-split marker goes in the last column);
 * the final chunk continues the row normally.
 */
export function wrap(text, width = 39) {
  const rows = [];
  let cur = '';
  for (let word of String(text).split(' ')) {
    if (!word) continue;
    if (word.length <= width) {
      if (!cur) cur = word;
      else if (cur.length + 1 + word.length <= width) cur += ' ' + word;
      else { rows.push({ text: cur, cont: false }); cur = word; }
      continue;
    }
    if (cur) rows.push({ text: cur, cont: false });
    while (word.length > width) {
      rows.push({ text: word.slice(0, width - 1), cont: true });
      word = word.slice(width - 1);
    }
    cur = word;
  }
  if (cur) rows.push({ text: cur, cont: false });
  return rows;
}


export const BODY_FIRST = 3;
export const BODY_LAST = 21;
export const BODY_ROWS = BODY_LAST - BODY_FIRST + 1; // 19
export const MAX_SUBPAGES = 99;
export const SPLIT_MARKER = ATTR.STEADY;

export const FASTEXT = Object.freeze({
  index: ['Index', 'Next', 'Prev', 'Sources'],
  story: ['Index', 'Next', 'Prev', 'Link'],
  link: ['Index', 'Next', 'Story', 'Sources'],
  sources: ['Index', 'Next', 'Prev', 'Sources'],
});

const C = (code) => String.fromCharCode(code);
const fit = (s, n) => String(s).slice(0, n).padEnd(n, ' ');
const p2 = (n) => String(n).padStart(2, '0');
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const BLANK_ROW = ' '.repeat(40);

function checkNum(num) {
  if (!Number.isInteger(num) || num < 100 || num > 899) throw new TypeError(`page number must be 100-899, got ${num}`);
}

/** Row 0: page number, service name, UTC date and clock from the injected `now`. */
export function headerRow(num, now) {
  checkNum(num);
  const d = now === undefined || now === null ? new Date(NaN) : new Date(now);
  if (Number.isNaN(d.getTime())) throw new TypeError('headerRow: `now` must be a valid date or timestamp');
  const date = `${DAYS[d.getUTCDay()]} ${p2(d.getUTCDate())} ${MONTHS[d.getUTCMonth()]}`;
  const clock = `${p2(d.getUTCHours())}:${p2(d.getUTCMinutes())}/${p2(d.getUTCSeconds())}`;
  return C(ATTR.WHITE) + `P${num}` + C(ATTR.YELLOW) + 'TELETEXT 2026 ' + C(ATTR.WHITE) + date + C(ATTR.YELLOW) + clock;
}

/** Row 23: red, green, yellow slots of 9 label cells; blue slot is white on blue, 7 cells. */
export function fastextRow([red, green, yellow, blue]) {
  return C(ATTR.RED) + fit(red, 9) + C(ATTR.GREEN) + fit(green, 9) + C(ATTR.YELLOW) + fit(yellow, 9)
    + C(ATTR.BLUE) + C(ATTR.NEW_BG) + C(ATTR.WHITE) + fit(blue, 7);
}

/** Row 1: colour, double height, 38 cells of label. Row 2 stays blank under it. */
export function titleRow(label, colour = ATTR.CYAN) {
  return C(colour) + C(ATTR.DOUBLE) + fit(label, 38);
}

/** Body row: colour at col 0, text in cols 1-39, or 38 cells plus the hard-split marker. */
export function bodyRow(text, colour = ATTR.WHITE, cont = false) {
  return C(colour) + (cont ? fit(text, 38) + C(SPLIT_MARKER) : fit(text, 39));
}

const statusRow = (text) => (text ? C(ATTR.CYAN) + fit(text, 39) : BLANK_ROW);

/**
 * Paginate body lines [{text, cont, colour}] (or prebuilt [{row}]) into frames of 24 rows.
 * Returns {frames, truncated}; at most `maxSubpages` frames.
 */
export function buildFrames(lines, { num, now, title, fastext, maxSubpages = MAX_SUBPAGES }) {
  const header = headerRow(num, now);
  const bottom = fastextRow(fastext);
  const pages = Math.max(1, Math.ceil(lines.length / BODY_ROWS));
  const of = Math.min(pages, maxSubpages);
  const truncated = pages > maxSubpages;
  const frames = [];
  for (let i = 0; i < of; i++) {
    const body = lines.slice(i * BODY_ROWS, (i + 1) * BODY_ROWS).map((l) => l.row ?? bodyRow(l.text, l.colour, l.cont));
    while (body.length < BODY_ROWS) body.push(BLANK_ROW);
    const sub = `${i + 1}/${of}`;
    let status = of > 1 ? `Subpage ${sub}  Arrow keys for more` : '';
    if (truncated && i === of - 1) status = `${sub} Text continues at the source`;
    frames.push([header, title, BLANK_ROW, ...body, statusRow(status), bottom]);
  }
  return { frames, truncated };
}

/** Body lines for a headline (yellow) and text (white), with one blank line between. */
export function storyLines(title, text) {
  const lines = wrap(title).map((r) => ({ ...r, colour: ATTR.YELLOW }));
  if (title && text) lines.push({ text: '', cont: false, colour: ATTR.WHITE });
  for (const r of wrap(text)) lines.push({ ...r, colour: ATTR.WHITE });
  return lines;
}

/**
 * Frames for one story page. Returns {frames, droppedChars}; droppedChars is the
 * measured number of normalised characters cut by the 99-subpage limit (0 below it).
 */
export function storyFrames(story, { num, label = '', now, fastext = FASTEXT.story, colour = ATTR.CYAN }) {
  const { frames, truncated } = buildFrames(storyLines(story.title, story.text), {
    num, now, title: titleRow(label, colour), fastext,
  });
  const droppedChars = truncated ? norm(`${story.title} ${story.text}`).length - bodyText(frames).length : 0;
  return { frames, droppedChars };
}

/** Body rows 3-21 read back as text: marker rows join the next row with no space. */
export function bodyText(frames) {
  let out = '';
  for (const f of frames) {
    for (let r = BODY_FIRST; r <= BODY_LAST; r++) {
      const row = f[r];
      if (row.charCodeAt(39) === SPLIT_MARKER) out += row.slice(1, 39);
      else out += row.slice(1).replace(/ +$/, '') + ' ';
    }
  }
  return norm(out);
}
