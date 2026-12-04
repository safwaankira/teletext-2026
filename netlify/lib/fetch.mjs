// Guarded fetch shared by the function and the CLI: SSRF-safe lookup, manual
// redirects, overall deadline, size cap after content decoding, charset detection.
import http from 'node:http';
import https from 'node:https';
import zlib from 'node:zlib';
import { lookup as dnsLookup } from 'node:dns/promises';
import { FetchError, parseTarget, isBlockedAddress } from './guard.mjs';

export const MAX_BYTES = 3 * 1024 * 1024; // 3,145,728
export const TIMEOUT_MS = 8000;
export const MAX_REDIRECTS = 3;

const HEADERS = {
  'user-agent': 'Teletext2026/1.0',
  accept: 'text/html,application/xhtml+xml,application/rss+xml,application/atom+xml,application/xml;q=0.9,text/*;q=0.5',
  'accept-encoding': 'gzip, deflate, br',
};
const ALLOWED_TYPES = new Set([
  'text/html', 'application/xhtml+xml', 'application/rss+xml', 'application/atom+xml',
  'application/rdf+xml', 'application/xml', 'text/xml', 'text/plain',
]);

const defaultResolve = (host) => dnsLookup(host, { all: true, verbatim: true });
const defaultRequest = (opts, cb) => (opts.protocol === 'https:' ? https : http).request(opts, cb);

/** A net `lookup` that resolves every address and refuses the connection if any is blocked. */
export function guardedLookup(resolve, isBlocked) {
  return (hostname, options, cb) => {
    if (typeof options === 'function') { cb = options; options = {}; }
    Promise.resolve().then(() => resolve(hostname)).then((addrs) => {
      if (!addrs?.length) throw Object.assign(new Error('no addresses'), { code: 'ENOTFOUND' });
      if (addrs.some((a) => isBlocked(a.address))) {
        cb(new FetchError('blocked_host', 'That host is private and cannot be fetched.'));
      } else if (options.all) {
        cb(null, addrs);
      } else {
        cb(null, addrs[0].address, addrs[0].family);
      }
    }).catch(() => cb(new FetchError('dns_failed', 'The site name could not be found.')));
  };
}

function open(target, request, lookup, signal) {
  return new Promise((resolve, reject) => {
    const req = request({
      protocol: target.protocol,
      hostname: target.hostname.replace(/^\[|\]$/g, ''),
      port: Number(target.port) || (target.protocol === 'https:' ? 443 : 80),
      path: target.pathname + target.search,
      method: 'GET',
      headers: HEADERS,
      lookup,
      signal,
      agent: false,
    }, resolve);
    req.on('error', reject);
    req.end();
  });
}

function decoderFor(encoding) {
  const enc = String(encoding ?? 'identity').trim().toLowerCase();
  if (enc === '' || enc === 'identity') return null;
  if (enc === 'gzip' || enc === 'x-gzip') return zlib.createGunzip();
  if (enc === 'deflate') return zlib.createInflate();
  if (enc === 'br') return zlib.createBrotliDecompress();
  throw new FetchError('upstream_status', `The site used an unsupported content encoding (${enc}).`);
}

async function readBody(res, maxBytes, signal) {
  const decoder = decoderFor(res.headers['content-encoding']);
  const stream = decoder ? res.pipe(decoder) : res;
  const onAbort = () => { res.destroy(); decoder?.destroy(new Error('aborted')); };
  signal.addEventListener('abort', onAbort, { once: true });
  const chunks = [];
  let bytes = 0;
  let truncated = false;
  try {
    for await (const chunk of stream) {
      if (bytes + chunk.length > maxBytes) {
        chunks.push(chunk.subarray(0, maxBytes - bytes));
        bytes = maxBytes;
        truncated = true;
        break;
      }
      chunks.push(chunk);
      bytes += chunk.length;
    }
  } finally {
    signal.removeEventListener('abort', onAbort);
    res.destroy();
    decoder?.destroy();
  }
  return { body: Buffer.concat(chunks, bytes), bytes, truncated };
}

/** Charset from Content-Type, else <meta charset> or the XML declaration in the first 1 KB, else UTF-8. */
export function decodeText(body, contentType) {
  const head = body.subarray(0, 1024).toString('latin1');
  const label = /charset\s*=\s*"?([^";\s]+)/i.exec(contentType ?? '')?.[1]
    ?? /<meta[^>]+charset\s*=\s*["']?([\w.:-]+)/i.exec(head)?.[1]
    ?? /<\?xml[^>]+encoding\s*=\s*["']([\w.:-]+)/i.exec(head)?.[1]
    ?? 'utf-8';
  let td;
  try { td = new TextDecoder(label, { fatal: false }); } catch { td = new TextDecoder('utf-8'); }
  return td.decode(body);
}

const isNetworkError = (e) => typeof e?.code === 'string' && /^(E[A-Z]+|ERR_|Z_|UND_ERR|CERT_|DEPTH_|UNABLE_)/.test(e.code);

/**
 * Fetch a public URL. Resolves {url, requestedUrl, status, contentType, text, bytes, truncated, fetchedAt}
 * where `bytes` counts the document body read after content decoding. Rejects with FetchError.
 * `deps` (tests): resolve(host) -> [{address, family}], isBlocked(ip), request(opts, cb), timeoutMs, maxBytes, now().
 */
export async function safeFetch(url, deps = {}) {
  const {
    resolve = defaultResolve, isBlocked = isBlockedAddress, request = defaultRequest,
    timeoutMs = TIMEOUT_MS, maxBytes = MAX_BYTES, now = Date.now,
  } = deps;
  const lookup = guardedLookup(resolve, isBlocked);
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), timeoutMs);
  try {
    let target = parseTarget(url);
    for (let hops = 0; ; hops++) {
      const res = await open(target, request, lookup, ac.signal);
      const status = res.statusCode;
      if (status >= 300 && status < 400 && res.headers.location) {
        res.destroy();
        if (hops >= MAX_REDIRECTS) throw new FetchError('upstream_status', `The site redirected more than ${MAX_REDIRECTS} times.`);
        let next;
        try { next = new URL(res.headers.location, target); } catch {
          throw new FetchError('upstream_status', 'The site sent a broken redirect.');
        }
        target = parseTarget(next.href);
        continue;
      }
      if (status < 200 || status >= 300) {
        res.destroy();
        throw new FetchError('upstream_status', `The site answered with status ${status}.`);
      }
      const contentType = String(res.headers['content-type'] ?? '');
      const type = contentType.split(';')[0].trim().toLowerCase();
      if (type && !ALLOWED_TYPES.has(type)) {
        res.destroy();
        throw new FetchError('unsupported_type', `That address returns ${type}, not a web page or feed.`);
      }
      const { body, bytes, truncated } = await readBody(res, maxBytes, ac.signal);
      return {
        url: target.href, requestedUrl: String(url).trim(), status, contentType,
        text: decodeText(body, contentType), bytes, truncated, fetchedAt: new Date(now()).toISOString(),
      };
    }
  } catch (e) {
    if (ac.signal.aborted) throw new FetchError('timeout', `The site did not answer within ${timeoutMs / 1000} seconds.`);
    if (e instanceof FetchError) throw e;
    if (isNetworkError(e)) throw new FetchError('upstream_status', 'The site could not be reached.');
    throw e;
  } finally {
    clearTimeout(timer);
  }
}
