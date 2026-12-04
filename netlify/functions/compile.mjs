// Netlify Function (v2): GET /.netlify/functions/compile?url=...
// Fetches a public page or feed through the SSRF guard and returns Deck JSON.
// Stores nothing personal; logs only the status code and duration, never the URL.
// Successful responses are public for 5 minutes (max-age=300), so browsers and the CDN may cache them.
import { compile } from '../../core/index.mjs';
import { safeFetch } from '../lib/fetch.mjs';
import { FetchError } from '../lib/guard.mjs';

export { parseTarget, isBlockedAddress, FetchError } from '../lib/guard.mjs';
export { safeFetch } from '../lib/fetch.mjs';

export const STATUS = {
  bad_url: 400, blocked_host: 403, unsupported_type: 415,
  dns_failed: 502, upstream_status: 502, timeout: 504, internal: 500, method_not_allowed: 405,
};
const MAX_URL_LENGTH = 2048;

function json(status, body, cache) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': cache },
  });
}

const failure = (code, message) => json(STATUS[code], { error: { code, message } }, 'no-store');

/** Build the handler. `deps` (tests): fetch(url) like safeFetch, now(), log(line). */
export function createHandler({ fetch = (u) => safeFetch(u), now = Date.now, log = console.log } = {}) {
  return async (req) => {
    const started = now();
    let res;
    try {
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        res = failure('method_not_allowed', 'Use GET.');
      } else {
        const url = new URL(req.url).searchParams.get('url');
        if (!url || url.length > MAX_URL_LENGTH) throw new FetchError('bad_url', 'Add a web address with ?url=.');
        const page = await fetch(url);
        const deck = compile([{
          url: page.url, text: page.text, contentType: page.contentType,
          bytes: page.bytes, truncated: page.truncated, fetchedAt: page.fetchedAt,
        }], { now: now() });
        res = json(200, deck, 'public, max-age=300');
      }
    } catch (e) {
      res = e instanceof FetchError && STATUS[e.code]
        ? failure(e.code, e.message)
        : failure('internal', 'Something went wrong while compiling that page.');
    }
    log(`compile ${res.status} ${now() - started}ms`);
    return res;
  };
}

export default createHandler();
