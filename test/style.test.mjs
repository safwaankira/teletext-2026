import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PALETTE } from '../core/attributes.mjs';

const css = await readFile(new URL('../web/style.css', import.meta.url), 'utf8');
const html = await readFile(new URL('../web/index.html', import.meta.url), 'utf8');

// WCAG 2.x, written here independently of core/attributes.mjs.
const channel = (v) => { const c = v / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
const lum = (hex) => {
  const n = parseInt(hex.slice(1), 16);
  return 0.2126 * channel((n >> 16) & 255) + 0.7152 * channel((n >> 8) & 255) + 0.0722 * channel(n & 255);
};
const ratio = (l1, l2) => (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);

const header = css.slice(0, css.indexOf('*/'));
const body = css.slice(css.indexOf('*/') + 2);
const pairs = [...header.matchAll(/^\s*(text|ui)\s+(#[0-9A-F]{6}) on (#[0-9A-F]{6})\s+(\d+\.\d\d)/gm)]
  .map(([, kind, fg, bg, listed]) => ({ kind, fg, bg, listed }));

test('every listed chrome colour pair has the stated ratio and meets AA', () => {
  assert.ok(pairs.length >= 15, `found ${pairs.length} pairs`);
  for (const { kind, fg, bg, listed } of pairs) {
    const r = ratio(lum(fg), lum(bg));
    assert.equal(r.toFixed(2), listed, `${fg} on ${bg}`);
    assert.ok(r >= (kind === 'text' ? 4.5 : 3), `${kind} ${fg} on ${bg} is ${r.toFixed(2)}`);
  }
});

test('every hex colour in the CSS rules is a Teletext palette colour or appears in a listed pair', () => {
  const listed = new Set(pairs.flatMap((p) => [p.fg, p.bg]));
  const palette = new Set(PALETTE.map((c) => c.hex));
  for (const [hex] of body.matchAll(/#[0-9A-Fa-f]{6}\b/g)) {
    assert.ok(listed.has(hex.toUpperCase()) || palette.has(hex.toUpperCase()), `${hex} has no contrast entry`);
  }
  assert.doesNotMatch(body, /#[0-9A-Fa-f]{3}\b(?![0-9A-Fa-f])/, 'no 3-digit hex colours');
  assert.doesNotMatch(body, /\brgba?\(|\bhsla?\(/, 'colours are written as hex so they can be checked');
});

test('the CSS palette variables are the 8 Teletext colours from core', () => {
  PALETTE.forEach((c, i) => assert.match(css, new RegExp(`--t${i}: ${c.hex};`)));
});

test('scanlines are off by default and darken at most 15% on average; red on black stays at 4.5:1 or more', () => {
  assert.match(html, /data-scanlines="off"/);
  assert.match(html, /id="scanlines" aria-pressed="false"/);
  const svg = decodeURIComponent(body.match(/data:image\/svg\+xml,([^"]+)"/)[1]);
  const h = +svg.match(/height='(\d+)'/)[1];
  const rows = +svg.match(/<rect[^>]*height='(\d+)'/)[1];
  const opacity = +svg.match(/fill-opacity='([\d.]+)'/)[1];
  assert.match(svg, /<rect y='\d+' width='\d+' height='\d+' fill-opacity/, 'black rows (default fill), full width');
  const avgDarkening = (rows / h) * opacity;
  assert.ok(avgDarkening <= 0.15, `average darkening ${avgDarkening}`);
  // Red row luminance with and without the overlay (alpha blending of sRGB values), averaged over the pattern.
  const red = PALETTE[1].luminance;
  const dimmed = 0.2126 * channel(255 * (1 - opacity));
  const avg = ((h - rows) * red + rows * dimmed) / h;
  const r = ratio(avg, 0);
  assert.ok(r >= 4.5, `red on black under scanlines ${r.toFixed(2)}`);
  assert.match(header, new RegExp(`red on black at ${r.toFixed(2)}:1 on average`));
});

test('copy rules: no em dashes and no gradient anywhere in the web shell', () => {
  for (const [name, text] of [['index.html', html], ['style.css', css]]) {
    assert.doesNotMatch(text, /\u2014|&mdash;/, `${name} has an em dash`);
    assert.doesNotMatch(text, /gradient\(/, `${name} uses a gradient`);
  }
});

test('the shell preloads the deck and has the controls the app needs', () => {
  assert.match(html, /<link rel="preload" href="decks\/default.json" as="fetch"[^>]*crossorigin/);
  for (const id of ['grid', 'status', 'msg', 'page-heading', 'tune', 'tune-url', 'scanlines', 'entry']) {
    assert.match(html, new RegExp(`id="${id}"`), id);
  }
  for (const key of ['red', 'green', 'yellow', 'blue']) assert.match(html, new RegExp(`data-key="${key}"`));
  for (let d = 0; d <= 9; d++) assert.match(html, new RegExp(`data-digit="${d}"`));
  assert.match(html, /<label[^>]*for="tune-url"/);
  assert.match(html, /name="viewport" content="width=device-width, initial-scale=1"/, 'pinch zoom stays enabled');
});
