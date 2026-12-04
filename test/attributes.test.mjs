import { test } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { ATTR, PALETTE, contrast, rowRuns } from '../core/attributes.mjs';
import { buildDeck } from '../core/pages.mjs';
import { doc } from './arbitraries.mjs';

const pad = (s) => s.padEnd(40, ' ');
const C = (code) => String.fromCharCode(code);

test('palette luminance matches the design table', () => {
  const expected = [0, 0.2126, 0.7152, 0.9278, 0.0722, 0.2848, 0.7874, 1];
  PALETTE.forEach((p, i) => assert.equal(p.luminance.toFixed(4), expected[i].toFixed(4), p.name));
});

test('contrast on black matches the design table to 2 decimals', () => {
  const onBlack = { 1: '5.25', 2: '15.30', 3: '19.56', 4: '2.44', 5: '6.70', 6: '16.75', 7: '21.00' };
  for (const [i, v] of Object.entries(onBlack)) assert.equal(contrast(Number(i), 0).toFixed(2), v);
});

test('blue on black fails AA, white and yellow on blue pass', () => {
  assert.ok(contrast(ATTR.BLUE, ATTR.BLACK) < 4.5);
  assert.equal(contrast(ATTR.WHITE, ATTR.BLUE).toFixed(2), '8.59');
  assert.equal(contrast(ATTR.YELLOW, ATTR.BLUE).toFixed(2), '8.00');
  assert.equal(contrast(ATTR.WHITE, ATTR.BLUE), contrast(ATTR.BLUE, ATTR.WHITE));
});

test('rowRuns: alpha colour is set-after', () => {
  const runs = rowRuns(pad(C(ATTR.RED) + 'ABC'));
  assert.equal(runs[0].text, ' ');
  assert.equal(runs[0].fg, ATTR.WHITE);
  assert.equal(runs[1].text.slice(0, 3), 'ABC');
  assert.equal(runs[1].fg, ATTR.RED);
  assert.equal(runs[1].start, 1);
  assert.equal(runs.reduce((n, r) => n + r.cells, 0), 40);
});

test('rowRuns: new background is set-at and takes the current foreground', () => {
  const runs = rowRuns(pad(C(ATTR.BLUE) + C(ATTR.NEW_BG) + C(ATTR.WHITE) + 'Hi'));
  assert.deepEqual(runs.map((r) => [r.text.slice(0, 5), r.fg, r.bg]), [
    [' ', 7, 0],
    ['  ', 4, 4],
    ['Hi   ', 7, 4],
  ]);
});

test('rowRuns: double height is set-after, normal height is set-at', () => {
  const runs = rowRuns(pad(C(ATTR.DOUBLE) + 'AB' + C(ATTR.NORMAL) + 'C'));
  assert.deepEqual(runs.map((r) => [r.text.slice(0, 2), r.double]), [
    [' ', false],
    ['AB', true],
    [' C', false],
  ]);
});

test('rowRuns: mosaic mode draws sextants, 0x40-0x5F blast through as letters', () => {
  const runs = rowRuns(pad(C(ATTR.MOS_GREEN) + '\x7fA#'));
  assert.deepEqual(runs.slice(0, 4).map((r) => [r.text, r.fg, r.mosaic]), [
    [' ', 7, false],
    ['\x7f', 2, true],
    ['A', 2, false],
    ['#' + ' '.repeat(36), 2, true],
  ]);
});

test('rowRuns: separated mosaics are set-at', () => {
  const runs = rowRuns(pad(C(ATTR.MOS_WHITE) + C(ATTR.SEPARATED) + '\x7f'));
  const cell = runs.find((r) => r.start <= 2 && r.start + r.cells > 2);
  assert.equal(cell.mosaic, true);
  assert.equal(cell.separated, true);
});

test('rowRuns: hold mosaics repeats the last sextant in control cells', () => {
  const held = rowRuns(pad(C(ATTR.MOS_RED) + '\x7f' + C(ATTR.HOLD) + C(ATTR.MOS_YELLOW) + '!' + C(ATTR.YELLOW) + 'X'));
  const text = held.map((r) => r.text).join('');
  // cells: 0 space, 1 block, 2 held block (set-at), 3 held block (set-after colour), 4 '!', 5 held '!', 6 'X'
  assert.equal(text.slice(0, 7), ' \x7f\x7f\x7f!!X');
  assert.equal(held.find((r) => r.start === 4 || (r.start < 4 && r.start + r.cells > 4)).fg, ATTR.YELLOW);

  const released = rowRuns(pad(C(ATTR.MOS_RED) + '\x7f' + C(ATTR.HOLD) + C(ATTR.RELEASE) + C(ATTR.MOS_GREEN)));
  assert.equal(released.map((r) => r.text).join('').slice(0, 5), ' \x7f\x7f\x7f ');

  const noHold = rowRuns(pad(C(ATTR.MOS_RED) + '\x7f' + C(ATTR.MOS_GREEN)));
  assert.equal(noHold.map((r) => r.text).join('').slice(0, 3), ' \x7f ');
});

test('rowRuns: switching to alpha mode clears the held mosaic', () => {
  const runs = rowRuns(pad(C(ATTR.MOS_RED) + '\x7f' + C(ATTR.HOLD) + C(ATTR.WHITE) + C(ATTR.MOS_RED)));
  // cell 3 (WHITE, set-after) still shows the held block; cell 4 is back in mosaic mode with nothing held.
  assert.equal(runs.map((r) => r.text).join('').slice(0, 5), ' \x7f\x7f\x7f ');
});


test('Property 12 (Req 6.5): every displayed non-space cell has contrast of at least 4.5', () => {
  fc.assert(fc.property(doc(30), (d) => {
    for (const p of buildDeck([{ doc: d }], { now: 0 }).pages) {
      p.frame.forEach((row, r) => {
        for (const run of rowRuns(row)) {
          if (run.conceal || !/[^ ]/.test(run.text)) continue;
          const ratio = contrast(run.fg, run.bg);
          assert.ok(ratio >= 4.5, `page ${p.num}/${p.sub} row ${r} col ${run.start}: ${PALETTE[run.fg].name} on ${PALETTE[run.bg].name} = ${ratio.toFixed(2)}`);
        }
      });
    }
  }), { numRuns: 200 });
});
