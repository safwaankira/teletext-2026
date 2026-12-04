import { test } from 'node:test';
import assert from 'node:assert/strict';
import handler, { createHandler } from '../netlify/functions/compile.mjs';
import { FetchError } from '../netlify/lib/guard.mjs';
import { decodeFrame } from '../core/encode.mjs';

const NOW = Date.UTC(2025, 11, 4, 21, 45, 9);
const HTML = '<!doctype html><title>A news site</title><main><h1>Bridge opens</h1><p>The bridge opened today.</p></main>';
const call = (h, url, init) => h(new Request(`https://t.example/.netlify/functions/compile${url}`, init));

function setup(fetchImpl) {
  const logs = [];
  const seen = [];
  const h = createHandler({
    fetch: async (u) => { seen.push(u); return fetchImpl(u); },
    now: () => NOW,
    log: (l) => logs.push(l),
  });
  return { h, logs, seen };
}

test('success: Deck JSON with measured source bytes and page bytes', async () => {
  const { h, logs, seen } = setup(async () => ({
    url: 'https://news.example.org/', text: HTML, contentType: 'text/html', bytes: 123456,
    truncated: false, fetchedAt: '2025-12-04T21:45:09.000Z',
  }));
  const res = await call(h, '?url=' + encodeURIComponent('https://news.example.org/'));
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('content-type'), 'application/json; charset=utf-8');
  assert.equal(res.headers.get('cache-control'), 'public, max-age=300');
  assert.deepEqual(seen, ['https://news.example.org/']);
  const deck = await res.json();
  assert.equal(deck.source.url, 'https://news.example.org/');
  assert.equal(deck.source.bytes, 123456);
  assert.equal(deck.source.truncated, false);
  assert.deepEqual(deck.pages.map((p) => p.num), [100, 101, 500, 501]);
  for (const p of deck.pages) {
    assert.equal(p.rows.length, 24);
    assert.equal(p.bytes, Buffer.byteLength(p.rows.join('\n')));
    decodeFrame(p.rows);
  }
  assert.match(decodeFrame(deck.pages[1].rows)[3], /Bridge opens/);
  assert.deepEqual(logs, ['compile 200 0ms']);
});

test('truncated source is passed through', async () => {
  const { h } = setup(async () => ({ url: 'https://e.example/', text: HTML, bytes: 3145728, truncated: true, fetchedAt: null }));
  const deck = await (await call(h, '?url=https://e.example/')).json();
  assert.equal(deck.source.bytes, 3145728);
  assert.equal(deck.source.truncated, true);
});

test('each error code maps to its status with {error:{code, message}}', async () => {
  const cases = [['bad_url', 400], ['blocked_host', 403], ['unsupported_type', 415], ['dns_failed', 502],
    ['upstream_status', 502], ['timeout', 504]];
  for (const [code, status] of cases) {
    const { h } = setup(async () => { throw new FetchError(code, `msg ${code}`); });
    const res = await call(h, '?url=https://e.example/');
    assert.equal(res.status, status, code);
    assert.equal(res.headers.get('cache-control'), 'no-store');
    assert.deepEqual(await res.json(), { error: { code, message: `msg ${code}` } });
  }
});

test('unexpected exception gives 500 internal with a generic message and no stack', async () => {
  const { h, logs } = setup(async () => { throw new Error('secret detail at /var/task'); });
  const res = await call(h, '?url=https://e.example/');
  assert.equal(res.status, 500);
  const body = await res.json();
  assert.equal(body.error.code, 'internal');
  assert.doesNotMatch(JSON.stringify(body), /secret|var\/task/);
  assert.deepEqual(logs, ['compile 500 0ms']);
});

test('missing url is 400; non-GET is 405; the URL is never logged', async () => {
  const { h, logs, seen } = setup(async () => assert.fail('should not fetch'));
  assert.equal((await call(h, '')).status, 400);
  assert.equal((await call(h, '?url=')).status, 400);
  assert.equal((await call(h, '?url=' + 'a'.repeat(3000))).status, 400);
  assert.equal((await call(h, '?url=https://e.example/', { method: 'POST', body: 'x' })).status, 405);
  assert.deepEqual(seen, []);
  assert.ok(logs.every((l) => /^compile \d{3} \d+ms$/.test(l)));
});

test('default export runs the real guard: private and non-http URLs are refused without fetching', async () => {
  const quiet = console.log;
  console.log = () => {};
  try {
    const priv = await call(handler, '?url=' + encodeURIComponent('http://127.0.0.1/'));
    assert.equal(priv.status, 403);
    assert.equal((await priv.json()).error.code, 'blocked_host');
    const ftp = await call(handler, '?url=' + encodeURIComponent('ftp://example.org/'));
    assert.equal(ftp.status, 400);
    assert.equal((await ftp.json()).error.code, 'bad_url');
  } finally {
    console.log = quiet;
  }
});
