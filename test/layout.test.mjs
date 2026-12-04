import { test } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { wrap, headerRow, fastextRow, storyFrames, bodyText, FASTEXT } from '../core/layout.mjs';
import { rowRuns } from '../core/attributes.mjs';
import { norm } from '../core/extract.mjs';
import { buildDeck } from '../core/pages.mjs';
import { g0Text, story, doc } from './arbitraries.mjs';
import { checkHeader, checkFastext, checkDoubleHeight } from './frame-checks.mjs';

const RUNS = { numRuns: 200 };

test('wrap: a 39-character word is kept whole', () => {
  const w = 'x'.repeat(39);
  assert.deepEqual(wrap(`ab ${w} cd`), [
    { text: 'ab', cont: false },
    { text: w, cont: false },
    { text: 'cd', cont: false },
  ]);
});

test('wrap: a 100-character word is split 38/38/24 and starts on a fresh row', () => {
  const w = 'abcdefghij'.repeat(10);
  const rows = wrap(`hello ${w} end`);
  assert.deepEqual(rows.map((r) => [r.text.length, r.cont]), [[5, false], [38, true], [38, true], [28, false]]);
  assert.equal(rows[0].text, 'hello');
  assert.equal(rows[1].text + rows[2].text + rows[3].text, w + ' end');
});

test('wrap: 40 and 77 character words', () => {
  assert.deepEqual(wrap('y'.repeat(40)).map((r) => [r.text.length, r.cont]), [[38, true], [2, false]]);
  assert.deepEqual(wrap('y'.repeat(77)).map((r) => [r.text.length, r.cont]), [[38, true], [39, false]]);
  assert.deepEqual(wrap(''), []);
});

test('wrap: fills rows greedily up to 39 characters', () => {
  const rows = wrap('aaaa '.repeat(20).trim());
  assert.ok(rows.every((r) => r.text.length <= 39));
  assert.equal(rows[0].text, 'aaaa aaaa aaaa aaaa aaaa aaaa aaaa aaaa');
});

test('Property 3 (Req 2.3): short words stay whole, only chunk rows carry the marker, chunks rejoin', () => {
  fc.assert(fc.property(g0Text({ maxWords: 80 }), (text) => {
    const rows = wrap(text);
    // Rows fit cols 1-39; chunk rows leave col 39 for the marker.
    for (const r of rows) {
      assert.ok(r.text.length >= 1 && r.text.length <= (r.cont ? 38 : 39));
      if (r.cont) assert.equal(r.text.length, 38);
    }
    // Rebuild the word list from rows: cont rows join to the next without a space.
    let joined = '';
    rows.forEach((r, i) => { joined += r.text + (r.cont || i === rows.length - 1 ? '' : ' '); });
    assert.equal(joined, text);

    let k = 0; // walk words against rows
    const words = text.split(' ').filter(Boolean);
    for (const w of words) {
      if (w.length <= 39) {
        assert.ok(rows.some((r, i) => !r.cont && i >= k && r.text.split(' ').includes(w)), w);
        while (k < rows.length && !rows[k].text.split(' ').includes(w)) k++;
      } else {
        // A long word starts a fresh row, made of 38-char chunk rows plus a final piece at the start of a row.
        while (k < rows.length && !rows[k].cont) k++;
        let rebuilt = '';
        while (rows[k].cont) rebuilt += rows[k++].text;
        rebuilt += rows[k].text.split(' ')[0];
        assert.equal(rebuilt, w);
      }
    }
    // Only rows that hold a chunk of a 40+ word are marked.
    assert.equal(rows.filter((r) => r.cont).length,
      words.filter((w) => w.length > 39).reduce((n, w) => n + Math.ceil((w.length - 39) / 38), 0));
  }), RUNS);
});

const NOW = Date.UTC(2025, 11, 4, 21, 45, 9); // Thu 04 Dec 2025, 21:45:09 UTC

test('headerRow for a fixed now equals the template exactly', () => {
  assert.equal(headerRow(101, NOW), '\x07P101\x03TELETEXT 2026 \x07Thu 04 Dec\x0321:45/09');
  assert.equal(headerRow(899, new Date(Date.UTC(2026, 0, 1, 0, 0, 0))), '\x07P899\x03TELETEXT 2026 \x07Thu 01 Jan\x0300:00/00');
  assert.throws(() => headerRow(101), TypeError);
  assert.throws(() => headerRow(101, 'not a date'), TypeError);
  assert.throws(() => headerRow(99, NOW), TypeError);
});

test('fastextRow: four 10-cell slots, blue key is white on blue', () => {
  const row = fastextRow(FASTEXT.story);
  assert.equal(row, '\x01Index    \x02Next     \x03Prev     \x04\x1d\x07Link   ');
  const blue = rowRuns(row).find((r) => r.text.startsWith('Link'));
  assert.deepEqual([blue.fg, blue.bg], [7, 4]);
});

test('storyFrames: headline, blank line, text; rows 1-2 double height title', () => {
  const { frames, droppedChars } = storyFrames({ title: 'Big news', text: 'Some words here.', link: null }, { num: 101, label: 'A news site', now: NOW });
  assert.equal(frames.length, 1);
  assert.equal(droppedChars, 0);
  const [f] = frames;
  assert.equal(f[1], '\x06\x0dA news site'.padEnd(40));
  assert.equal(f[2], ' '.repeat(40));
  assert.equal(f[3], '\x03Big news'.padEnd(40));
  assert.equal(f[4], '\x07'.padEnd(40));
  assert.equal(f[5], '\x07Some words here.'.padEnd(40));
  assert.equal(f[22], ' '.repeat(40));
  assert.equal(bodyText(frames), 'Big news Some words here.');
});

test('storyFrames: long text continues on subpages with a status row', () => {
  const text = Array.from({ length: 200 }, (_, i) => `word${i}`).join(' ');
  const { frames } = storyFrames({ title: 'T', text, link: null }, { num: 150, now: NOW });
  assert.ok(frames.length > 1);
  frames.forEach((f, i) => assert.ok(f[22].startsWith(`\x06Subpage ${i + 1}/${frames.length}`)));
  assert.equal(bodyText(frames), norm('T ' + text));
});

test('storyFrames: truncation at 99 subpages is reported with droppedChars', () => {
  const text = Array(8000).fill('abcdefghi').join(' '); // 4 words per row, 2000 rows
  const { frames, droppedChars } = storyFrames({ title: '', text, link: null }, { num: 101, now: NOW });
  assert.equal(frames.length, 99);
  const shown = bodyText(frames);
  assert.ok(text.startsWith(shown));
  assert.equal(shown.length, 99 * 19 * 4 * 10 - 1);
  assert.equal(droppedChars, text.length - shown.length);
  assert.ok(droppedChars > 0);
  assert.equal(frames[98][22], '\x0699/99 Text continues at the source'.padEnd(40));
});

test('Property 2 (Req 2.2): row 0 is the header for that page, row 23 the Fastext row for its kind', () => {
  fc.assert(fc.property(story(), fc.integer({ min: 101, max: 499 }), fc.integer({ min: 0, max: 4102444800000 }), (s, num, now) => {
    const { frames } = storyFrames(s, { num, label: 'Src', now });
    for (const f of frames) {
      checkHeader(f[0], num, now);
      checkFastext(f[23], 'story');
    }
  }), RUNS);
});

test('Property 4 (Req 2.4): text is never lost to page overflow under the 99-subpage limit', () => {
  fc.assert(fc.property(story({ maxWords: 5000, size: 'large' }), (s) => {
    const { frames, droppedChars } = storyFrames(s, { num: 101, now: NOW });
    fc.pre(droppedChars === 0 && frames.length < 99);
    assert.equal(bodyText(frames), norm(`${s.title} ${s.text}`));
    const of = frames.length;
    frames.forEach((f, i) => {
      if (of > 1) assert.ok(f[22].startsWith(`\x06Subpage ${i + 1}/${of} `), f[22]);
      else assert.equal(f[22].trim(), '');
    });
  }), RUNS);
});

test('Property 13 (Req 2.2): the row after any double-height row is all spaces', () => {
  fc.assert(fc.property(story(), (s) => {
    for (const f of storyFrames(s, { num: 101, label: 'x'.repeat(50), now: NOW }).frames) checkDoubleHeight(f);
  }), RUNS);
});

test('Property 2 (Req 2.2): deck pages carry their own header and the Fastext row for their kind', () => {
  fc.assert(fc.property(doc(30), fc.integer({ min: 0, max: 4102444800000 }), (d, now) => {
    for (const p of buildDeck([{ doc: d }], { now }).pages) {
      checkHeader(p.frame[0], p.num, now);
      checkFastext(p.frame[23], p.kind);
    }
  }), RUNS);
});

test('Property 13 (Req 2.2): in every deck frame the row after a double-height row is all spaces', () => {
  fc.assert(fc.property(doc(30), (d) => {
    for (const p of buildDeck([{ doc: d }], { now: NOW }).pages) checkDoubleHeight(p.frame);
  }), RUNS);
});
