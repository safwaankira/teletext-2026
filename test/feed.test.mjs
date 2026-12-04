import { test } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { extract, decodeEntities } from '../core/extract.mjs';
import { g0Text } from './arbitraries.mjs';

const RUNS = { numRuns: 200 };
const FEED_URL = 'https://feeds.example.org/world/rss.xml';

const RSS2 = `\ufeff<?xml version="1.0" encoding="UTF-8"?>
<!-- generator comment -->
<rss version="2.0" xmlns:content="http://purl.org/rss/1.0/modules/content/" xmlns:dc="http://purl.org/dc/elements/1.1/">
<channel>
  <title>World &amp; More</title>
  <image><title>Logo title</title></image>
  <item>
    <title>Talks resume</title>
    <dc:title>ignored</dc:title>
    <description><![CDATA[<p>Leaders <b>met</b> on Tuesday.</p><script>x()</script>]]></description>
    <link>https://news.example.org/a/1</link>
  </item>
  <item>
    <title>Double &amp;amp; escaped</title>
    <description>&amp;lt;p&amp;gt;Fish &amp;amp;amp; chips&amp;lt;/p&amp;gt;</description>
    <guid>https://news.example.org/a/2</guid>
  </item>
  <item>
    <title>No permalink</title>
    <content:encoded>&lt;p&gt;Full &lt;i&gt;body&lt;/i&gt;&lt;/p&gt;</content:encoded>
    <guid isPermaLink="false">tag-123</guid>
  </item>
  <item><title>Relative</title><link>/a/4</link></item>
</channel></rss>`;

const RSS1 = `<?xml version="1.0"?>
<rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#" xmlns="http://purl.org/rss/1.0/">
  <channel rdf:about="https://tech.example.net/"><title>Tech Wire</title></channel>
  <item rdf:about="https://tech.example.net/s/1"><title>Chip news</title><description>Faster chips.</description></item>
  <item rdf:about="https://tech.example.net/s/2"><title>Second</title><link>https://tech.example.net/s/2b</link></item>
</rdf:RDF>`;

const ATOM = `<?xml version="1.0" encoding="utf-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <title type="text">Atom Daily</title>
  <link href="https://atom.example.com/"/>
  <entry>
    <title type="html">Prices &lt;em&gt;rise&lt;/em&gt;</title>
    <link rel="self" href="https://atom.example.com/self/1"/>
    <link rel="alternate" href="https://atom.example.com/e/1"/>
    <summary type="html">&lt;p&gt;Up 2%.&lt;/p&gt;</summary>
  </entry>
  <entry>
    <title>Plain &lt;title&gt;</title>
    <link href="/e/2"/>
    <content type="xhtml"><div xmlns="http://www.w3.org/1999/xhtml"><p>Para one</p><p>Para two</p></div></content>
  </entry>
  <entry>
    <title>Text summary</title>
    <summary>a &lt; b and c</summary>
  </entry>
</feed>`;

test('RSS 2.0: titles, HTML summaries, link, guid permalink, content:encoded, double escaping', () => {
  const doc = extract(RSS2, { url: FEED_URL });
  assert.equal(doc.kind, 'rss');
  assert.equal(doc.title, 'World & More');
  assert.deepEqual(doc.stories, [
    { title: 'Talks resume', text: 'Leaders met on Tuesday.', link: 'https://news.example.org/a/1' },
    { title: 'Double & escaped', text: 'Fish & chips', link: 'https://news.example.org/a/2' },
    { title: 'No permalink', text: 'Full body', link: null },
    { title: 'Relative', text: '', link: 'https://feeds.example.org/a/4' },
  ]);
});

test('RSS 1.0: channel title, items outside the channel, rdf:about as link fallback', () => {
  const doc = extract(RSS1);
  assert.equal(doc.kind, 'rss');
  assert.equal(doc.title, 'Tech Wire');
  assert.deepEqual(doc.stories, [
    { title: 'Chip news', text: 'Faster chips.', link: 'https://tech.example.net/s/1' },
    { title: 'Second', text: '', link: 'https://tech.example.net/s/2b' },
  ]);
});

test('Atom: text constructs by type, rel=alternate link, relative href', () => {
  const doc = extract(ATOM, { url: 'https://atom.example.com/feed.xml' });
  assert.equal(doc.kind, 'atom');
  assert.equal(doc.title, 'Atom Daily');
  assert.deepEqual(doc.stories, [
    { title: 'Prices rise', text: 'Up 2%.', link: 'https://atom.example.com/e/1' },
    { title: 'Plain <title>', text: 'Para one Para two', link: 'https://atom.example.com/e/2' },
    { title: 'Text summary', text: 'a < b and c', link: null },
  ]);
});

test('detection without contentType: first element decides', () => {
  assert.equal(extract(RSS2).kind, 'rss');
  assert.equal(extract(ATOM).kind, 'atom');
  assert.equal(extract('<!DOCTYPE html><html><h1>Hi</h1></html>').kind, 'html');
  // An HTML page that merely mentions <rss> later is still HTML.
  assert.equal(extract('<html><body><p>see</p><rss></rss></body></html>').kind, 'html');
  // Leading junk text hides the root unless a feed content type is given.
  assert.equal(extract('junk ' + RSS1).kind, 'html');
});

test('detection with contentType: feed parser tries first, falls back to HTML', () => {
  assert.equal(extract('junk ' + RSS1, { contentType: 'application/rss+xml' }).kind, 'rss');
  assert.equal(extract('<html><p>x</p></html>', { contentType: 'text/xml' }).kind, 'html');
  assert.equal(extract(ATOM, { contentType: 'text/html' }).kind, 'atom');
  assert.equal(extract('junk ' + ATOM, { contentType: 'application/atom+xml; charset=utf-8' }).kind, 'atom');
});

test('feed title falls back to the URL host; broken feeds do not throw', () => {
  assert.equal(extract('<rss><channel><item><title>x</title></item>', { url: FEED_URL }).title, 'feeds.example.org');
  for (const s of ['<rss', '<rss><channel><item><title>', '<feed><entry><link href="', '<rdf:RDF><item>']) {
    assert.ok(Array.isArray(extract(s).stories), s);
  }
});

// Property 14 ---------------------------------------------------------------

const escXml = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const escHtml = escXml;
// Plain text that is a fixed point of entity decoding. Text such as "&lt;" written literally is
// indistinguishable from a double-escaped feed, which the design decodes on purpose.
const feedText = (opts) => g0Text(opts).filter((t) => decodeEntities(t) === t);
const item = fc.record({
  title: feedText({ minWords: 1, maxWords: 8, size: 'small' }),
  summary: feedText({ maxWords: 30 }),
  link: fc.option(fc.webUrl().map((u) => new URL(u).href), { nil: null }),
  cdata: fc.boolean(),
});
const items = fc.uniqueArray(item, { maxLength: 15, selector: (i) => i.title });

function rss(list) {
  const body = list.map((i) => {
    const desc = i.cdata ? `<![CDATA[<p>${escHtml(i.summary)}</p>]]>` : escXml(`<p>${escHtml(i.summary)}</p>`);
    const link = i.link ? `<link>${escXml(i.link)}</link>` : '';
    return `<item><title>${escXml(i.title)}</title>${link}<description>${desc}</description></item>`;
  }).join('\n');
  return `<?xml version="1.0"?><rss version="2.0"><channel><title>Gen</title>${body}</channel></rss>`;
}

function atom(list) {
  const body = list.map((i) => {
    const link = i.link ? `<link rel="alternate" href="${escXml(i.link)}"/>` : '';
    return `<entry><title>${escXml(i.title)}</title>${link}<summary type="html">${escXml(escHtml(i.summary))}</summary></entry>`;
  }).join('\n');
  return `<?xml version="1.0"?><feed xmlns="http://www.w3.org/2005/Atom"><title>Gen</title>${body}</feed>`;
}

test('Property 14 (Req 1.2): generated RSS 2.0 and Atom items come back in order', () => {
  fc.assert(fc.property(items, (list) => {
    const expected = list.map((i) => ({ title: i.title, text: i.summary, link: i.link }));
    const fromRss = extract(rss(list));
    assert.equal(fromRss.kind, 'rss');
    assert.deepEqual(fromRss.stories, expected);
    const fromAtom = extract(atom(list));
    assert.equal(fromAtom.kind, 'atom');
    assert.deepEqual(fromAtom.stories, expected);
  }), RUNS);
});
