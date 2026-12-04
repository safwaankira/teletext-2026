import { test } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';
import {
  initState, reduce, currentPage, headerOverlay, formatStatus, sourceFor, FOUND_MS, NOT_FOUND_MS,
} from '../web/nav.mjs';
import { compile } from '../core/index.mjs';

const page = (num, sub, of, bytes = 100 + num + sub) => ({ num, sub, of, kind: 'story', rows: [], bytes });
const DECK = {
  pages: [page(100, 1, 1), page(101, 1, 3), page(101, 2, 3), page(101, 3, 3), page(102, 1, 1), page(500, 1, 1), page(501, 1, 1), page(502, 1, 1)],
  links: {
    100: { red: 100, green: 101, yellow: 102, blue: 500 },
    101: { red: 100, green: 102, yellow: 102, blue: 501 },
    102: { red: 100, green: 101, yellow: 101, blue: 502 },
    500: { red: 100, green: 101, yellow: 102, blue: 500 },
    501: { red: 100, green: 102, yellow: 101, blue: 500 },
    502: { red: 100, green: 101, yellow: 102, blue: 500 },
  },
};

const typeDigits = (state, digits, now = 0) => [...digits].reduce((s, d) => reduce(s, { type: 'digit', digit: d, now }), state);
/** Tick every 50 ms from `from` to `to` inclusive. */
function tickUntil(state, from, to) {
  let s = state;
  for (let t = from; t <= to; t += 50) s = reduce(s, { type: 'tick', now: t });
  return s;
}

test('starts on page 100, subpage 1, nothing pending', () => {
  const s = initState(DECK);
  assert.equal(s.num, 100);
  assert.equal(s.sub, 1);
  assert.equal(currentPage(s), DECK.pages[0]);
  assert.equal(headerOverlay(s), null);
});

test('typing 1-0-1 shows the digits, ticks the counter, then lands on 101', () => {
  let s = initState(DECK);
  s = typeDigits(s, '1');
  assert.deepEqual(headerOverlay(s), { page: 'P1', counter: null });
  s = typeDigits(s, '0');
  assert.deepEqual(headerOverlay(s), { page: 'P10', counter: null });
  s = typeDigits(s, '1', 1000);
  assert.equal(s.num, 100, 'still on 100 while searching');
  assert.deepEqual(headerOverlay(s), { page: 'P101', counter: 100 });
  s = reduce(s, { type: 'tick', now: 1050 });
  s = reduce(s, { type: 'tick', now: 1100 });
  assert.equal(headerOverlay(s).counter, 102, 'counter ticks up');
  s = tickUntil(s, 1150, 1000 + FOUND_MS);
  assert.equal(s.num, 101);
  assert.equal(s.sub, 1);
  assert.equal(headerOverlay(s), null);
  assert.equal(currentPage(s), DECK.pages[1]);
});

test('the counter wraps from 899 to 100', () => {
  let s = { ...initState(DECK), num: 899 };
  s = typeDigits(s, '345');
  s = reduce(s, { type: 'tick', now: 10 });
  assert.equal(headerOverlay(s).counter, 100);
});

test('an unknown page ticks for 1.5 s, then says not found and keeps the current page', () => {
  let s = reduce(initState(DECK), { type: 'fastext', key: 'blue' });
  assert.equal(s.num, 500);
  s = typeDigits(s, '345', 2000);
  s = tickUntil(s, 2050, 2000 + NOT_FOUND_MS - 50);
  assert.ok(s.search, 'still searching just before 1.5 s');
  assert.equal(s.message, '');
  s = reduce(s, { type: 'tick', now: 2000 + NOT_FOUND_MS });
  assert.equal(s.search, null);
  assert.equal(s.message, 'Page 345 not found');
  assert.equal(s.num, 500);
  assert.equal(headerOverlay(s), null);
});

test('a first digit of 0 or 9 is refused with a hint; Escape clears a partial entry', () => {
  let s = typeDigits(initState(DECK), '9');
  assert.equal(s.entry, '');
  assert.match(s.message, /100 to 899/);
  s = typeDigits(s, '0');
  assert.equal(s.entry, '');
  s = typeDigits(s, '10');
  assert.equal(s.entry, '10');
  s = reduce(s, { type: 'cancel' });
  assert.equal(s.entry, '');
  assert.equal(headerOverlay(s), null);
});

test('typing a new number during a search starts over', () => {
  let s = typeDigits(initState(DECK), '345', 0);
  s = typeDigits(s, '10', 100);
  assert.equal(s.search, null);
  s = typeDigits(s, '2', 200);
  s = tickUntil(s, 250, 200 + FOUND_MS);
  assert.equal(s.num, 102);
});

test('arrows move between subpages and wrap; single-subpage pages ignore them', () => {
  let s = reduce(initState(DECK), { type: 'fastext', key: 'green' });
  assert.equal(s.num, 101);
  const subs = [];
  for (let i = 0; i < 4; i++) { s = reduce(s, { type: 'subpage', dir: 1 }); subs.push(s.sub); }
  assert.deepEqual(subs, [2, 3, 1, 2]);
  s = reduce(s, { type: 'subpage', dir: -1 });
  s = reduce(s, { type: 'subpage', dir: -1 });
  assert.equal(s.sub, 3, 'wraps backwards from 1 to 3');
  assert.equal(currentPage(s), DECK.pages[3]);
  const one = initState(DECK);
  assert.equal(reduce(one, { type: 'subpage', dir: 1 }), one);
});

test('each Fastext key follows the links of the current page and resets the subpage', () => {
  for (const [from, links] of Object.entries(DECK.links)) {
    for (const key of ['red', 'green', 'yellow', 'blue']) {
      const s0 = { ...initState(DECK), num: Number(from), sub: Number(from) === 101 ? 2 : 1 };
      const s = reduce(s0, { type: 'fastext', key });
      assert.equal(s.num, links[key], `${from} ${key}`);
      assert.equal(s.sub, 1);
    }
  }
  const s = initState(DECK);
  assert.equal(reduce(s, { type: 'fastext', key: 'purple' }), s);
});

test('reduced motion lands a found page on the next tick and keeps the counter still', () => {
  let s = typeDigits(initState(DECK, { reducedMotion: true }), '345', 0);
  s = reduce(s, { type: 'tick', now: 50 });
  assert.equal(headerOverlay(s).counter, 100, 'counter does not move');
  s = typeDigits(s, '102', 100);
  s = reduce(s, { type: 'tick', now: 100 });
  assert.equal(s.num, 102);
});

test('tune-in: the counter ticks with no target, failure keeps the deck, a new deck loads at 100', () => {
  let s = reduce(initState(DECK), { type: 'fastext', key: 'green' });
  s = reduce(s, { type: 'tune-start', now: 0 });
  s = tickUntil(s, 50, 20000);
  assert.ok(s.search, 'still waiting, no timeout in the reducer');
  assert.equal(s.num, 101);
  assert.equal(headerOverlay(s).page, 'P101');
  const failed = reduce(s, { type: 'tune-fail', message: 'The site name could not be found.' });
  assert.equal(failed.search, null);
  assert.equal(failed.num, 101);
  assert.equal(failed.deck, DECK);
  assert.equal(failed.message, 'The site name could not be found.');
  const other = { pages: [page(100, 1, 2), page(100, 2, 2), page(500, 1, 1)], links: { 100: { red: 100, green: 100, yellow: 100, blue: 500 } } };
  const loaded = reduce(s, { type: 'deck', deck: other, message: 'Tuned in' });
  assert.equal(loaded.num, 100);
  assert.equal(loaded.sub, 1);
  assert.equal(loaded.search, null);
  assert.equal(loaded.deck, other);
  assert.equal(loaded.message, 'Tuned in');
});

test('Property: after any sequence of events the current page exists in the deck', () => {
  const event = fc.oneof(
    fc.record({ type: fc.constant('digit'), digit: fc.constantFrom(...'0123456789'), now: fc.nat(100000) }),
    fc.record({ type: fc.constant('tick'), now: fc.nat(100000) }),
    fc.record({ type: fc.constant('subpage'), dir: fc.constantFrom(1, -1) }),
    fc.record({ type: fc.constant('fastext'), key: fc.constantFrom('red', 'green', 'yellow', 'blue') }),
    fc.record({ type: fc.constant('cancel') }),
  );
  fc.assert(fc.property(fc.array(event, { maxLength: 60 }), (events) => {
    let s = initState(DECK);
    for (const e of events) {
      s = reduce(s, e);
      const p = currentPage(s);
      assert.ok(p, `no page at ${s.num}/${s.sub}`);
      assert.ok(s.entry.length < 3);
    }
  }), { numRuns: 200 });
});

test('formatStatus prints the measured numbers unchanged', () => {
  assert.equal(formatStatus({ bytes: 312 }, { bytes: 1204553, truncated: false }), 'Page 312 bytes | Source 1,204,553 bytes (document only)');
  assert.equal(formatStatus({ bytes: 1943 }, { bytes: 999, truncated: false }), 'Page 1,943 bytes | Source 999 bytes (document only)');
  assert.equal(formatStatus({ bytes: 871 }, { bytes: 3145728, truncated: true }), 'Page 871 bytes | Source 3 MB or more (document only)');
  assert.equal(formatStatus({ bytes: 871 }, [{ bytes: 25639 }, { bytes: 43690 }, { bytes: 16644 }]),
    'Page 871 bytes | 3 sources 85,973 bytes (documents only)');
  assert.equal(formatStatus({ bytes: 871 }, [{ bytes: 25639 }, { bytes: 3145728, truncated: true }]),
    'Page 871 bytes | 2 sources 3,171,367 bytes or more (documents only)');
  assert.equal(formatStatus({ bytes: 871 }, null), 'Page 871 bytes | Source not measured');
  assert.equal(formatStatus({ bytes: 871 }, { bytes: null }), 'Page 871 bytes | Source not measured');
});

test('status for every page of a compiled deck: its own measured bytes, its own source or the total', () => {
  const feed = (name, n) => `<rss version="2.0"><channel><title>${name}</title>${
    Array.from({ length: n }, (_, i) => `<item><title>${name} ${i}</title><description>${'Words here. '.repeat(i * 80)}</description></item>`).join('')}</channel></rss>`;
  const deck = compile([
    { url: 'https://a.example/', text: feed('Alpha', 3), bytes: 25639 },
    { url: 'https://b.example/', text: feed('Beta', 2), bytes: 3145728, truncated: true },
  ], { now: 0 });
  let s = initState(deck);
  const seen = new Set();
  // Walk every page and subpage with the same events the keyboard sends.
  for (const num of [...new Set(deck.pages.map((p) => p.num))]) {
    s = { ...s, num, sub: 1 };
    for (let k = 0; k < (s.index.subs.get(num) ?? 1); k++) {
      const page = currentPage(s);
      const text = formatStatus(page, sourceFor(page, deck));
      assert.ok(text.startsWith(`Page ${page.bytes.toLocaleString('en-US')} bytes | `), text);
      if (page.kind === 'story' || page.kind === 'link') {
        assert.match(text, page.src === 0 ? /Source 25,639 bytes/ : /Source 3 MB or more/);
      } else {
        assert.match(text, /2 sources 3,171,367 bytes or more/);
      }
      seen.add(`${page.num}/${page.sub}`);
      s = reduce(s, { type: 'subpage', dir: 1 });
    }
  }
  assert.equal(seen.size, deck.pages.length, 'every subpage visited');
  assert.equal(sourceFor({ src: 7 }, { sources: [{ bytes: 1 }] }).bytes, 1, 'unknown index falls back to the deck source');
});
