// URL validation and SSRF address guard. Pure: no network.
import { isIP } from 'node:net';

/** Error carrying one of the `error.code` values from the design's error table. */
export class FetchError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'FetchError';
    this.code = code;
  }
}

// [base, prefix length] in the address's own family.
const V4_BLOCKED = [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8],
  ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.168.0.0', 16],
  ['198.18.0.0', 15], ['224.0.0.0', 4], ['240.0.0.0', 4],
];
const V6_BLOCKED = [['::', 128], ['::1', 128], ['fc00::', 7], ['fe80::', 10], ['ff00::', 8]];
// IPv6 prefixes whose low 32 bits carry an IPv4 address: mapped (design), plus
// IPv4-compatible, NAT64 and 6to4 (bits 80-111), checked as defence in depth.
const V6_EMBEDS_V4 = [['::ffff:0:0', 96, 0n], ['::', 96, 0n], ['64:ff9b::', 96, 0n], ['2002::', 16, 80n]];

function v4ToInt(ip) {
  return ip.split('.').reduce((n, part) => n * 256 + Number(part), 0);
}

function v6ToBigInt(ip) {
  let s = ip;
  const dotted = s.match(/(\d+\.\d+\.\d+\.\d+)$/);
  if (dotted) {
    const n = v4ToInt(dotted[1]);
    s = s.slice(0, -dotted[1].length) + `${(n >>> 16).toString(16)}:${(n & 0xffff).toString(16)}`;
  }
  const [head, tail] = s.includes('::') ? s.split('::') : [s, null];
  const h = head ? head.split(':') : [];
  const t = tail ? tail.split(':') : [];
  const groups = tail === null ? h : [...h, ...Array(8 - h.length - t.length).fill('0'), ...t];
  return groups.reduce((n, g) => (n << 16n) | BigInt(parseInt(g, 16)), 0n);
}

const inV4 = (n, [base, len]) => len === 0 || (n >>> (32 - len)) === (v4ToInt(base) >>> (32 - len));
const inV6 = (n, base, len) => (n >> BigInt(128 - len)) === (v6ToBigInt(base) >> BigInt(128 - len));

/** True when an IP address (v4, v6 or IPv4-mapped v6) is in a blocked range, or is not an IP at all. */
export function isBlockedAddress(ip) {
  const addr = String(ip ?? '').replace(/^\[|\]$/g, '').replace(/%.*$/, '');
  const family = isIP(addr);
  if (family === 4) return V4_BLOCKED.some((r) => inV4(v4ToInt(addr), r));
  if (family !== 6) return true; // fail closed
  const n = v6ToBigInt(addr.toLowerCase());
  if (V6_BLOCKED.some(([base, len]) => inV6(n, base, len))) return true;
  for (const [base, len, shift] of V6_EMBEDS_V4) {
    if (inV6(n, base, len)) {
      const v4 = Number((n >> shift) & 0xffffffffn);
      if (V4_BLOCKED.some((r) => inV4(v4, r))) return true;
    }
  }
  return false;
}

const BLOCKED_NAME = /(^|\.)(localhost|local|internal)$/;

/**
 * Validate a target URL string. Returns a URL object or throws FetchError:
 * `bad_url` (unparseable, not http(s), credentials, port not 80/443) or
 * `blocked_host` (blocked name, or an IP literal in a blocked range).
 */
export function parseTarget(url) {
  let u;
  try {
    u = new URL(String(url ?? '').trim());
  } catch {
    throw new FetchError('bad_url', 'That is not a valid web address.');
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new FetchError('bad_url', 'Only http and https addresses are supported.');
  if (u.username || u.password) throw new FetchError('bad_url', 'Addresses with a user name or password are not supported.');
  if (u.port && u.port !== '80' && u.port !== '443') throw new FetchError('bad_url', 'Only ports 80 and 443 are supported.');
  const host = u.hostname.replace(/^\[|\]$/g, '').replace(/\.$/, '').toLowerCase();
  if (!host) throw new FetchError('bad_url', 'The address has no host.');
  if (BLOCKED_NAME.test(host)) throw new FetchError('blocked_host', 'That host is private and cannot be fetched.');
  if (isIP(host) && isBlockedAddress(host)) throw new FetchError('blocked_host', 'That host is private and cannot be fetched.');
  return u;
}
