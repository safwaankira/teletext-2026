#!/usr/bin/env node
// Teletext 2026 CLI: compile a URL and print its pages in ANSI colour, or write a deck file.
import { pathToFileURL } from 'node:url';
import { compile } from '../core/index.mjs';
import { decodeFrame } from '../core/encode.mjs';
import { safeFetch } from '../netlify/lib/fetch.mjs';
import { parseArgs, UsageError, USAGE } from './args.mjs';
import { renderFrame, statusLine } from './ansi.mjs';
import { buildDeckFromUrls, writeDeck, deckSummary } from './deck.mjs';
import { readFile } from 'node:fs/promises';
import { parseSiteList, runBench, writeBench } from './bench.mjs';

const sourceOf = (page) => ({
  url: page.url, text: page.text, contentType: page.contentType,
  bytes: page.bytes, truncated: page.truncated, fetchedAt: page.fetchedAt,
});

async function printMode(opts, { fetch, now, out }) {
  const deck = compile([sourceOf(await fetch(opts.url))], { now: now() });
  const pages = opts.all ? deck.pages : deck.pages.filter((p) => p.num === opts.page);
  if (!pages.length) throw new UsageError(`page ${opts.page} does not exist in this deck`);
  for (const p of pages) {
    out(renderFrame(decodeFrame(p.rows), opts));
    out(statusLine(p, deck.source));
    out('');
  }
}

async function deckMode(opts, { fetch, now, out, err, write }) {
  const { deck, failures } = await buildDeckFromUrls(opts.urls, { fetch, now: now(), max: opts.max, labels: opts.labels });
  for (const f of failures) err(`teletext: skipped ${f.url}: ${f.code}: ${f.message}`);
  const bytes = await write(opts.out, deck);
  for (const line of deckSummary(opts.out, deck, bytes)) out(line);
}

async function benchMode(opts, { fetch, now, out, err, read, writeResults, benchDir }) {
  const urls = parseSiteList(await read(opts.file));
  if (!urls.length) throw new UsageError(`${opts.file} lists no URLs`);
  const results = await runBench(urls, { fetch, now, nodeVersion: process.version });
  for (const f of results.failures) err(`teletext: failed ${f.url}: ${f.code}: ${f.message}`);
  await writeResults(benchDir, results);
  for (const x of results.sites) out(`${x.url}: ${x.sourceBytes} source bytes, ${x.teletextBytes} Teletext bytes, ratio ${x.ratio ?? 'n/a (no readable story)'}`);
  out(`Wrote ${benchDir}/results.json and ${benchDir}/README.md: ${results.sites.length} measured, ${results.failures.length} failed`);
}

/**
 * Run the CLI. Returns the exit code. `io` (tests): fetch(url), now(), out(line), err(line), env, write(path, deck),
 * read(path) -> text, writeResults(dir, results), benchDir.
 */
export async function run(argv, io = {}) {
  const {
    fetch = (u) => safeFetch(u), now = Date.now, env = process.env,
    out = (l) => process.stdout.write(l + '\n'), err = (l) => process.stderr.write(l + '\n'),
    write = writeDeck, read = (p) => readFile(p, 'utf8'), writeResults = writeBench, benchDir = 'bench',
  } = io;
  let opts;
  try {
    opts = parseArgs(argv);
  } catch (e) {
    if (!(e instanceof UsageError)) throw e;
    err(`teletext: ${e.message}\n\n${USAGE}`);
    return 2;
  }
  if (opts.mode === 'help') { out(USAGE); return 0; }
  if (env.NO_COLOR) opts.color = false;
  try {
    if (opts.mode === 'deck') await deckMode(opts, { fetch, now, out, err, write });
    else if (opts.mode === 'bench') await benchMode(opts, { fetch, now, out, err, read, writeResults, benchDir });
    else await printMode(opts, { fetch, now, out });
    return 0;
  } catch (e) {
    err(`teletext: ${e.code ? `${e.code}: ` : ''}${e.message}`);
    return 1;
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  process.exitCode = await run(process.argv.slice(2));
}
