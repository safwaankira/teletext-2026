import { test } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { decodeEntities, toG0, norm } from '../core/extract.mjs';
import { messyText } from './arbitraries.mjs';

const RUNS = { numRuns: 200 };
const clean = (s) => /^[\x20-\x7e]*$/.test(s) && s === s.trim() && !s.includes('  ');

test('decodeEntities: numeric, hex, named, cp1252 and unknown', () => {
  assert.equal(decodeEntities('&#38; &#x26; &amp; &lt;b&gt;'), '& & & <b>');
  assert.equal(decodeEntities('&eacute;&nbsp;&hellip;&rsquo;&euro;'), '\u00e9\u00a0\u2026\u2019\u20ac');
  assert.equal(decodeEntities('&#150; &#8217;'), '\u2013 \u2019');
  assert.equal(decodeEntities('&bogus; &amp &'), '&bogus; &amp &');
  assert.equal(decodeEntities('&amp;lt;'), '&lt;', 'single pass');
  assert.equal(decodeEntities('&#0;&#xD800;&#99999999;'), '\ufffd\ufffd\ufffd');
});

test('toG0: transliteration table', () => {
  assert.equal(toG0('\u201cHi\u201d \u2018there\u2019'), '"Hi" \'there\'');
  assert.equal(toG0('a\u2013b\u2014c \u2026'), 'a-b-c ...');
  assert.equal(toG0('caf\u00e9 na\u00efve e\u0301 \u00c5ngstr\u00f6m'), 'cafe naive e Angstrom');
  assert.equal(toG0('Stra\u00dfe \u00c6sir \u0153uvre \u00f8l \u0141\u00f3d\u017a'), 'Strasse AEsir oeuvre ol Lodz');
  assert.equal(toG0('\u20ac5 \u00a33 \u20b910 2\u00d73 \u2022 x'), 'EUR5 GBP3 Rs10 2x3 * x');
  assert.equal(toG0('a\u00a0b\u2009c'), 'a b c');
});

test('toG0: one ? per leftover code point, controls to spaces, invisibles removed', () => {
  assert.equal(toG0('ok \u{1F600}'), 'ok ?');
  assert.equal(toG0('\u{1F600}\u{1F600}'), '??');
  assert.equal(toG0('\u0995\u09B2'), '??');
  assert.equal(toG0('a\tb\nc\u0000d\u007fe'), 'a b c d e');
  assert.equal(toG0('soft\u00adhyphen\u200b'), 'softhyphen');
  assert.equal(toG0('\ud800x'), '?x');
});

test('norm collapses whitespace and trims', () => {
  assert.equal(norm('  a \n\t b  '), 'a b');
  assert.equal(norm(''), '');
});

test('Property 11 (Req 1.3): toG0 output is clean G0 and toG0 is idempotent', () => {
  fc.assert(fc.property(messyText, (s) => {
    const out = toG0(s);
    assert.ok(clean(out), JSON.stringify(out));
    assert.equal(toG0(out), out);
  }), RUNS);
});

test('Property 11 (Req 1.3): norm output has no leading, trailing or double spaces and is idempotent', () => {
  fc.assert(fc.property(messyText, (s) => {
    const out = norm(s);
    assert.equal(out, out.trim());
    assert.ok(!/\s\s/.test(out));
    assert.equal(norm(out), out);
  }), RUNS);
});
