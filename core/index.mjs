// Compile entry point shared by the function, the CLI and the deck generator. Pure.
import { extract, toG0, norm } from './extract.mjs';
import { buildDeck } from './pages.mjs';
import { encodeRows } from './encode.mjs';

const utf8Bytes = (s) => new TextEncoder().encode(s).length;

/** Encode every frame and attach its measured byte length. */
export function encodeDeck(deck) {
  const pages = deck.pages.map(({ num, sub, of, kind, frame, src }) => {
    const rows = encodeRows(frame);
    return { num, sub, of, kind, rows, bytes: utf8Bytes(rows.join('\n')), ...(src === undefined ? {} : { src }) };
  });
  return {
    version: 1,
    source: deck.sources[0] ?? null,
    sources: deck.sources,
    pages,
    links: deck.links,
    dropped: deck.dropped,
    truncatedPages: deck.truncatedPages,
  };
}

/**
 * Compile sources [{url, text, contentType, bytes, truncated, fetchedAt, label?}] into Deck JSON.
 * `label` (optional) is a neutral source name used instead of the document's own title.
 * `bytes` should be the byte count the host actually read; when a host does not pass it,
 * the UTF-8 length of `text` is measured instead.
 */
export function compile(sources, { now, maxStories } = {}) {
  const docs = sources.map((s) => ({
    doc: extract(s.text ?? '', { url: s.url, contentType: s.contentType }),
    url: s.url ?? null,
    bytes: Number.isFinite(s.bytes) ? s.bytes : utf8Bytes(String(s.text ?? '')),
    truncated: Boolean(s.truncated),
    fetchedAt: s.fetchedAt ?? null,
    label: s.label == null ? undefined : norm(toG0(String(s.label))),
  }));
  return encodeDeck(buildDeck(docs, { now, maxStories }));
}
