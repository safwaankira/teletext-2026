// Template checks shared by layout and pages tests. Written from design.md, not from layout.mjs.
import assert from 'node:assert/strict';
import { rowRuns } from '../core/attributes.mjs';

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const two = (n) => String(n).padStart(2, '0');

/** Row 0 template: WHITE P<num> YELLOW "TELETEXT 2026" space WHITE date YELLOW clock. */
export function checkHeader(row, num, now) {
  const d = new Date(now);
  assert.equal(row.length, 40);
  assert.equal(row.charCodeAt(0), 0x07);
  assert.equal(row.slice(1, 5), `P${num}`);
  assert.equal(row.charCodeAt(5), 0x03);
  assert.equal(row.slice(6, 20), 'TELETEXT 2026 ');
  assert.equal(row.charCodeAt(20), 0x07);
  assert.equal(row.slice(21, 31), `${DAYS[d.getUTCDay()]} ${two(d.getUTCDate())} ${MONTHS[d.getUTCMonth()]}`);
  assert.equal(row.charCodeAt(31), 0x03);
  assert.equal(row.slice(32), `${two(d.getUTCHours())}:${two(d.getUTCMinutes())}/${two(d.getUTCSeconds())}`);
}

const LABELS = {
  index: ['Index', 'Next', 'Prev', 'Sources'],
  story: ['Index', 'Next', 'Prev', 'Link'],
  link: ['Index', 'Next', 'Story', 'Sources'],
  sources: ['Index', 'Next', 'Prev', 'Sources'],
};

/** Row 23 template: RED label9, GREEN label9, YELLOW label9, BLUE NEW_BG WHITE label7. */
export function checkFastext(row, kind) {
  const [r, g, y, b] = LABELS[kind];
  assert.equal(row, `\x01${r.padEnd(9)}\x02${g.padEnd(9)}\x03${y.padEnd(9)}\x04\x1d\x07${b.padEnd(7)}`);
}

export function checkDoubleHeight(frame) {
  frame.forEach((row, r) => {
    if (rowRuns(row).some((run) => run.double)) {
      assert.ok(r < 23, 'double height on the last row');
      assert.equal(frame[r + 1], ' '.repeat(40), `row ${r + 1} under a double-height row`);
    }
  });
}
