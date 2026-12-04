import { test } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { parseTarget, isBlockedAddress } from '../netlify/functions/compile.mjs';

const RUNS = { numRuns: 200 };

const throwsCode = (fn, code) => assert.throws(fn, (e) => e.code === code, `expected ${code}`);

test('parseTarget accepts public http and https URLs on default ports', () => {
  assert.equal(parseTarget('https://news.example.org/world').href, 'https://news.example.org/world');
  assert.equal(parseTarget('http://news.example.org:80/').href, 'http://news.example.org/');
  assert.equal(parseTarget('https://news.example.org:443/a?b=1').host, 'news.example.org');
  assert.equal(parseTarget('  https://8.8.8.8/  ').hostname, '8.8.8.8');
  assert.equal(parseTarget('https://[2606:4700::1111]/').hostname, '[2606:4700::1111]');
});

test('parseTarget refuses bad URLs with bad_url', () => {
  for (const u of ['', 'not a url', '/relative', 'ftp://example.org/', 'file:///etc/passwd', 'javascript:alert(1)',
    'data:text/html,x', 'gopher://example.org/', 'https://user:pw@example.org/', 'https://user@example.org/',
    'https://example.org:8080/', 'http://example.org:22/', undefined, null]) {
    throwsCode(() => parseTarget(u), 'bad_url');
  }
});

test('parseTarget refuses blocked host names and private IP literals with blocked_host', () => {
  for (const u of ['http://localhost/', 'http://LOCALHOST./', 'http://api.localhost/', 'http://printer.local/',
    'http://db.internal/', 'http://127.0.0.1/', 'http://2130706433/', 'http://0x7f.1/', 'http://10.1.2.3/',
    'http://169.254.169.254/latest/meta-data/', 'http://[::1]/', 'http://[::ffff:127.0.0.1]/', 'http://[fe80::1]/',
    'http://0.0.0.0/', 'http://192.168.1.1:80/']) {
    throwsCode(() => parseTarget(u), 'blocked_host');
  }
});

test('isBlockedAddress: one example inside and just outside each range', () => {
  const blocked = ['0.1.2.3', '10.0.0.1', '100.64.0.1', '100.127.255.255', '127.0.0.1', '169.254.169.254',
    '172.16.0.1', '172.31.255.255', '192.0.0.8', '192.168.0.1', '198.18.0.1', '198.19.255.255', '224.0.0.1',
    '239.255.255.255', '240.0.0.1', '255.255.255.255', '::', '::1', 'fc00::1', 'fdff:ffff::1', 'fe80::1',
    'febf::1', 'ff02::1', '::ffff:10.0.0.1', '::ffff:7f00:1', '::FFFF:169.254.1.1', 'fe80::1%en0', '[::1]',
    '64:ff9b::7f00:1', '2002:7f00:1::', 'not-an-ip', '', undefined];
  const allowed = ['1.1.1.1', '9.255.255.255', '11.0.0.0', '100.63.255.255', '100.128.0.0', '126.255.255.255',
    '128.0.0.0', '169.253.255.255', '172.15.255.255', '172.32.0.0', '192.0.1.0', '192.167.255.255',
    '192.169.0.0', '198.17.255.255', '198.20.0.0', '223.255.255.255', '2606:4700::1111', '2001:4860:4860::8888',
    '::ffff:8.8.8.8', 'fbff::1', 'fec0::1', '64:ff9b::808:808', '2002:808:808::'];
  for (const ip of blocked) assert.equal(isBlockedAddress(ip), true, `${ip} should be blocked`);
  for (const ip of allowed) assert.equal(isBlockedAddress(ip), false, `${ip} should be allowed`);
});

// --- Property 15 generators: addresses drawn from CIDR blocks written out here, not from guard.mjs.
const V4 = [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16],
  ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['224.0.0.0', 4], ['240.0.0.0', 4]];
const V6 = [['::', 128], ['::1', 128], ['fc00::', 7], ['fe80::', 10], ['ff00::', 8]];

const ipv4Str = (n) => [24, 16, 8, 0].map((s) => (n >>> s) & 255).join('.');
const ipv4Base = (s) => s.split('.').reduce((n, p) => n * 256 + Number(p), 0);
const inCidr4 = ([base, len]) =>
  fc.integer({ min: 0, max: 2 ** (32 - len) - 1 }).map((off) => ipv4Str(ipv4Base(base) + off));

const hex16 = fc.integer({ min: 0, max: 0xffff }).map((n) => n.toString(16));
const v6Groups = fc.array(hex16, { minLength: 8, maxLength: 8 });
const v6FromBig = (n) => Array.from({ length: 8 }, (_, i) => ((n >> BigInt(112 - 16 * i)) & 0xffffn).toString(16)).join(':');
const v6Big = (s) => {
  const [h, t = ''] = s.split('::');
  const hs = h ? h.split(':') : [];
  const ts = t ? t.split(':') : [];
  return [...hs, ...Array(8 - hs.length - ts.length).fill('0'), ...ts].reduce((n, g) => (n << 16n) | BigInt(parseInt(g, 16)), 0n);
};
const inCidr6 = ([base, len]) =>
  v6Groups.map((gs) => {
    const rand = gs.reduce((n, g) => (n << 16n) | BigInt(parseInt(g, 16)), 0n);
    const hostMask = len === 128 ? 0n : (1n << BigInt(128 - len)) - 1n;
    return v6FromBig((v6Big(base) & ~hostMask) | (rand & hostMask));
  });

const blockedV4 = fc.oneof(...V4.map(inCidr4));
const blockedAddr = fc.oneof(
  blockedV4,
  fc.oneof(...V6.map(inCidr6)),
  blockedV4.map((ip) => `::ffff:${ip}`),
  blockedV4.map((ip) => { const n = ipv4Base(ip); return `::ffff:${(n >>> 16).toString(16)}:${(n & 0xffff).toString(16)}`; }),
);

// Public IPv4: first octets that no blocked range touches.
const PUBLIC_FIRST = [...Array(224).keys()].filter((o) => ![0, 10, 100, 127, 169, 172, 192, 198].includes(o));
const publicV4 = fc.tuple(fc.constantFrom(...PUBLIC_FIRST), fc.nat(255), fc.nat(255), fc.nat(255)).map((a) => a.join('.'));
// Public IPv6: global unicast 2400::/6 to 2fff::, clear of 2002::/16.
const publicV6 = fc.tuple(fc.integer({ min: 0x2400, max: 0x2fff }), fc.array(hex16, { minLength: 7, maxLength: 7 }))
  .map(([g, rest]) => [g.toString(16), ...rest].join(':'));
const publicAddr = fc.oneof(publicV4, publicV6, publicV4.map((ip) => `::ffff:${ip}`));

const scheme = fc.stringMatching(/^[a-z][a-z0-9+.-]{0,8}$/).filter((s) => s !== 'http' && s !== 'https');

test('Property 15 (Req 5.2): blocked ranges are blocked, public addresses allowed, non-http(s) schemes rejected', () => {
  fc.assert(fc.property(blockedAddr, (ip) => isBlockedAddress(ip) === true), RUNS);
  fc.assert(fc.property(publicAddr, (ip) => isBlockedAddress(ip) === false), RUNS);
  fc.assert(fc.property(fc.webUrl(), scheme, (url, s) => {
    const other = url.replace(/^https?:/, `${s}:`);
    assert.throws(() => parseTarget(other), (e) => e.code === 'bad_url');
  }), RUNS);
  fc.assert(fc.property(fc.webUrl(), (url) => {
    const host = new URL(url).hostname;
    if (/(^|\.)(localhost|local|internal)$/.test(host)) return;
    assert.equal(parseTarget(url).href, new URL(url).href);
  }), RUNS);
});
