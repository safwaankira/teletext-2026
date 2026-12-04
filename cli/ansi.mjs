// Frame to ANSI terminal text via rowRuns, so attribute semantics stay in /core.
import { rowRuns } from '../core/attributes.mjs';

const ESC = '\x1b[';
const RESET = `${ESC}0m`;

/** Unicode sextant for a mosaic code (bits 0-4 and 6 = the six cells), or '#' in ASCII mode. */
export function sextant(code, ascii = false) {
  const v = (code & 0x1f) | ((code & 0x40) >> 1);
  if (v === 0) return ' ';
  if (ascii) return '#';
  if (v === 21) return '\u258c'; // left column
  if (v === 42) return '\u2590'; // right column
  if (v === 63) return '\u2588'; // full block
  return String.fromCodePoint(0x1fb00 + v - 1 - (v > 21) - (v > 42));
}

function runText(run, ascii) {
  if (run.conceal) return ' '.repeat(run.cells);
  let out = '';
  for (let i = 0; i < run.text.length; i++) {
    const c = run.text.charCodeAt(i);
    if (run.mosaic) out += sextant(c, ascii);
    else if (c === 0x7f) out += ascii ? '#' : '\u2588'; // G0 0x7F is a solid block
    else out += run.text[i];
  }
  return out;
}

/** One row as terminal text. Foreground uses bright ANSI colours, background the normal set. */
export function renderRow(row, { color = true, ascii = false } = {}) {
  const runs = rowRuns(row);
  if (!color) return runs.map((r) => runText(r, ascii)).join('');
  return runs.map((r) => `${ESC}${r.double ? '1;' : ''}${90 + r.fg};${40 + r.bg}m${runText(r, ascii)}`).join('') + RESET;
}

/** 24-row frame to lines. A double-height row is shown as one row and the row under it is skipped. */
export function renderFrame(frame, opts = {}) {
  const lines = [];
  for (let r = 0; r < frame.length; r++) {
    lines.push(renderRow(frame[r], opts));
    if (rowRuns(frame[r]).some((run) => run.double)) r++;
  }
  return lines.join('\n');
}

const thousands = (n) => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ',');

/** Status line with the measured numbers from the deck, unchanged. */
export function statusLine(page, source) {
  let src = 'Source not measured';
  if (source && Number.isFinite(source.bytes)) {
    src = source.truncated ? 'Source 3 MB or more' : `Source ${thousands(source.bytes)} bytes`;
    src += ' (document only)';
  }
  return `Page ${page.num}/${page.sub} of ${page.of} | ${thousands(page.bytes)} page bytes | ${src}`;
}
