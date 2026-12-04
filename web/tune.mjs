// Tune-in: send a pasted address to the compile function and hand the deck to the app.
// tuneMessage, checkAddress and compileUrl are pure or take an injected fetch; tested under node.

export const ENDPOINT = '/.netlify/functions/compile';
export const CLIENT_TIMEOUT_MS = 20000; // the function gives up at 8 s upstream; this covers a slow connection too

export const TUNE_MESSAGES = Object.freeze({
  empty: 'Paste a web address first.',
  bad_url: 'That is not a web address this can fetch. Use an http or https address.',
  blocked_host: 'That address is on a private or local network, so it cannot be fetched.',
  dns_failed: 'The site name could not be found. Check the address.',
  upstream_status: 'The site did not send the page. It may be down or refusing requests.',
  unsupported_type: 'That address is not a web page or a feed.',
  timeout: 'The site took too long to answer.',
  offline: 'No connection. The pages already loaded are still here.',
  unavailable: 'The compiler is not available right now. The pages already loaded are still here.',
  bad_deck: 'The compiled pages could not be read.',
  internal: 'Something went wrong while compiling that page. Try again.',
});

/** Plain message for an error code; unknown codes get the generic one. */
export function tuneMessage(code) {
  return TUNE_MESSAGES[code] ?? TUNE_MESSAGES.internal;
}

/** Trim the input and add https:// when no scheme was typed. Returns {url} or {code}. */
export function checkAddress(value) {
  const v = String(value ?? '').trim();
  if (!v) return { code: 'empty' };
  const withScheme = /^[a-z][a-z0-9+.-]*:/i.test(v) ? v : `https://${v}`;
  let u;
  try { u = new URL(withScheme); } catch { return { code: 'bad_url' }; }
  if ((u.protocol !== 'http:' && u.protocol !== 'https:') || !u.hostname) return { code: 'bad_url' };
  return { url: u.href };
}

class TuneError extends Error {
  constructor(code) { super(code); this.code = code; }
}

/** Call the function. Resolves to the deck JSON or throws an error with a `code` from TUNE_MESSAGES. */
export async function compileUrl(url, { fetch = globalThis.fetch, timeoutMs = CLIENT_TIMEOUT_MS } = {}) {
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), timeoutMs);
  let res;
  try {
    res = await fetch(`${ENDPOINT}?url=${encodeURIComponent(url)}`, { signal: ac.signal, headers: { accept: 'application/json' } });
  } catch {
    throw new TuneError(ac.signal.aborted ? 'timeout' : 'offline');
  } finally {
    clearTimeout(timer);
  }
  let body = null;
  if ((res.headers.get('content-type') ?? '').includes('application/json')) {
    try { body = await res.json(); } catch { body = null; }
  }
  if (!res.ok) throw new TuneError(body?.error?.code ?? 'unavailable');
  if (!body || !Array.isArray(body.pages)) throw new TuneError('bad_deck');
  return body;
}

/** Success message from the deck itself: the host, as plain text, and the measured story count. */
export function tunedMessage(deck, url) {
  let host = url;
  try { host = new URL(deck.source?.url ?? url).hostname; } catch { /* keep the typed address */ }
  const stories = deck.pages.filter((p) => p.kind === 'story' && p.sub === 1).length;
  return `Tuned in to ${host}: ${stories} ${stories === 1 ? 'story' : 'stories'}. Showing page 100.`;
}

/** Wire the form. Only one request at a time; the current deck stays on any failure. */
export function setupTuneIn({ form, input, button, onStart, onDeck, onFail, fetch = globalThis.fetch.bind(globalThis) }) {
  let busy = false;
  const label = button.textContent;
  const setBusy = (on) => {
    busy = on;
    button.setAttribute('aria-busy', String(on));
    button.textContent = on ? 'Tuning in' : label;
  };
  input.addEventListener('input', () => input.removeAttribute('aria-invalid'));
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (busy) return;
    const checked = checkAddress(input.value);
    if (checked.code) {
      input.setAttribute('aria-invalid', 'true');
      onFail(tuneMessage(checked.code));
      return;
    }
    input.value = checked.url;
    setBusy(true);
    onStart();
    try {
      const deck = await compileUrl(checked.url, { fetch });
      try { onDeck(deck, tunedMessage(deck, checked.url)); } catch { throw new TuneError('bad_deck'); }
    } catch (err) {
      onFail(tuneMessage(err.code));
    } finally {
      setBusy(false);
    }
  });
}
