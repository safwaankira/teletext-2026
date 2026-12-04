import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { run } from '../cli/teletext.mjs';
import { decodeFrame } from '../core/encode.mjs';
import { FetchError } from '../netlify/lib/guard.mjs';

const NOW = Date.UTC(2025, 11, 4, 21, 45, 9);
const rss = (name, n) => `<?xml version="1.0"?><rss version="2.0"><channel><title>${name}</title>${
  Array.from({ length: n }, (_, i) => `<item><title>${name} story ${i + 1}</title><description>Text ${i + 1}.</description><link>https://${name.toLowerCase()}.example/${i + 1}</link></item>`).join('')
}</channel></rss>`;
const FEEDS = {
  'https://world.example/rss': rss('World', 10),
  'https://india.example/rss': rss('India', 10),
  'https://tech.example/rss': rss('Tech', 10),
};
const fakeFetch = async (url) => {
  if (!FEEDS[url]) throw new FetchError('dns_failed', 'The site name could not be found.');
  return { url, text: FEEDS[url], contentType: 'application/rss+xml', bytes: Buffer.byteLength(FEEDS[url]), truncated: false, fetchedAt: '2025-12-04T21:45:09.000Z' };
};

async function withDir(fn) {
  const dir = await mkdtemp(join(tmpdir(), 'teletext-deck-'));
  try { return await fn(dir); } finally { await rm(dir, { recursive: true, force: true }); }
}

function harness() {
  const out = [], err = [];
  return { out, err, io: { fetch: fakeFetch, now: () => NOW, env: {}, out: (l) => out.push(l), err: (l) => err.push(l) } };
}

test('--deck writes a valid deck: page 100 is one subpage of at most 19 headlines, dropped reported', () => withDir(async (dir) => {
  const path = join(dir, 'decks', 'default.json');
  const h = harness();
  const code = await run(['--deck', path, ...Object.keys(FEEDS)], h.io);
  assert.equal(code, 0, h.err.join('\n'));
  const deck = JSON.parse(await readFile(path, 'utf8'));

  const index = deck.pages.filter((p) => p.num === 100);
  assert.equal(index.length, 1);
  const entries = decodeFrame(index[0].rows).slice(3, 22).filter((r) => /^\x07\d{3}\x06/.test(r));
  assert.equal(entries.length, 19);
  assert.match(entries[0], /World story 1/);
  assert.match(entries[1], /India story 1/);
  assert.match(entries[2], /Tech story 1/);

  assert.equal(deck.dropped, 11);
  assert.deepEqual(deck.sources.map((s) => s.title), ['World', 'India', 'Tech']);
  assert.deepEqual(deck.sources.map((s) => s.bytes), Object.values(FEEDS).map((f) => Buffer.byteLength(f)));
  const sources = deck.pages.find((p) => p.num === 500).rows.join('\n');
  assert.match(sources, /Not paged: [34]\./);
  for (const p of deck.pages) assert.equal(p.bytes, Buffer.byteLength(p.rows.join('\n')));
  assert.equal(deck.pages.filter((p) => p.kind === 'story').length, 19);
  assert.match(h.out[0], /^Wrote .*default\.json: \d+ bytes, \d+ frames, 19 stories, 11 not paged$/);
  assert.deepEqual(await readdir(join(dir, 'decks')), ['default.json'], 'no temporary file left');
}));

test('--deck skips a failing source and reports it; fails without writing when every source fails', () => withDir(async (dir) => {
  const path = join(dir, 'd.json');
  const h = harness();
  assert.equal(await run(['--deck', path, 'https://world.example/rss', 'https://gone.example/rss', '--max', '5'], h.io), 0);
  assert.deepEqual(h.err, ['teletext: skipped https://gone.example/rss: dns_failed: The site name could not be found.']);
  const deck = JSON.parse(await readFile(path, 'utf8'));
  assert.equal(deck.sources.length, 1);
  assert.equal(deck.pages.filter((p) => p.kind === 'story').length, 5);
  assert.equal(deck.dropped, 5);

  const h2 = harness();
  const path2 = join(dir, 'none.json');
  assert.equal(await run(['--deck', path2, 'https://gone.example/rss'], h2.io), 1);
  assert.match(h2.err.at(-1), /no_sources/);
  await assert.rejects(readFile(path2));
}));

test('--label replaces each feed title with a neutral name; source URLs stay as plain text', () => withDir(async (dir) => {
  const path = join(dir, 'd.json');
  const h = harness();
  const urls = Object.keys(FEEDS);
  const args = ['--deck', path, ...urls, '--label', 'World news', '--label', 'India news', '--label', 'Tech news', '--max', '6'];
  assert.equal(await run(args, h.io), 0, h.err.join('\n'));
  const deck = JSON.parse(await readFile(path, 'utf8'));
  assert.deepEqual(deck.sources.map((s) => s.title), ['World news', 'India news', 'Tech news']);
  assert.deepEqual(deck.sources.map((s) => s.url), urls);
  const text = (num) => deck.pages.filter((p) => p.num === num).map((p) => decodeFrame(p.rows).join('\n')).join('\n');
  assert.match(decodeFrame(deck.pages.find((p) => p.num === 101).rows)[1], /World news/);
  assert.match(decodeFrame(deck.pages.find((p) => p.num === 102).rows)[1], /India news/);
  assert.match(text(503), /Tech news/);
  assert.match(text(503), /https:\/\/tech\.example\/1/);
  const sources = text(500);
  for (const u of urls) assert.ok(sources.includes(u), `page 500 shows ${u}`);
  // Feed titles appear nowhere outside story content (the story headlines carry "World story 1" etc).
  for (const p of deck.pages) {
    const rows = decodeFrame(p.rows);
    assert.ok(!/^.{2}(World|India|Tech) {20}/.test(rows[1]), `row 1 of ${p.num} uses the label`);
  }
  assert.ok(!/\bTech\b(?! (news|story))/.test(sources.replace(/https:\S+/g, '')), 'page 500 uses labels, not feed titles');
}));

test('labels stay matched to their URL when a source fails', () => withDir(async (dir) => {
  const path = join(dir, 'd.json');
  const h = harness();
  const args = ['--deck', path, 'https://gone.example/rss', 'https://tech.example/rss', '--label', 'Gone news', '--label', 'Tech news'];
  assert.equal(await run(args, h.io), 0);
  const deck = JSON.parse(await readFile(path, 'utf8'));
  assert.deepEqual(deck.sources.map((s) => s.title), ['Tech news']);
}));
