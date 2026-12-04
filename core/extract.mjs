// Readable text, headlines and links from HTML or RSS/Atom. Pure, never throws.
import { extractHtml } from './html.mjs';
import { extractFeed } from './feed.mjs';

export { decodeEntities, toG0, norm } from './text.mjs';
export { extractHtml, extractFeed };

/**
 * Detect the format and return a Doc {kind, title, stories, dropped}.
 * Without a hint the first element must be rss, feed or rdf:RDF. A content type
 * mentioning rss, atom or xml lets the feed parser look past leading junk first.
 */
export function extract(text, { url, contentType } = {}) {
  const src = String(text ?? '');
  const lenient = /rss|atom|xml/i.test(String(contentType ?? ''));
  return extractFeed(src, { url, lenient }) ?? extractHtml(src, { url });
}
