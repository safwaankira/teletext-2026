import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { run } from '../cli/teletext.mjs';
import { parseArgs, UsageError } from '../cli/args.mjs';
import { parseSiteList, benchReadme, NOTE } from '../cli/bench.mjs';
import { compile } from '../core/index.mjs';
import { FetchError } from '../netlify/lib/guard.mjs';

const NOW = Date.UTC(2026, 9, 31, 12, 0, 0);
const words = (n) => Array.from({ length: n }, (_, i) => `word${i}`).join(' ');
const html = (stories, extra = '') => `<!doctype html><html><head><title>A news site</title><script>${extra}</script></head><body><main>${
  Array.from({ length: stories }, (_, i) => `<h2><a href="/s/${i + 1}">Story ${i + 1}</a></h2><p>${words(i === 0 ? 800 : 20)}</p>`).join('')
}</main></body></html>`;
const SITES = {
  'https://big.example/': html(8, 'x'.repeat(200000)),
  'https://small.example/': html(2),
  'https://table.example/': '<html><head><title>T</title></head><body><table><tr><td>No headings here</td></tr></table></body></html>',
  'https://feed.example/rss': `<?xml version="1.0"?><rss version="2.0"><channel><title>F</title><item><title>One</title><description>Text.</description><link>https://feed.example/1</link></item></channel></rss>`,
};
const LIST = `# bench list\nhttps://big.example/\n\nhttps://down.example/\nhttps://small.example/\nhttps://feed.example/rss\nhttps://table.example/\n`;
const fakeFetch = async (url) => {
  if (!SITES[url]) throw new FetchError('dns_failed', 'The site name could not be found.');
  const text = SITES[url];
  return { url, requestedUrl: url, status: 200, contentType: url.endsWith('rss') ? 'application/rss+xml' : 'text/html', text,
    bytes: Buffer.byteLength(text), truncated: false, fetchedAt: new Date(NOW).toISOString() };
};

test('parseSiteList skips blank and comment lines; parseArgs bench mode', () => {
  assert.deepEqual(parseSiteList(LIST), ['https://big.example/', 'https://down.example/', 'https://small.example/', 'https://feed.example/rss', 'https://table.example/']);
  assert.deepEqual(parseArgs(['--bench', 'bench-sites.txt']), { mode: 'bench', file: 'bench-sites.txt' });
  for (const bad of [['--bench', ''], ['--bench', 'f', 'https://e.example/'], ['--bench', 'f', '--all']]) {
    assert.throws(() => parseArgs(bad), UsageError, bad.join(' '));
  }
});

test('--bench over a stub list writes the documented results.json shape, with a failure entry', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'teletext-bench-'));
  try {
    const out = [], err = [];
    const code = await run(['--bench', 'list.txt'], {
      fetch: fakeFetch, now: () => NOW, env: {}, out: (l) => out.push(l), err: (l) => err.push(l),
      read: async (p) => { assert.equal(p, 'list.txt'); return LIST; }, benchDir: dir,
    });
    assert.equal(code, 0, err.join('\n'));
    assert.deepEqual((await readdir(dir)).sort(), ['README.md', 'results.json'], 'no temporary files left');
    const r = JSON.parse(await readFile(join(dir, 'results.json'), 'utf8'));

    assert.equal(r.date, '2026-10-31T12:00:00.000Z');
    assert.equal(r.node, process.version);
    assert.equal(r.note, NOTE);
    assert.match(r.note, /HTML document only/);
    assert.deepEqual(r.failures, [{ url: 'https://down.example/', code: 'dns_failed', message: 'The site name could not be found.' }]);
    assert.match(err[0], /down\.example.*dns_failed/);
    assert.deepEqual(r.sites.map((s) => s.url), ['https://big.example/', 'https://small.example/', 'https://feed.example/rss', 'https://table.example/']);
    const empty = r.sites.pop();
    assert.equal(empty.storiesCounted, 0);
    assert.equal(empty.teletextFrames, 1);
    assert.equal(empty.ratio, null, 'no ratio when no story was extracted');

    for (const s of r.sites) {
      // Recompute from the same input: source bytes are what was read, Teletext bytes are 100/1 + first 5 stories.
      assert.equal(s.sourceBytes, Buffer.byteLength(SITES[s.url]));
      const deck = compile([await fakeFetch(s.url)], { now: NOW });
      const storyNums = [...new Set(deck.pages.filter((p) => p.kind === 'story').map((p) => p.num))].slice(0, 5);
      const counted = deck.pages.filter((p) => (p.num === 100 && p.sub === 1) || storyNums.includes(p.num));
      assert.equal(s.teletextBytes, counted.reduce((n, p) => n + Buffer.byteLength(p.rows.join('\n')), 0));
      assert.equal(s.teletextFrames, counted.length);
      assert.equal(s.storiesCounted, storyNums.length);
      assert.equal(s.ratio, Math.round((s.sourceBytes / s.teletextBytes) * 10) / 10);
      assert.equal(s.truncated, false);
    }
    const [big, small, feed] = r.sites;
    assert.equal(big.storiesCounted, 5);
    assert.equal(big.storiesTotal, 8);
    assert.ok(big.teletextFrames > 6, 'the long first story spans several subpages, all counted');
    assert.equal(small.storiesCounted, 2);
    assert.equal(feed.storiesCounted, 1);

    const ratios = r.sites.map((s) => s.ratio).sort((a, b) => a - b);
    assert.deepEqual(r.summary, {
      sitesListed: 5, sitesMeasured: 4, sitesFailed: 1, sitesInSummary: 3,
      totalSourceBytes: big.sourceBytes + small.sourceBytes + feed.sourceBytes,
      totalTeletextBytes: big.teletextBytes + small.teletextBytes + feed.teletextBytes,
      overallRatio: Math.round(((big.sourceBytes + small.sourceBytes + feed.sourceBytes) / (big.teletextBytes + small.teletextBytes + feed.teletextBytes)) * 10) / 10,
      medianRatio: ratios[1], minRatio: ratios[0], maxRatio: ratios[2],
    });

    const md = await readFile(join(dir, 'README.md'), 'utf8');
    assert.equal(md, benchReadme(JSON.parse(await readFile(join(dir, 'results.json'), 'utf8'))));
    assert.match(md, /HTML document only/);
    assert.match(md, /real saving is larger/);
    assert.match(md, /down\.example.*dns_failed/);
    assert.ok(md.includes(`${big.ratio}x`));
    assert.match(md, /\| https:\/\/table\.example\/ .*\| n\/a \|/);
    assert.match(out.at(-1), /4 measured, 1 failed/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('--bench with every site failing still writes results with failures and no summary numbers', async () => {
  let written;
  const code = await run(['--bench', 'l'], {
    fetch: async () => { throw new FetchError('timeout', 'The site did not answer within 8 seconds.'); },
    now: () => NOW, env: {}, out: () => {}, err: () => {}, read: async () => 'https://a.example/\n',
    writeResults: async (d, r) => { written = r; },
  });
  assert.equal(code, 0);
  assert.deepEqual(written.sites, []);
  assert.deepEqual(written.summary, { sitesListed: 1, sitesMeasured: 0, sitesFailed: 1, sitesInSummary: 0 });
  assert.match(benchReadme(written), /\| https:\/\/a\.example\/ \| timeout \|/);
});
