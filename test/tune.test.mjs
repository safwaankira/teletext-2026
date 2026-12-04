import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkAddress, compileUrl, tuneMessage, tunedMessage, setupTuneIn, ENDPOINT, TUNE_MESSAGES } from '../web/tune.mjs';
import { createHandler, STATUS } from '../netlify/functions/compile.mjs';
import { FetchError } from '../netlify/lib/guard.mjs';

const NOW = Date.UTC(2025, 11, 4, 21, 45, 9);
const HTML = '<title>A news site</title><main><h1>Bridge opens</h1><p>The bridge opened today.</p><h2>Rain due</h2><p>Bring a coat.</p></main>';

/** A fetch that calls the real handler in-process, with the upstream fetch injected. */
function viaHandler(upstream) {
  const handler = createHandler({ fetch: upstream, now: () => NOW, log: () => {} });
  const calls = [];
  const f = async (path, init) => {
    calls.push(path);
    return handler(new Request(new URL(path, 'https://teletext.example'), init));
  };
  return { f, calls };
}

test('checkAddress trims, adds https:// when no scheme is typed, and refuses other schemes', () => {
  assert.deepEqual(checkAddress('  news.example.org/a b '), { url: 'https://news.example.org/a%20b' });
  assert.deepEqual(checkAddress('http://news.example.org/'), { url: 'http://news.example.org/' });
  assert.deepEqual(checkAddress(''), { code: 'empty' });
  assert.deepEqual(checkAddress('   '), { code: 'empty' });
  assert.deepEqual(checkAddress('ftp://files.example.org/'), { code: 'bad_url' });
  assert.deepEqual(checkAddress('javascript:alert(1)'), { code: 'bad_url' });
  assert.deepEqual(checkAddress('https://'), { code: 'bad_url' });
});

test('every function error code has a plain message, without em dashes; unknown codes get the generic one', () => {
  for (const code of Object.keys(STATUS).filter((c) => c !== 'method_not_allowed')) {
    assert.ok(TUNE_MESSAGES[code], code);
  }
  for (const m of Object.values(TUNE_MESSAGES)) assert.doesNotMatch(m, /\u2014/);
  assert.equal(tuneMessage('something_new'), TUNE_MESSAGES.internal);
});

test('compileUrl calls the function with the encoded address and returns its deck', async () => {
  const { f, calls } = viaHandler(async (url) => ({
    url, text: HTML, contentType: 'text/html', bytes: 4321, truncated: false, fetchedAt: '2025-12-04T21:45:09.000Z',
  }));
  const deck = await compileUrl('https://news.example.org/?a=1&b=2', { fetch: f });
  assert.equal(calls[0], `${ENDPOINT}?url=${encodeURIComponent('https://news.example.org/?a=1&b=2')}`);
  assert.equal(deck.source.bytes, 4321);
  assert.ok(deck.pages.some((p) => p.num === 100));
  assert.equal(tunedMessage(deck, 'https://news.example.org/'), 'Tuned in to news.example.org: 2 stories. Showing page 100.');
});

test('compileUrl maps the function error codes, network failure and a missing function', async () => {
  const blocked = viaHandler(async () => { throw new FetchError('blocked_host', 'That host is private and cannot be fetched.'); });
  await assert.rejects(compileUrl('http://127.0.0.1/', { fetch: blocked.f }), { code: 'blocked_host' });
  const bad = viaHandler(async () => { throw new Error('not reached'); });
  await assert.rejects(compileUrl('', { fetch: bad.f }), { code: 'bad_url' });
  await assert.rejects(compileUrl('https://x.example/', { fetch: async () => { throw new TypeError('Failed to fetch'); } }), { code: 'offline' });
  const html404 = async () => new Response('<h1>Not found</h1>', { status: 404, headers: { 'content-type': 'text/html' } });
  await assert.rejects(compileUrl('https://x.example/', { fetch: html404 }), { code: 'unavailable' });
  const notDeck = async () => Response.json({ hello: 1 });
  await assert.rejects(compileUrl('https://x.example/', { fetch: notDeck }), { code: 'bad_deck' });
  const slow = (_, { signal }) => new Promise((_, reject) => signal.addEventListener('abort', () => reject(new Error('aborted'))));
  await assert.rejects(compileUrl('https://x.example/', { fetch: slow, timeoutMs: 20 }), { code: 'timeout' });
});

// Minimal form stand-ins for setupTuneIn.
class Target {
  constructor() { this.handlers = {}; this.attrs = {}; }
  addEventListener(t, h) { this.handlers[t] = h; }
  setAttribute(k, v) { this.attrs[k] = String(v); }
  removeAttribute(k) { delete this.attrs[k]; }
}

test('setupTuneIn: refuses an empty address, keeps the deck on failure, loads a deck on success, one request at a time', async () => {
  const form = new Target(); const input = new Target(); const button = new Target();
  button.textContent = 'Tune in';
  const log = [];
  let release;
  const gate = new Promise((r) => { release = r; });
  const { f, calls } = viaHandler(async (url) => {
    await gate;
    if (url.includes('down')) throw new FetchError('dns_failed', 'The site name could not be found.');
    return { url, text: HTML, contentType: 'text/html', bytes: 999, truncated: false, fetchedAt: null };
  });
  setupTuneIn({
    form, input, button, fetch: f,
    onStart: () => log.push(['start', button.textContent, button.attrs['aria-busy']]),
    onDeck: (deck, msg) => log.push(['deck', deck.source.bytes, msg]),
    onFail: (msg) => log.push(['fail', msg]),
  });
  const submit = () => form.handlers.submit({ preventDefault() {} });

  input.value = ' ';
  await submit();
  assert.deepEqual(log.pop(), ['fail', TUNE_MESSAGES.empty]);
  assert.equal(input.attrs['aria-invalid'], 'true');
  input.handlers.input();
  assert.equal(input.attrs['aria-invalid'], undefined);

  input.value = 'news.example.org';
  const first = submit();
  await submit(); // ignored while busy
  release();
  await first;
  assert.equal(calls.length, 1);
  assert.equal(input.value, 'https://news.example.org/');
  assert.deepEqual(log, [
    ['start', 'Tuning in', 'true'],
    ['deck', 999, 'Tuned in to news.example.org: 2 stories. Showing page 100.'],
  ]);
  assert.equal(button.textContent, 'Tune in');
  assert.equal(button.attrs['aria-busy'], 'false');

  log.length = 0;
  input.value = 'https://down.example.org/';
  await submit();
  assert.deepEqual(log.at(-1), ['fail', TUNE_MESSAGES.dns_failed]);
});
