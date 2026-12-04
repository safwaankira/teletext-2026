// Deck generator: several sources -> one preloaded deck JSON file (web/decks/*.json).
import { mkdir, writeFile, rename } from 'node:fs/promises';
import { dirname } from 'node:path';
import { compile } from '../core/index.mjs';

/**
 * Fetch each URL (sequentially, in order) and compile the ones that worked into one deck.
 * `labels[i]`, when given, is the neutral name shown for urls[i] instead of the feed's own title.
 * Returns {deck, failures: [{url, code, message}]}. Throws when no source could be fetched.
 */
export async function buildDeckFromUrls(urls, { fetch, now, max = 19, labels = [] }) {
  const sources = [];
  const failures = [];
  for (const [i, url] of urls.entries()) {
    try {
      const p = await fetch(url);
      sources.push({
        url: p.url, text: p.text, contentType: p.contentType, bytes: p.bytes, truncated: p.truncated, fetchedAt: p.fetchedAt,
        label: labels[i],
      });
    } catch (e) {
      failures.push({ url, code: e.code ?? 'internal', message: e.message });
    }
  }
  if (!sources.length) {
    throw Object.assign(new Error('no source could be fetched, deck not written'), { code: 'no_sources' });
  }
  return { deck: compile(sources, { now, maxStories: max }), failures };
}

/** Write compact JSON through a temporary file so a failed run never leaves half a deck. */
export async function writeDeck(path, deck) {
  const json = JSON.stringify(deck) + '\n';
  await mkdir(dirname(path), { recursive: true });
  await writeFile(`${path}.tmp`, json);
  await rename(`${path}.tmp`, path);
  return Buffer.byteLength(json);
}

/** One-line summary of what went into the deck, using the deck's own measured numbers. */
export function deckSummary(path, deck, fileBytes) {
  const stories = deck.pages.filter((p) => p.kind === 'story' && p.sub === 1).length;
  const lines = [`Wrote ${path}: ${fileBytes} bytes, ${deck.pages.length} frames, ${stories} stories, ${deck.dropped} not paged`];
  for (const s of deck.sources) lines.push(`  ${s.title}: ${s.bytes} source bytes${s.truncated ? ' (stopped at the 3 MB cap)' : ''}`);
  return lines;
}
