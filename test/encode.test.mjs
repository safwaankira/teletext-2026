import { test } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { encodeFrame, encodeRows, decodeFrame, frameBytes } from '../core/encode.mjs';
import { anyFrame } from './arbitraries.mjs';

const RUNS = { numRuns: 200 };
const blank = () => Array.from({ length: 24 }, () => ' '.repeat(40));
const pad = (s) => s.padEnd(40, ' ');

test('escape table', () => {
  const f = blank();
  f[0] = pad('A}~\x7f\x00\x07\x1d\x1f');
  assert.equal(encodeRows(f)[0], 'A}~~~?~@~G~]~_');
  assert.deepEqual(decodeFrame(encodeFrame(f)), f);
});

test('exact encoded form of a known frame', () => {
  const f = blank();
  f[0] = pad('\x07P100\x03TELETEXT 2026');
  f[3] = pad('\x07Hello ~ world');
  f[23] = '\x01Index    \x02Next     \x03Prev     \x04\x1d\x07Sources';
  const expected = [
    '~GP100~CTELETEXT 2026', '', '', '~GHello ~~ world',
    ...Array(19).fill(''),
    '~AIndex    ~BNext     ~CPrev     ~D~]~GSources',
  ].join('\n');
  assert.equal(encodeFrame(f), expected);
  assert.equal(frameBytes(f), Buffer.byteLength(expected));
  assert.equal(frameBytes(blank()), 23);
});

test('decode rejects malformed input with a position', () => {
  const good = encodeRows(blank());
  const cases = [
    [good.slice(0, 23).join('\n'), /expected 24 rows, got 23/],
    [[...good, ''].join('\n'), /expected 24 rows, got 25/],
    [['x'.repeat(41), ...good.slice(1)].join('\n'), /longer than 40 cells at row 0, col 40/],
    [['ab~z', ...good.slice(1)].join('\n'), /unknown escape "~z" at row 0, col 2/],
    [['', 'ab~', ...good.slice(2)].join('\n'), /unterminated escape at row 1, col 2/],
    [['', '', 'a\tb', ...good.slice(3)].join('\n'), /invalid character code 0x9 at row 2, col 1/],
    [['\u00e9', ...good.slice(1)].join('\n'), /invalid character code 0xe9 at row 0, col 0/],
    [['ab ', ...good.slice(1)].join('\n'), /trailing space/],
  ];
  for (const [input, re] of cases) {
    assert.throws(() => decodeFrame(input), (err) => err instanceof TypeError && re.test(err.message), String(re));
  }
  assert.throws(() => decodeFrame(42), TypeError);
});

test('decode accepts the rows array form', () => {
  const f = blank();
  f[5] = pad('\x06rows ~ form');
  assert.deepEqual(decodeFrame(encodeRows(f)), f);
});

test('Property 8 (Req 4.1): decodeFrame(encodeFrame(f)) equals f for any frame', () => {
  fc.assert(fc.property(anyFrame, (f) => {
    assert.deepEqual(decodeFrame(encodeFrame(f)), f);
    assert.deepEqual(decodeFrame(encodeRows(f)), f);
  }), RUNS);
});

test('Property 9 (Req 4.2): any frame encodes to at most 2048 bytes, all printable ASCII', () => {
  fc.assert(fc.property(anyFrame, (f) => {
    const s = encodeFrame(f);
    const bytes = Buffer.byteLength(s);
    assert.ok(bytes <= 2048, `${bytes} bytes`);
    assert.equal(frameBytes(f), bytes);
    assert.equal(bytes, s.length);
    assert.match(s, /^[\n\x20-\x7e]*$/);
  }), RUNS);
});
