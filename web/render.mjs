// Decoded frame -> DOM. Attribute semantics come from core rowRuns; this file only maps runs to spans.
// The functions above renderGrid are pure (strings in, data out) and tested under node.
import { rowRuns } from './core/attributes.mjs';

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const p2 = (n) => String(n).padStart(2, '0');
const isControl = (row, col) => row.charCodeAt(col) < 0x20;

/** Rows to draw: a double-height row covers the row under it, which is left out. */
export function frameView(frame) {
  const rows = [];
  for (let r = 0; r < frame.length; r++) {
    const runs = rowRuns(frame[r]);
    const double = runs.some((run) => run.double) && r < frame.length - 1;
    rows.push({ r, double, runs });
    if (double) r++;
  }
  return rows;
}

/** Header row with cols 21-39 set to the viewer's local date and clock (stored frames keep compile time). */
export function withClock(row, date) {
  if (!isControl(row, 20) || !isControl(row, 31)) return row;
  const day = `${DAYS[date.getDay()]} ${p2(date.getDate())} ${MONTHS[date.getMonth()]}`;
  const clock = `${p2(date.getHours())}:${p2(date.getMinutes())}/${p2(date.getSeconds())}`;
  return row.slice(0, 21) + day + row[31] + clock;
}

/**
 * Header row while typing or searching: cols 1-4 show the typed number, and while the counter
 * ticks cols 6-18 show it after the service name. `overlay` comes from nav.headerOverlay.
 */
export function withOverlay(row, overlay) {
  if (!overlay || !isControl(row, 0) || !isControl(row, 5)) return row;
  const service = overlay.counter === null || overlay.counter === undefined
    ? row.slice(6, 19)
    : `TELETEXT ${overlay.counter}`.padEnd(13).slice(0, 13);
  return row[0] + overlay.page.padEnd(4).slice(0, 4) + row[5] + service + row.slice(19);
}

/** The displayed text of a row without mosaics or control cells, trimmed. */
export function rowText(row) {
  return rowRuns(row).filter((r) => !r.mosaic && !r.conceal).map((r) => r.text).join('')
    .replace(/[^\x20-\x7e]/g, ' ').replace(/\s+/g, ' ').trim();
}

/** Fastext labels from row 23: four slots of 10 cells. */
export function fastextLabels(frame) {
  const row = frame[23];
  return [0, 10, 20, 30].map((c) => row.slice(c, c + 10).replace(/[\x00-\x1f]/g, ' ').trim());
}

/** Visually hidden heading text: page number, subpage and the page's title row. */
export function pageHeading(page, frame) {
  const sub = page.of > 1 ? `, subpage ${page.sub} of ${page.of}` : '';
  const title = rowText(frame[1]);
  return `Page ${page.num}${sub}${title ? `: ${title}` : ''}`;
}

/** Lit sextants of a mosaic code: bits 0-4 and bit 6, top-left to bottom-right. */
export function sextants(code) {
  return [0, 1, 2, 3, 4, 6].map((b) => Boolean(code & (1 << b)));
}

// ---- DOM ----

function mosaicCell(doc, code, separated) {
  const cell = doc.createElement('span');
  cell.className = separated ? 'm sep' : 'm';
  for (const on of sextants(code)) {
    const i = doc.createElement('i');
    if (on) i.className = 'on';
    cell.append(i);
  }
  return cell;
}

function runSpan(doc, run) {
  const span = doc.createElement('span');
  span.className = `f${run.fg} b${run.bg}${run.flash ? ' fl' : ''}`;
  if (run.conceal) { span.textContent = ' '.repeat(run.cells); return span; }
  if (run.mosaic) {
    span.setAttribute('aria-hidden', 'true');
    for (let i = 0; i < run.text.length; i++) span.append(mosaicCell(doc, run.text.charCodeAt(i), run.separated));
    return span;
  }
  // Alpha text. G0 0x7F is a solid block: drawn as a full mosaic cell, hidden from screen readers.
  let text = '';
  const flush = () => { if (text) { span.append(text); text = ''; } };
  for (const ch of run.text) {
    if (ch === '\x7f') { flush(); const b = mosaicCell(doc, 0x7f, false); b.setAttribute('aria-hidden', 'true'); span.append(b); }
    else text += ch;
  }
  flush();
  return span;
}

/** One row element. Rows 0 and 23 (header and Fastext) are hidden from screen readers: the heading and buttons say the same. */
export function rowElement(doc, { r, double, runs }) {
  const div = doc.createElement('div');
  div.className = double ? 'row dbl' : 'row';
  div.dataset.row = String(r);
  if (r === 0 || r === 23) div.setAttribute('aria-hidden', 'true');
  const inner = doc.createElement('span');
  inner.className = 'in';
  for (const run of runs) inner.append(runSpan(doc, run));
  div.append(inner);
  return div;
}

/** Replace the grid's contents with the frame. Returns the header row element for clock updates. */
export function renderGrid(grid, frame) {
  const doc = grid.ownerDocument;
  grid.replaceChildren(...frameView(frame).map((row) => rowElement(doc, row)));
  return grid.firstChild;
}

/** Redraw only the header row (clock ticks and the search counter) without touching the rest. */
export function renderHeader(grid, row) {
  const el = rowElement(grid.ownerDocument, { r: 0, double: false, runs: rowRuns(row) });
  if (grid.firstChild) grid.firstChild.replaceWith(el);
  else grid.append(el);
}
