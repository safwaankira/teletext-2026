import { test } from 'node:test';
import assert from 'node:assert/strict';
import { renderRow, renderFrame, sextant, statusLine } from '../cli/ansi.mjs';
import { parseArgs, UsageError } from '../cli/args.mjs';
import { run } from '../cli/teletext.mjs';
import { FetchError } from '../netlify/lib/guard.mjs';

const NOW = Date.UTC(2025, 11, 4, 21, 45, 9);
const pad = (s) => s.padEnd(40, ' ');
const E = '\x1b[';

test('renderRow maps rowRuns to bright foreground and background ANSI codes', () => {
  // WHITE "Hi" RED "x", then BLUE NEW_BG WHITE "ok". Colour codes are set-after, NEW_BG is set-at.
  const row = pad('\x07Hi\x01x\x04\x1d\x07ok');
  assert.equal(renderRow(row),
    `${E}97;40m Hi ${E}91;40mx ${E}94;44m  ${E}97;44mok${' '.repeat(30)}${E}0m`);
  assert.equal(renderRow(row, { color: false }), ' Hi x   ok' + ' '.repeat(30));
});

test('sextants: Unicode block characters, # fallback, blank for 0x20', () => {
  assert.equal(sextant(0x20), ' ');
  assert.equal(sextant(0x21), '\u{1fb00}'); // top-left only
  assert.equal(sextant(0x35), '\u258c'); // left column (1+4+16)
  assert.equal(sextant(0x6a), '\u2590'); // right column (2+8+32 via bit 6)
  assert.equal(sextant(0x7f), '\u2588');
  assert.equal(sextant(0x7e), '\u{1fb3b}'); // all but top-left, value 62, the last sextant
  assert.equal(sextant(0x36), '\u{1fb14}'); // value 22, cells 2,3,5
  assert.equal(sextant(0x21, true), '#');
  assert.equal(sextant(0x20, true), ' ');
});

test('renderFrame shows a double-height row once and skips the row under it; mosaics and blast-through', () => {
  const frame = Array.from({ length: 24 }, (_, r) => pad(`\x07row${r}`));
  frame[1] = pad('\x03\x0dTITLE\x16\x7fA\x21');
  frame[2] = pad('');
  const lines = renderFrame(frame, { color: false }).split('\n');
  assert.equal(lines.length, 23);
  assert.equal(lines[0], pad(' row0'));
  assert.equal(lines[1], '  TITLE \u2588A\u{1fb00}' + ' '.repeat(29));
  assert.equal(lines[2], pad(' row3'));
  assert.equal(renderFrame(frame, { color: false, ascii: true }).split('\n')[1], pad('  TITLE #A#'));
  assert.ok(renderFrame(frame).split('\n')[1].includes(`${E}1;93;40m`), 'double height drawn bold');
});

test('statusLine prints measured numbers unchanged and 3 MB or more when truncated', () => {
  const page = { num: 101, sub: 2, of: 3, bytes: 1312 };
  assert.equal(statusLine(page, { bytes: 1204553, truncated: false }), 'Page 101/2 of 3 | 1,312 page bytes | Source 1,204,553 bytes (document only)');
  assert.equal(statusLine(page, { bytes: 3145728, truncated: true }), 'Page 101/2 of 3 | 1,312 page bytes | Source 3 MB or more (document only)');
});

test('parseArgs: print mode, deck mode and errors', () => {
  assert.deepEqual(parseArgs(['https://e.example/']), { mode: 'print', url: 'https://e.example/', all: false, page: 100, ascii: false, color: true });
  assert.deepEqual(parseArgs(['https://e.example/', '--page', '101', '--ascii', '--no-color']),
    { mode: 'print', url: 'https://e.example/', all: false, page: 101, ascii: true, color: false });
  assert.equal(parseArgs(['--all', 'https://e.example/']).all, true);
  assert.deepEqual(parseArgs(['--deck', 'out.json', 'https://a.example/', 'https://b.example/', '--max', '12']),
    { mode: 'deck', out: 'out.json', urls: ['https://a.example/', 'https://b.example/'], max: 12, labels: [] });
  assert.deepEqual(parseArgs(['--deck', 'o.json', 'https://a.example/', '--label', 'World news', 'https://b.example/', '--label', 'Tech news']).labels,
    ['World news', 'Tech news']);
  assert.equal(parseArgs(['--deck', 'o.json', 'https://a.example/']).max, 19);
  assert.deepEqual(parseArgs(['-h']), { mode: 'help' });
  for (const bad of [[], ['--page', '101'], ['u', '--page', '99'], ['u', '--page', '900'], ['u', '--page', 'abc'],
    ['u', '--page', '101', '--all'], ['a', 'b'], ['u', '--max', '5'], ['--deck', 'o.json', 'u', '--max', '0'],
    ['--deck', 'o.json', 'u', '--page', '101'], ['u', '--bogus'], ['u', '--label', 'X'],
    ['--deck', 'o.json', 'a', 'b', '--label', 'Only one'], ['--deck', 'o.json', 'a', '--label', ' ']]) {
    assert.throws(() => parseArgs(bad), UsageError, bad.join(' '));
  }
});

const io = (fetchImpl) => {
  const out = [], err = [];
  return { out, err, io: { fetch: fetchImpl, now: () => NOW, env: {}, out: (l) => out.push(l), err: (l) => err.push(l) } };
};
const PAGE = {
  url: 'https://news.example.org/', contentType: 'text/html', bytes: 54321, truncated: false, fetchedAt: null,
  text: '<title>A news site</title><main><h1>Bridge opens</h1><p>The bridge opened today.</p></main>',
};

test('run prints page 100 by default with its status line, and a chosen page with --page', async () => {
  const a = io(async () => PAGE);
  assert.equal(await run(['https://news.example.org/', '--no-color'], a.io), 0);
  assert.match(a.out[0], /^ P100 TELETEXT 2026  Thu 04 Dec 21:45\/09/);
  assert.match(a.out[1], /^Page 100\/1 of 1 \| \d+ page bytes \| Source 54,321 bytes \(document only\)$/);
  const b = io(async () => PAGE);
  assert.equal(await run(['https://news.example.org/', '--page', '101', '--no-color'], b.io), 0);
  assert.match(b.out[0], /Bridge opens/);
});

test('run reports fetch errors and missing pages with exit 1, usage errors with exit 2', async () => {
  const a = io(async () => { throw new FetchError('blocked_host', 'That host is private and cannot be fetched.'); });
  assert.equal(await run(['http://10.0.0.1/'], a.io), 1);
  assert.deepEqual(a.err, ['teletext: blocked_host: That host is private and cannot be fetched.']);
  const b = io(async () => PAGE);
  assert.equal(await run(['https://news.example.org/', '--page', '345'], b.io), 1);
  assert.match(b.err[0], /page 345 does not exist/);
  const c = io(async () => PAGE);
  assert.equal(await run([], c.io), 2);
});
