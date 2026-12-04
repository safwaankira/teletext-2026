import { test } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { extract, extractHtml } from '../core/extract.mjs';
import { messyText } from './arbitraries.mjs';

const RUNS = { numRuns: 200 };
const URL_ = 'https://news.example.org/world/today.html';

const NOISE = `
<head><title>Daily &amp; Nightly</title>
<style>p { color: red } .SECRET-STYLE {}</style>
<script>var secret = "SECRET-SCRIPT <p>not text</p>";</script></head>
<body>
<nav><ul><li>SECRET-NAV home</li></ul></nav>
<div role="navigation"><p>SECRET-ROLE</p></div>
<aside><p>SECRET-ASIDE</p></aside>
<form><p>SECRET-FORM</p><button>SECRET-BUTTON</button></form>
<p hidden>SECRET-HIDDEN</p><p aria-hidden="true">SECRET-ARIA</p>
<noscript><p>SECRET-NOSCRIPT</p></noscript>
<svg><title>SECRET-SVG</title><text>SECRET-SVG</text></svg>
<template><p>SECRET-TEMPLATE</p></template>
<h1>Floods hit the coast</h1>
<p>Rain fell for <b>three</b> days.</p>
<p>Roads   closed.<br>Schools shut.</p>
<footer><p>SECRET-FOOTER</p></footer>
</body>`;

test('script, style, nav, footer, aside, form and hidden text never appears', () => {
  const doc = extractHtml(NOISE, { url: URL_ });
  const all = JSON.stringify(doc);
  assert.doesNotMatch(all, /SECRET/);
  assert.equal(doc.kind, 'html');
  assert.equal(doc.title, 'Daily & Nightly');
  assert.deepEqual(doc.stories, [
    { title: 'Floods hit the coast', text: 'Rain fell for three days. Roads closed. Schools shut.', link: null },
  ]);
});

test('headings group following paragraphs; text before the first heading uses the document title', () => {
  const doc = extractHtml(`<title>Site</title><p>Intro line</p>
    <h2>First</h2><p>One</p><ul><li>Two</li><li>Three<li>Four</ul>
    <h3>Second</h3><blockquote>Quote</blockquote><h4>Not a headline</h4><p>Five</p>
    <div>loose div text is not a block</div>`);
  assert.deepEqual(doc.stories.map((s) => [s.title, s.text]), [
    ['Site', 'Intro line'],
    ['First', 'One Two Three Four'],
    ['Second', 'Quote Five'],
  ]);
});

test('h4-h6 count as headlines inside <article>', () => {
  const doc = extractHtml('<article><h4>Small head</h4><p>Body</p></article>');
  assert.deepEqual(doc.stories.map((s) => s.title), ['Small head']);
});

test('<main>/<article> restricts paragraph text but not headlines', () => {
  const doc = extractHtml(`<p>Outside text</p><h2>Top</h2><p>Also outside</p>
    <main><h2>Inside</h2><p>Inside text</p></main>`);
  assert.deepEqual(doc.stories.map((s) => [s.title, s.text]), [['Top', ''], ['Inside', 'Inside text']]);
});

test('title fallback: <title>, then first h1, then the URL host', () => {
  assert.equal(extractHtml('<title> A  title </title><h1>H</h1>').title, 'A title');
  assert.equal(extractHtml('<h2>x</h2><h1>Main &eacute;</h1>').title, 'Main e');
  assert.equal(extractHtml('<p>x</p>', { url: URL_ }).title, 'news.example.org');
  assert.equal(extractHtml('<p>x</p>').title, '');
});

test('links: enclosing or inner <a>, article fallback, relative resolution, javascript: dropped', () => {
  const doc = extractHtml(`
    <a href="/a/one"><h2>One</h2></a>
    <h2><a href="two?x=1&amp;y=2">Two</a></h2>
    <article><h3>Three</h3><p><a href="https://other.example/three">more</a></p></article>
    <h2><a href="javascript:alert(1)">Four</a></h2>
    <h2><a href="mailto:x@example.org">Five</a></h2>`, { url: URL_ });
  assert.deepEqual(doc.stories.map((s) => s.link), [
    'https://news.example.org/a/one',
    'https://news.example.org/world/two?x=1&y=2',
    'https://other.example/three',
    null,
    null,
  ]);
});

test('<base href> is used for resolution', () => {
  const doc = extractHtml('<base href="https://cdn.example.net/x/"><h2><a href="y">Y</a></h2>', { url: URL_ });
  assert.equal(doc.stories[0].link, 'https://cdn.example.net/x/y');
});

test('relative links without a page URL are dropped', () => {
  assert.equal(extractHtml('<h2><a href="/a">A</a></h2>').stories[0].link, null);
});

test('exact duplicates are removed and counted; empty stories removed', () => {
  const doc = extractHtml('<h2>Same</h2><p>t</p><h2>Same</h2><p>t</p><h2> </h2><h2>Other</h2>');
  assert.deepEqual(doc.stories.map((s) => s.title), ['Same', 'Other']);
  assert.equal(doc.dropped, 1);
});

test('malformed HTML does not throw', () => {
  for (const s of ['<', '<p', '<a href="x', '<!--', '<![CDATA[', '<script>never closed', '</p></div>', '<p><p><p>x']) {
    const doc = extract(s);
    assert.ok(Array.isArray(doc.stories), s);
  }
});

const TAGS = ['p', 'li', 'h1', 'h2', 'h3', 'h5', 'a', 'div', 'main', 'article', 'nav', 'script', 'style',
  'title', 'base', 'br', 'footer', 'b', 'svg', 'template', 'ul', 'blockquote'];
const ATTRS = ['', ' href="/x"', ' href="javascript:x"', " href='https://e.example/&amp;\u00e9'", ' hidden',
  ' aria-hidden="true"', ' role="navigation"', ' href=', ' a="b', ' / '];
const tag = fc.tuple(fc.constantFrom(...TAGS), fc.constantFrom(...ATTRS), fc.boolean(), fc.boolean())
  .map(([t, a, close, self]) => (close ? `</${t}>` : `<${t}${a}${self ? '/' : ''}>`));
const htmlLike = fc.array(fc.oneof(tag, tag, messyText, fc.constantFrom('News', ' w\u00f6rld \u201cq\u201d ', '&amp; more', '<!--', '-->', '<!DOCTYPE html>', '<?xml?>', '<', '>')), { maxLength: 40 })
  .map((parts) => parts.join(''));

const clean = (s) => typeof s === 'string' && /^[\x20-\x7e]*$/.test(s) && s === s.trim() && !s.includes('  ');

test('Property 11 (Req 1.3): extract never throws and its output is clean G0', () => {
  fc.assert(fc.property(htmlLike, fc.constantFrom(undefined, URL_, 'not a url'), (html, url) => {
    const doc = extract(html, { url });
    assert.ok(clean(doc.title), JSON.stringify(doc.title));
    assert.ok(Number.isInteger(doc.dropped) && doc.dropped >= 0);
    for (const s of doc.stories) {
      assert.ok(clean(s.title) && clean(s.text), JSON.stringify(s));
      assert.ok(s.title || s.text);
      assert.ok(s.link === null || (/^https?:\/\/[\x21-\x7e]+$/.test(s.link)), s.link);
    }
  }), RUNS);
});
