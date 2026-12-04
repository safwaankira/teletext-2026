// HTML to Doc. Pure, tolerant, never throws on malformed input.
import { tokenize } from './tokenize.mjs';
import { decodeEntities, toG0, norm } from './text.mjs';

const DROP = new Set(['script', 'style', 'noscript', 'template', 'svg', 'math', 'iframe', 'object',
  'nav', 'footer', 'aside', 'form', 'button', 'select', 'textarea']);
const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta',
  'param', 'source', 'track', 'wbr']);
const INLINE = new Set(['a', 'abbr', 'b', 'bdi', 'bdo', 'big', 'cite', 'code', 'data', 'del', 'dfn', 'em',
  'font', 'i', 'ins', 'kbd', 'mark', 'q', 's', 'samp', 'small', 'span', 'strong', 'sub', 'sup', 'time',
  'tt', 'u', 'var']);
const BLOCKS = new Set(['p', 'li', 'blockquote']);
const CLOSES_P = new Set(['address', 'article', 'aside', 'blockquote', 'details', 'div', 'dl', 'fieldset',
  'figcaption', 'figure', 'footer', 'form', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'header', 'hr', 'li',
  'main', 'menu', 'nav', 'ol', 'p', 'pre', 'section', 'table', 'ul']);
const HEADING = /^h[1-6]$/;

/** Absolute http(s) URL or undefined. */
export function httpBase(url) {
  try {
    const u = new URL(String(url));
    return u.protocol === 'http:' || u.protocol === 'https:' ? u : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Resolve an href against a base; keep only printable http(s) URLs.
 * `decode` is false for feed text, which the XML layer has already decoded.
 */
export function resolveLink(href, base, { decode = true } = {}) {
  try {
    const u = new URL((decode ? decodeEntities(href) : String(href)).trim(), base);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    return /^[\x21-\x7e]+$/.test(u.href) ? u.href : null;
  } catch {
    return null;
  }
}

/** Remove empty stories and exact duplicates (counted in dropped). */
export function finishStories(stories) {
  const seen = new Set();
  const out = [];
  let dropped = 0;
  for (const s of stories) {
    if (!s.title && !s.text) continue;
    const key = JSON.stringify([s.title, s.text, s.link]);
    if (seen.has(key)) { dropped++; continue; }
    seen.add(key);
    out.push({ title: s.title, text: s.text, link: s.link });
  }
  return { stories: out, dropped };
}

function isDropped(name, attrs) {
  if (DROP.has(name) || 'hidden' in attrs) return true;
  if (String(attrs['aria-hidden'] ?? '').trim().toLowerCase() === 'true') return true;
  return String(attrs.role ?? '').toLowerCase().split(/\s+/).includes('navigation');
}

export function extractHtml(text, { url } = {}) {
  const tokens = tokenize(text);
  let base = httpBase(url);
  let baseSet = false;
  const stack = [];
  const events = [];
  const articleLinks = [];
  let hasMain = false;
  let block = null;
  let heading = null;
  let titleParts = null;
  let titleDone = false;
  let firstH1 = '';

  const top = () => stack[stack.length - 1];
  const sep = () => {
    if (heading) heading.parts.push(' ');
    else if (block) block.parts.push(' ');
  };
  const finishBlock = () => {
    const t = toG0(block.parts.join(''));
    if (t) events.push({ type: 'block', text: t, inMain: block.inMain });
    block = null;
  };
  const finishHeading = () => {
    const t = toG0(heading.parts.join(''));
    if (t) {
      events.push({ type: 'heading', title: t, link: heading.link, article: heading.article });
      if (heading.h1 && !firstH1) firstH1 = t;
    }
    heading = null;
  };
  const popTo = (index) => {
    while (stack.length > index) {
      const el = stack.pop();
      const depth = stack.length;
      if (heading && heading.depth === depth) finishHeading();
      if (block && block.depth === depth) finishBlock();
      if (titleParts && el.name === 'title') { titleDone = true; }
      if (!INLINE.has(el.name)) sep();
    }
  };
  const lastIndex = (pred) => {
    for (let k = stack.length - 1; k >= 0; k--) if (pred(stack[k], k)) return k;
    return -1;
  };

  for (const tok of tokens) {
    if (tok.type === 'text') {
      if (titleParts && !titleDone && top()?.name === 'title') { titleParts.push(decodeEntities(tok.text)); continue; }
      if (tok.raw || (stack.length && top().drop)) continue;
      const t = decodeEntities(tok.text);
      if (heading) heading.parts.push(t);
      else if (block) block.parts.push(t);
      continue;
    }

    if (tok.type === 'end') {
      const name = tok.name === 'br' ? null : tok.name;
      if (!name) { sep(); continue; }
      const k = lastIndex((el) => el.name === name);
      if (k >= 0) popTo(k);
      continue;
    }

    // Start tag.
    const { name, attrs } = tok;
    if (CLOSES_P.has(name)) {
      const p = lastIndex((el) => el.name === 'p' || !INLINE.has(el.name));
      if (p >= 0 && stack[p].name === 'p') popTo(p);
    }
    if (name === 'li') {
      const li = lastIndex((el) => el.name === 'li' || el.name === 'ul' || el.name === 'ol');
      if (li >= 0 && stack[li].name === 'li') popTo(li);
    }
    if (HEADING.test(name)) {
      const h = lastIndex((el) => HEADING.test(el.name));
      if (h >= 0) popTo(h);
    }

    const parent = top();
    const drop = (parent?.drop ?? false) || isDropped(name, attrs);
    let article = parent?.article ?? null;
    if (name === 'article' && !drop) { article = articleLinks.length; articleLinks.push(null); }
    const inMain = (parent?.inMain ?? false) || (!drop && (name === 'main' || name === 'article'));
    if (inMain) hasMain = true;
    const el = { name, drop, article, inMain, href: null };
    const depth = stack.length;

    if (name === 'base' && !baseSet && attrs.href !== undefined) {
      baseSet = true;
      try { base = httpBase(new URL(decodeEntities(attrs.href).trim(), base)) ?? base; } catch { /* keep page URL */ }
    }
    if (name === 'title' && !titleParts && !drop) titleParts = [];

    if (!drop) {
      if (!INLINE.has(name)) sep();
      const level = HEADING.test(name) ? Number(name[1]) : 0;
      if (level && (level <= 3 || article !== null) && !heading) {
        if (block) finishBlock();
        const a = lastIndex((e) => e.href);
        heading = { depth, parts: [], link: a >= 0 ? stack[a].href : null, article, h1: level === 1 };
      } else if (BLOCKS.has(name) && !block && !heading) {
        block = { depth, parts: [], inMain };
      }
      if (name === 'a' && attrs.href !== undefined) {
        el.href = resolveLink(attrs.href, base);
        if (el.href) {
          if (heading && !heading.link) heading.link = el.href;
          if (article !== null && !articleLinks[article]) articleLinks[article] = el.href;
        }
      }
    }
    if (!VOID.has(name) && !tok.selfClosing) stack.push(el);
  }
  popTo(0);

  const docTitle = toG0(titleParts ? titleParts.join('') : '') || firstH1 || toG0(httpBase(url)?.hostname ?? '');
  const raw = [];
  let cur = null;
  for (const ev of events) {
    if (ev.type === 'heading') {
      const link = ev.link ?? (ev.article !== null ? articleLinks[ev.article] : null) ?? null;
      cur = { title: ev.title, texts: [], link };
      raw.push(cur);
    } else {
      if (hasMain && !ev.inMain) continue;
      if (!cur) { cur = { title: docTitle, texts: [], link: null }; raw.push(cur); }
      cur.texts.push(ev.text);
    }
  }
  const { stories, dropped } = finishStories(raw.map((s) => ({ title: s.title, text: norm(s.texts.join(' ')), link: s.link })));
  return { kind: 'html', title: docTitle, stories, dropped };
}

/** All visible text of an HTML fragment (feed summaries), entities decoded once. */
export function htmlText(s) {
  const parts = [];
  const stack = [];
  for (const tok of tokenize(s)) {
    if (tok.type === 'text') {
      if (tok.raw || stack.at(-1)?.drop) continue;
      parts.push(tok.cdata ? tok.text : decodeEntities(tok.text));
    } else if (tok.type === 'end') {
      if (!INLINE.has(tok.name)) parts.push(' ');
      const k = stack.map((e) => e.name).lastIndexOf(tok.name);
      if (k >= 0) stack.length = k;
    } else {
      if (!INLINE.has(tok.name)) parts.push(' ');
      const drop = (stack.at(-1)?.drop ?? false) || isDropped(tok.name, tok.attrs);
      if (!VOID.has(tok.name) && !tok.selfClosing) stack.push({ name: tok.name, drop });
    }
  }
  return parts.join('');
}
