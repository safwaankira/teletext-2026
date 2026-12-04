import { test } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { buildDeck, indexHeadline } from '../core/pages.mjs';
import { bodyText } from '../core/layout.mjs';
import { norm } from '../core/extract.mjs';
import { doc } from './arbitraries.mjs';

const RUNS = { numRuns: 200 };
const NOW = Date.UTC(2025, 11, 4, 21, 45, 9);

const mkDoc = (count, prefix = 'Story', title = 'A news site') => ({
  kind: 'rss', title, dropped: 0,
  stories: Array.from({ length: count }, (_, i) => ({ title: `${prefix} ${i + 1}`, text: `Body of ${prefix} ${i + 1}.`, link: `https://news.example.org/${prefix}/${i + 1}` })),
});
const deckOf = (d, opts = {}) => buildDeck([{ doc: d, url: 'https://news.example.org/', bytes: 1234567, truncated: false }], { now: NOW, ...opts });
const page500 = (deck) => bodyText(deck.pages.filter((p) => p.num === 500).map((p) => p.frame));
const nums = (deck, kind) => [...new Set(deck.pages.filter((p) => !kind || p.kind === kind).map((p) => p.num))];

/** Index entries [{num, headline}] read from index subpages (col 0 WHITE, cols 1-3 number, col 4 CYAN). */
function indexEntries(frame) {
  const out = [];
  for (let r = 3; r <= 21; r++) {
    const row = frame[r];
    if (row.charCodeAt(0) === 0x07 && row.charCodeAt(4) === 0x06 && /^\d{3}$/.test(row.slice(1, 4))) {
      out.push({ num: Number(row.slice(1, 4)), headline: row.slice(5).trimEnd() });
    }
  }
  return out;
}

/** Page numbers shown in reference regions: rows 0, 22, 23 and index entry cells. */
function shownNumbers(page) {
  const found = [];
  for (const r of [0, 22, 23]) for (const m of page.frame[r].matchAll(/(?<!\d)\d{3}(?!\d)/g)) found.push(Number(m[0]));
  if (page.kind === 'index') found.push(...indexEntries(page.frame).map((e) => e.num));
  return found;
}

test('0 stories: index says no readable text, page 500 exists, links point to 100', () => {
  const deck = deckOf(mkDoc(0));
  assert.deepEqual(nums(deck), [100, 500]);
  assert.equal(deck.pages[0].frame[3].slice(1).trimEnd(), 'No readable text found at this address.');
  assert.deepEqual(deck.links['100'], { red: 100, green: 100, yellow: 100, blue: 500 });
  assert.deepEqual(deck.links['500'], { red: 100, green: 100, yellow: 100, blue: 500 });
});

test('1 story: pages 100, 101, 500, 501 with wrap-around links', () => {
  const deck = deckOf(mkDoc(1));
  assert.deepEqual(nums(deck), [100, 101, 500, 501]);
  assert.deepEqual(deck.links['101'], { red: 100, green: 101, yellow: 101, blue: 501 });
  assert.deepEqual(deck.links['501'], { red: 100, green: 101, yellow: 101, blue: 500 });
  assert.deepEqual(indexEntries(deck.pages[0].frame), [{ num: 101, headline: 'Story 1' }]);
});

test('19 stories fit one index subpage; 20 need two', () => {
  const d19 = deckOf(mkDoc(19));
  assert.equal(d19.pages.filter((p) => p.num === 100).length, 1);
  assert.equal(indexEntries(d19.pages[0].frame).length, 19);
  const d20 = deckOf(mkDoc(20));
  const idx = d20.pages.filter((p) => p.num === 100);
  assert.deepEqual(idx.map((p) => [p.sub, p.of]), [[1, 2], [2, 2]]);
  assert.deepEqual(indexEntries(idx[1].frame), [{ num: 120, headline: 'Story 20' }]);
  assert.match(idx[0].frame[22], /Subpage 1\/2/);
});

test('400 stories: 399 paged (101-499), one dropped and reported on page 500', () => {
  const deck = deckOf(mkDoc(400));
  const story = nums(deck, 'story');
  assert.equal(story.length, 399);
  assert.equal(story.at(-1), 499);
  assert.equal(nums(deck, 'link').at(-1), 899);
  assert.equal(deck.dropped, 1);
  const p500 = page500(deck);
  assert.match(p500, /Stories paged: 399\. Not paged: 1\./);
  assert.match(p500, /Source document: 1,234,567 bytes/);
  assert.deepEqual(deck.links['499'], { red: 100, green: 101, yellow: 498, blue: 899 });
});

test('maxStories caps paging and counts the rest in dropped', () => {
  const deck = deckOf(mkDoc(30), { maxStories: 19 });
  assert.equal(nums(deck, 'story').length, 19);
  assert.equal(deck.pages.filter((p) => p.num === 100).length, 1);
  assert.equal(deck.dropped, 11);
});

test('3 sources are interleaved round-robin and labelled by source', () => {
  const deck = buildDeck([
    { doc: mkDoc(2, 'A', 'World'), url: 'https://a.example/' },
    { doc: mkDoc(3, 'B', 'India'), url: 'https://b.example/' },
    { doc: mkDoc(1, 'C', ''), url: 'https://c.example/feed' },
  ], { now: NOW });
  assert.deepEqual(indexEntries(deck.pages[0].frame).map((e) => e.headline), ['A 1', 'B 1', 'C 1', 'A 2', 'B 2', 'B 3']);
  const label = (num) => deck.pages.find((p) => p.num === num).frame[1].slice(2).trimEnd();
  assert.deepEqual([101, 102, 103].map(label), ['World', 'India', 'c.example']);
  assert.equal(deck.pages[0].frame[1].slice(2, 30).trimEnd(), 'TOP STORIES');
  assert.deepEqual(deck.sources.map((s) => s.title), ['World', 'India', 'c.example']);
  const p500 = page500(deck);
  assert.match(p500, /Source document: not measured/);
});

test('page 500 reports truncated read and stories cut at 99 subpages', () => {
  const huge = { kind: 'html', title: 'Long', dropped: 2, stories: [{ title: 'Epic', text: Array(8000).fill('abcdefghi').join(' '), link: null }] };
  const deck = buildDeck([{ doc: huge, url: 'https://long.example/', bytes: 3145728, truncated: true }], { now: NOW });
  assert.equal(deck.truncatedPages.length, 1);
  assert.equal(deck.truncatedPages[0].num, 101);
  assert.ok(deck.truncatedPages[0].droppedChars > 0);
  const p500 = page500(deck);
  assert.match(p500, /3,145,728 bytes or more \(read stopped\)/);
  assert.match(p500, /Not paged: 2\./);
  assert.match(p500, /Stories cut at 99 subpages: 1\./);
});

test('link page shows the story URL, hard-split when long', () => {
  const link = 'https://news.example.org/' + 'x'.repeat(60);
  const deck = deckOf({ kind: 'rss', title: 'S', dropped: 0, stories: [{ title: 'Hi', text: 't', link }] });
  const page = deck.pages.find((p) => p.num === 501);
  assert.equal(bodyText([page.frame]).includes(link), true);
});

test('index headline is cut to 35 cells at a word boundary', () => {
  assert.equal(indexHeadline('x'.repeat(35)), 'x'.repeat(35));
  assert.equal(indexHeadline('The quick brown fox jumps over the lazy dog'), 'The quick brown fox jumps over...');
  assert.equal(indexHeadline('y'.repeat(50)), 'y'.repeat(32) + '...');
});

test('Property 1 (Req 2.1): every frame has 24 rows of 40 cells, codes 0x00-0x7F', () => {
  fc.assert(fc.property(doc(60), (d) => {
    for (const p of deckOf(d).pages) {
      assert.equal(p.frame.length, 24);
      for (const row of p.frame) {
        assert.equal(row.length, 40);
        assert.match(row, /^[\x00-\x7f]*$/);
      }
    }
  }), RUNS);
});

test('Property 5 (Req 3.1): index subpages hold at most 19 entries and list every story page once, in order', () => {
  fc.assert(fc.property(doc(60), (d) => {
    const deck = deckOf(d);
    const idx = deck.pages.filter((p) => p.kind === 'index');
    const entries = idx.flatMap((p) => {
      const e = indexEntries(p.frame);
      assert.ok(e.length <= 19);
      return e.map((x) => x.num);
    });
    assert.deepEqual(entries, nums(deck, 'story'));
  }), RUNS);
});

test('Property 6 (Req 3.2): numbers unique per (num, sub), in 100-899, every shown number and link resolves', () => {
  fc.assert(fc.property(doc(450, { maxWords: 6 }), (d) => {
    const deck = deckOf(d);
    const keys = deck.pages.map((p) => `${p.num}/${p.sub}`);
    assert.equal(new Set(keys).size, keys.length);
    const exists = new Set(deck.pages.map((p) => p.num));
    for (const p of deck.pages) {
      assert.ok(Number.isInteger(p.num) && p.num >= 100 && p.num <= 899);
      for (const shown of shownNumbers(p)) assert.ok(exists.has(shown), `page ${p.num} shows ${shown}`);
    }
    for (const [num, l] of Object.entries(deck.links)) {
      assert.ok(exists.has(Number(num)));
      for (const v of Object.values(l)) assert.ok(exists.has(v), `link ${num} -> ${v}`);
    }
    assert.ok(exists.has(100) && exists.has(500));
    assert.equal(deck.dropped, d.dropped + Math.max(0, d.stories.length - 399));
  }), RUNS);
});

test('Property 7 (Req 3.3): Fastext keys follow the link map for each kind', () => {
  fc.assert(fc.property(doc(30), (d) => {
    const deck = deckOf(d);
    const n = d.stories.length;
    const story = (i) => 101 + (((i % n) + n) % n);
    const kinds = Object.fromEntries(deck.pages.map((p) => [p.num, p.kind]));
    for (const [key, l] of Object.entries(deck.links)) {
      const num = Number(key);
      assert.equal(l.red, 100);
      if (kinds[num] === 'index' || kinds[num] === 'sources') {
        assert.deepEqual([l.green, l.yellow, l.blue], n ? [101, 100 + n, 500] : [100, 100, 500]);
      } else if (kinds[num] === 'story') {
        const i = num - 101;
        assert.deepEqual([l.green, l.yellow, l.blue], [story(i + 1), story(i - 1), num + 400]);
      } else {
        const i = num - 501;
        assert.equal(kinds[num], 'link');
        assert.deepEqual([l.green, l.yellow, l.blue], [story(i + 1), num - 400, 500]);
      }
    }
    assert.equal(Object.keys(deck.links).length, new Set(deck.pages.map((p) => p.num)).size);
  }), RUNS);
});

test('Property 10 (Req 4.3): story pages read back to exactly the extracted text, in order', () => {
  fc.assert(fc.property(doc(60), (d) => {
    const deck = deckOf(d);
    fc.pre(deck.truncatedPages.length === 0);
    const frames = deck.pages.filter((p) => p.kind === 'story').map((p) => p.frame);
    assert.equal(norm(bodyText(frames)), norm(d.stories.map((s) => `${s.title} ${s.text}`).join(' ')));
  }), RUNS);
});
