// RSS 2.0, RSS 1.0 (RDF) and Atom to Doc. Pure, never throws.
import { tokenize } from './tokenize.mjs';
import { decodeEntities, toG0 } from './text.mjs';
import { htmlText, httpBase, resolveLink, finishStories } from './html.mjs';

const ROOTS = { rss: 'rss', 'rdf:rdf': 'rss', feed: 'atom' };

/** Index of the feed root token, or -1. Strict: the first element must be the root. */
function findRoot(tokens, lenient) {
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (t.type === 'start') {
      if (ROOTS[t.name]) return i;
      if (!lenient) return -1;
    } else if (t.type === 'text' && !lenient && t.text.replace(/\ufeff/g, '').trim()) {
      return -1;
    }
  }
  return -1;
}

// Field key for a direct child of an item, or null for elements we ignore (dc:title, media:title ...).
function fieldKey(name) {
  if (name === 'content:encoded') return 'encoded';
  const colon = name.indexOf(':');
  if (colon < 0) return name;
  return name.slice(0, colon) === 'atom' ? name.slice(colon + 1) : null;
}

// Plain text field (RSS title, Atom type="text"). Decoded again for double-escaped feeds.
const plain = (raw) => toG0(decodeEntities(raw));
// HTML field: strip tags with the HTML text path, then decode again for double-escaped feeds.
// If that second decode changed anything the feed was double-escaped, so strip the revealed tags too.
const html = (raw) => {
  const once = htmlText(raw);
  const twice = decodeEntities(once);
  return toG0(twice === once ? once : htmlText(twice));
};
// Atom text constructs: type="text" (default), "html" or "xhtml" (child elements, already decoded).
const byType = (f) => {
  const type = String(f.attrs.type ?? 'text').trim().toLowerCase();
  if (type === 'xhtml') return toG0(f.raw);
  if (type === 'html' || type.endsWith('/html')) return html(f.raw);
  return plain(f.raw);
};

function rssStory(fields, attrs, base) {
  const f = (k) => fields[k]?.[0];
  const summary = f('description') ?? f('encoded');
  let link = f('link') ? resolveLink(f('link').raw, base, { decode: false }) : null;
  const guid = f('guid');
  if (!link && guid && String(guid.attrs.ispermalink ?? 'true').trim().toLowerCase() !== 'false') {
    link = resolveLink(guid.raw, base, { decode: false });
  }
  if (!link && attrs['rdf:about']) link = resolveLink(attrs['rdf:about'], base);
  return { title: plain(f('title')?.raw ?? ''), text: summary ? html(summary.raw) : '', link };
}

function atomStory(fields, base) {
  const f = (k) => fields[k]?.[0];
  const summary = f('summary') ?? f('content');
  const links = fields.link ?? [];
  const alt = links.find((l) => String(l.attrs.rel ?? 'alternate').trim().toLowerCase() === 'alternate' && l.attrs.href);
  const any = alt ?? links.find((l) => l.attrs.href);
  return {
    title: f('title') ? byType(f('title')) : '',
    text: summary ? byType(summary) : '',
    link: any ? resolveLink(any.attrs.href, base) : null,
  };
}

/** Doc for a feed, or null when the text has no feed root. */
export function extractFeed(text, { url, lenient = false } = {}) {
  const tokens = tokenize(text, { xml: true });
  const start = findRoot(tokens, lenient);
  if (start < 0) return null;
  const kind = ROOTS[tokens[start].name];
  const base = httpBase(url);
  const stack = [];
  const raw = [];
  let feedTitle = null;
  let titleCapture = null;
  let item = null; // {depth, attrs, fields}
  let field = null; // {depth, key, attrs, parts}

  for (let i = start; i < tokens.length; i++) {
    const tok = tokens[i];
    if (tok.type === 'text') {
      const t = tok.cdata ? tok.text : decodeEntities(tok.text);
      if (field) field.parts.push(t);
      else if (titleCapture) titleCapture.push(t);
      continue;
    }
    if (tok.type === 'start') {
      const local = tok.name.slice(tok.name.indexOf(':') + 1);
      const depth = stack.length;
      if (field) field.parts.push(' ');
      else if (!item && (local === 'item' || local === 'entry')) {
        item = { depth, attrs: tok.attrs, fields: {} };
      } else if (item && depth === item.depth + 1) {
        const key = fieldKey(tok.name);
        if (key) field = { depth, key, attrs: tok.attrs, parts: [] };
      } else if (!item && feedTitle === null && !titleCapture && tok.name === 'title'
        && ['channel', 'feed'].includes(stack.at(-1))) {
        titleCapture = [];
        titleCapture.depth = depth;
      }
      stack.push(tok.name);
      if (tok.selfClosing) closeTo(stack.length - 1);
      continue;
    }
    // End tag.
    const k = stack.lastIndexOf(tok.name);
    if (k >= 0) closeTo(k);
    if (stack.length === 0) break;
  }
  closeTo(0);

  function closeTo(index) {
    while (stack.length > index) {
      stack.pop();
      const depth = stack.length;
      if (field && field.depth === depth) {
        (item.fields[field.key] ??= []).push({ raw: field.parts.join(''), attrs: field.attrs });
        field = null;
      } else if (field) {
        field.parts.push(' ');
      }
      if (titleCapture && titleCapture.depth === depth) {
        feedTitle = titleCapture.join('');
        titleCapture = null;
      }
      if (item && item.depth === depth) {
        raw.push(kind === 'atom' ? atomStory(item.fields, base) : rssStory(item.fields, item.attrs, base));
        item = null;
      }
    }
  }

  const { stories, dropped } = finishStories(raw);
  const title = plain(feedTitle ?? '') || toG0(base?.hostname ?? '');
  return { kind, title, stories, dropped };
}
