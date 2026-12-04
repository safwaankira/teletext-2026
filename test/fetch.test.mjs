// safeFetch against a local server. The injected resolver maps test host names to
// addresses; the injected request sends every connection to the local port, but the
// guarded lookup still runs inside the socket, so blocked addresses never connect.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import zlib from 'node:zlib';
import { safeFetch, decodeText, MAX_BYTES } from '../netlify/lib/fetch.mjs';
import { isBlockedAddress } from '../netlify/lib/guard.mjs';

const HOSTS = { 'site.test': '127.0.0.1', 'private.test': '10.0.0.5', 'meta.test': '169.254.169.254' };
const HTML = '<!doctype html><title>Hi</title><h1>Hello</h1><p>World</p>';
const BIG = 4 * 1024 * 1024;
let server, port;
const hits = [];

const routes = {
  '/ok': (req, res) => { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); res.end(HTML); },
  '/headers': (req, res) => { res.writeHead(200, { 'content-type': 'text/plain' }); res.end(JSON.stringify(req.headers)); },
  '/to-ok': (req, res) => { res.writeHead(301, { location: '/ok' }); res.end(); },
  '/to-private': (req, res) => { res.writeHead(302, { location: 'http://private.test/secret' }); res.end(); },
  '/to-metadata': (req, res) => { res.writeHead(302, { location: 'http://meta.test/latest/meta-data/' }); res.end(); },
  '/to-literal': (req, res) => { res.writeHead(302, { location: 'http://127.0.0.1/' }); res.end(); },
  '/to-ftp': (req, res) => { res.writeHead(302, { location: 'ftp://site.test/' }); res.end(); },
  '/loop': (req, res) => { res.writeHead(302, { location: '/loop' }); res.end(); },
  '/r1': (req, res) => { res.writeHead(302, { location: '/r2' }); res.end(); },
  '/r2': (req, res) => { res.writeHead(302, { location: '/r3' }); res.end(); },
  '/r3': (req, res) => { res.writeHead(302, { location: '/ok' }); res.end(); },
  '/missing': (req, res) => { res.writeHead(404, { 'content-type': 'text/html' }); res.end('nope'); },
  '/slow-headers': () => {},
  '/slow-body': (req, res) => { res.writeHead(200, { 'content-type': 'text/html' }); res.write('<p>start'); },
  '/big': (req, res) => {
    res.writeHead(200, { 'content-type': 'text/html' });
    const chunk = Buffer.alloc(64 * 1024, 'a');
    let sent = 0;
    const pump = () => {
      while (sent < BIG) { sent += chunk.length; if (!res.write(chunk)) return res.once('drain', pump); }
      res.end();
    };
    pump();
  },
  '/gzip': (req, res) => {
    res.writeHead(200, { 'content-type': 'text/html', 'content-encoding': 'gzip' });
    res.end(zlib.gzipSync(HTML.repeat(100)));
  },
  '/bomb': (req, res) => {
    res.writeHead(200, { 'content-type': 'text/html', 'content-encoding': 'br' });
    res.end(zlib.brotliCompressSync(Buffer.alloc(50 * 1024 * 1024, ' ')));
  },
  '/pdf': (req, res) => { res.writeHead(200, { 'content-type': 'application/pdf' }); res.end('%PDF-1.4'); },
  '/latin1': (req, res) => { res.writeHead(200, { 'content-type': 'text/html; charset=iso-8859-1' }); res.end(Buffer.from([0x43, 0x61, 0x66, 0xe9])); },
  '/feed': (req, res) => { res.writeHead(200, { 'content-type': 'application/rss+xml' }); res.end('<rss><channel><title>T</title></channel></rss>'); },
};

before(async () => {
  server = http.createServer((req, res) => {
    hits.push(`${req.headers.host}${req.url}`);
    (routes[req.url] ?? routes['/missing'])(req, res);
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  port = server.address().port;
});
after(() => { server.closeAllConnections(); server.close(); });

const deps = (extra = {}) => ({
  resolve: async (host) => {
    if (!HOSTS[host]) throw Object.assign(new Error('nx'), { code: 'ENOTFOUND' });
    return [{ address: HOSTS[host], family: 4 }];
  },
  isBlocked: (ip) => (ip === '127.0.0.1' ? false : isBlockedAddress(ip)), // the test server only
  request: (opts, cb) => http.request({ ...opts, protocol: 'http:', port }, cb),
  now: () => Date.UTC(2025, 11, 4, 21, 45, 9),
  ...extra,
});
const rejectsCode = (p, code) => assert.rejects(p, (e) => e.code === code || assert.fail(`got ${e.code}: ${e.message}`));

test('fetches a page and measures its bytes', async () => {
  const r = await safeFetch('http://site.test/ok', deps());
  assert.equal(r.text, HTML);
  assert.equal(r.bytes, Buffer.byteLength(HTML));
  assert.equal(r.truncated, false);
  assert.equal(r.status, 200);
  assert.equal(r.fetchedAt, '2025-12-04T21:45:09.000Z');
});

test('sends a fixed user agent, no cookies or auth', async () => {
  const h = JSON.parse((await safeFetch('http://site.test/headers', deps())).text);
  assert.equal(h['user-agent'], 'Teletext2026/1.0');
  assert.equal(h['accept-encoding'], 'gzip, deflate, br');
  assert.equal(h.cookie, undefined);
  assert.equal(h.authorization, undefined);
});

test('follows up to 3 redirects and reports the final URL', async () => {
  assert.equal((await safeFetch('http://site.test/to-ok', deps())).url, 'http://site.test/ok');
  assert.equal((await safeFetch('http://site.test/r1', deps())).text, HTML);
  await rejectsCode(safeFetch('http://site.test/loop', deps()), 'upstream_status');
});

test('redirect to a private address is blocked before connecting', async () => {
  hits.length = 0;
  await rejectsCode(safeFetch('http://site.test/to-private', deps()), 'blocked_host');
  await rejectsCode(safeFetch('http://site.test/to-metadata', deps()), 'blocked_host');
  await rejectsCode(safeFetch('http://site.test/to-literal', deps()), 'blocked_host');
  await rejectsCode(safeFetch('http://site.test/to-ftp', deps()), 'bad_url');
  assert.deepEqual(hits.filter((h) => !h.startsWith('site.test')), [], 'no request reached a blocked host');
});

test('a public name that resolves to loopback is refused by the default guard', async () => {
  await rejectsCode(safeFetch('http://site.test/ok', deps({ isBlocked: isBlockedAddress })), 'blocked_host');
  await rejectsCode(safeFetch('http://127.0.0.1/'), 'blocked_host');
  await rejectsCode(safeFetch('http://[::1]/'), 'blocked_host');
});

test('unknown host gives dns_failed, non-2xx gives upstream_status', async () => {
  await rejectsCode(safeFetch('http://nowhere.test/', deps()), 'dns_failed');
  await rejectsCode(safeFetch('http://site.test/missing', deps()), 'upstream_status');
});

test('slow server times out', async () => {
  const t = Date.now();
  await rejectsCode(safeFetch('http://site.test/slow-headers', deps({ timeoutMs: 300 })), 'timeout');
  await rejectsCode(safeFetch('http://site.test/slow-body', deps({ timeoutMs: 300 })), 'timeout');
  assert.ok(Date.now() - t < 2000);
});

test('oversized body stops at 3 MB and sets truncated', async () => {
  const r = await safeFetch('http://site.test/big', deps());
  assert.equal(MAX_BYTES, 3145728);
  assert.equal(r.bytes, 3145728);
  assert.equal(r.truncated, true);
  assert.equal(r.text.length, 3145728);
});

test('gzip body is measured after decoding; a brotli bomb stops at the cap', async () => {
  const r = await safeFetch('http://site.test/gzip', deps());
  assert.equal(r.text, HTML.repeat(100));
  assert.equal(r.bytes, Buffer.byteLength(HTML) * 100);
  const b = await safeFetch('http://site.test/bomb', deps());
  assert.equal(b.bytes, 3145728);
  assert.equal(b.truncated, true);
});

test('unsupported type is refused; feeds are accepted', async () => {
  await rejectsCode(safeFetch('http://site.test/pdf', deps()), 'unsupported_type');
  assert.equal((await safeFetch('http://site.test/feed', deps())).contentType, 'application/rss+xml');
});

test('charset from Content-Type, meta or XML declaration', async () => {
  assert.equal((await safeFetch('http://site.test/latin1', deps())).text, 'Caf\u00e9');
  assert.equal(decodeText(Buffer.from([0x3c, 0x6d, 0x65, 0x74, 0x61, 0x20, ...Buffer.from('charset="windows-1252">'), 0x93, 0x94]), ''), '<meta charset="windows-1252">\u201c\u201d');
  assert.equal(decodeText(Buffer.from('<?xml version="1.0" encoding="ISO-8859-1"?>\xe9', 'latin1'), 'text/xml'), '<?xml version="1.0" encoding="ISO-8859-1"?>\u00e9');
  assert.equal(decodeText(Buffer.from('\u00e9'), 'text/html; charset=bogus-label'), '\u00e9');
});
