#!/usr/bin/env node
// Measures what a first visit to the site transfers: every file page 100 needs, requested
// with `Accept-Encoding: br, gzip` as a browser would, counting the bytes on the wire
// (compressed bodies) and the response headers. Optional: a Tune-in URL to measure the
// compile function's response the same way.
//   node scripts/first-visit-bytes.mjs [SITE] [--tune URL]
import https from 'node:https';

const FILES = ['', 'style.css', 'app.mjs', 'render.mjs', 'nav.mjs', 'tune.mjs',
  'core/attributes.mjs', 'core/encode.mjs', 'decks/default.json'];

function measure(url) {
  return new Promise((resolve, reject) => {
    https.get(url, { headers: { 'accept-encoding': 'br, gzip' } }, (res) => {
      let body = 0;
      const headers = res.rawHeaders.reduce((n, h) => n + Buffer.byteLength(h) + 2, 0) + 4;
      res.on('data', (c) => { body += c.length; });
      res.on('end', () => resolve({ status: res.statusCode, body, headers }));
    }).on('error', reject);
  });
}

const args = process.argv.slice(2);
const t = args.indexOf('--tune');
const tune = t >= 0 ? args.splice(t, 2)[1] : null;
const site = (args[0] || 'https://teletext-2026.netlify.app').replace(/\/$/, '');

let body = 0, headers = 0;
for (const f of FILES) {
  const r = await measure(`${site}/${f}`);
  console.log(`${r.status} ${String(r.body).padStart(7)} body ${String(r.headers).padStart(5)} headers  /${f}`);
  body += r.body; headers += r.headers;
}
console.log(`first visit: ${body} body bytes + ${headers} header bytes (approximate, HTTP/1.1 framing)`);
if (tune) {
  const r = await measure(`${site}/.netlify/functions/compile?url=${encodeURIComponent(tune)}`);
  console.log(`tune-in ${r.status}: ${r.body} body bytes + ${r.headers} header bytes`);
}
