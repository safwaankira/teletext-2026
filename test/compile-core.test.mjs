import { test } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { compile, encodeDeck } from '../core/index.mjs';
import { buildDeck } from '../core/pages.mjs';
import { decodeFrame } from '../core/encode.mjs';
import { doc } from './arbitraries.mjs';

const RUNS = { numRuns: 200 };
const NOW = Date.UTC(2025, 11, 4, 21, 45, 9);

const HTML = `<!doctype html><title>A news site</title><main>
<h1>Bridge opens</h1><p>The new bridge opened today after six years of work.</p>
<h2><a href="/b">Markets steady</a></h2><p>Prices held ~ firm.</p></main>`;

test('compile returns the Deck JSON shape with measured bytes', () => {
  const deck = compile([{ url: 'https://news.example.org/', text: HTML, bytes: 98765, fetchedAt: '2025-12-04T21:45:09.000Z' }], { now: NOW });
  assert.equal(deck.version, 1);
  assert.deepEqual(deck.source, { url: 'https://news.example.org/', bytes: 98765, truncated: false, fetchedAt: '2025-12-04T21:45:09.000Z', title: 'A news site' });
  assert.deepEqual(deck.sources, [deck.source]);
  assert.deepEqual(deck.pages.map((p) => p.num), [100, 101, 102, 500, 501, 502]);
  for (const p of deck.pages) {
    assert.deepEqual(Object.keys(p), ['num', 'sub', 'of', 'kind', 'rows', 'bytes']);
    assert.equal(p.rows.length, 24);
    assert.equal(p.bytes, Buffer.byteLength(p.rows.join('\n')));
    assert.ok(p.bytes < 2048);
  }
  assert.deepEqual(deck.links['102'], { red: 100, green: 101, yellow: 101, blue: 502 });
  assert.equal(deck.dropped, 0);
  assert.deepEqual(deck.truncatedPages, []);
  assert.ok(deck.pages.find((p) => p.num === 102).rows[5].includes('~~'), '~ is escaped');
});

test('compile measures the given text when the host passes no byte count', () => {
  const text = '<h1>Caf\u00e9</h1><p>x</p>';
  const deck = compile([{ url: 'https://e.example/', text }], { now: NOW });
  assert.equal(deck.source.bytes, Buffer.byteLength(text));
});

test('compile of empty input gives an index with the no-text message and page 500', () => {
  const deck = compile([{ url: 'https://e.example/', text: '' }], { now: NOW });
  assert.deepEqual(deck.pages.map((p) => p.num), [100, 500]);
  assert.equal(decodeFrame(deck.pages[0].rows)[3].slice(1).trimEnd(), 'No readable text found at this address.');
});

test('compile requires now', () => {
  assert.throws(() => compile([{ text: '<h1>x</h1>' }]), TypeError);
});

test('Property 8 (Req 4.1): every frame of a generated deck round-trips through its encoded rows', () => {
  fc.assert(fc.property(doc(30), (d) => {
    const raw = buildDeck([{ doc: d }], { now: NOW });
    const enc = encodeDeck(raw);
    raw.pages.forEach((p, i) => assert.deepEqual(decodeFrame(enc.pages[i].rows), p.frame));
  }), RUNS);
});

test('Property 9 (Req 4.2): each deck page bytes equals the measured length of its encoded rows, at most 2048', () => {
  fc.assert(fc.property(doc(30), (d) => {
    for (const p of encodeDeck(buildDeck([{ doc: d }], { now: NOW })).pages) {
      const measured = Buffer.byteLength(p.rows.join('\n'));
      assert.equal(p.bytes, measured);
      assert.ok(measured <= 2048, `${measured} bytes on ${p.num}/${p.sub}`);
    }
  }), RUNS);
});
