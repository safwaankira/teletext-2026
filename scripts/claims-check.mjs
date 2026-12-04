#!/usr/bin/env node
// Checks that README.md numbers about the benchmark match bench/results.json, and that
// bench/README.md is exactly what the bench generator makes from results.json. Exit 1 on mismatch.
//
// Which README numbers are checked:
// - Tagged: a number followed on the same line by <!-- bench:PATH --> (for example
//   `214.9x <!-- bench:summary.medianRatio -->`) must equal the value at PATH in results.json.
// - Untagged, on benchmark lines (under a heading that mentions "bench", or a line that says
//   bench, benchmark or ratio): every number written with a comma or decimal point, or followed
//   by x, times, bytes or %, must equal some number in results.json.
// Inline code is ignored. A line containing <!-- claims:skip --> is not checked.
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { benchReadme } from '../cli/bench.mjs';

const NUM = /(?<![\w.,/-])(\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?)(?![\d]|[.,]\d)/g;
const UNIT = /^\s*(x\b|×|times\b|bytes\b|%)/i;
const TAG = /<!--\s*bench:([\w.[\]]+)\s*-->/g;

const toNumber = (s) => Number(s.replace(/,/g, ''));

/** All numbers anywhere in the results object. */
function numbersIn(v, out = new Set()) {
  if (typeof v === 'number') out.add(v);
  else if (v && typeof v === 'object') for (const x of Object.values(v)) numbersIn(x, out);
  return out;
}

/** Value at a path like `summary.medianRatio` or `sites[2].ratio`; undefined when missing. */
export function valueAt(obj, path) {
  return path.replace(/\[(\d+)\]/g, '.$1').split('.').reduce((o, k) => (o == null ? undefined : o[k]), obj);
}

/** Returns a list of problems (strings). Empty means every checked number matches. */
export function checkClaims({ readme, results, benchReadmeText }) {
  const problems = [];
  if (benchReadmeText !== undefined && benchReadmeText !== benchReadme(results)) {
    problems.push('bench/README.md does not match bench/results.json; rerun the benchmark instead of editing it');
  }
  if (readme === undefined) return problems;
  const known = numbersIn(results);
  let inBench = false;
  readme.split('\n').forEach((raw, i) => {
    const where = `README.md:${i + 1}`;
    const heading = raw.match(/^#{1,6}\s+(.*)/);
    if (heading) inBench = /bench/i.test(heading[1]);
    if (raw.includes('<!-- claims:skip -->')) return;
    const line = raw.replace(/`[^`]*`/g, (m) => ' '.repeat(m.length));

    const tagged = new Set();
    for (const t of line.matchAll(TAG)) {
      const before = [...line.slice(0, t.index).matchAll(NUM)].at(-1);
      const expected = valueAt(results, t[1]);
      if (!before) { problems.push(`${where}: tag bench:${t[1]} has no number before it`); continue; }
      tagged.add(before.index);
      if (typeof expected !== 'number') problems.push(`${where}: bench:${t[1]} is not a number in bench/results.json`);
      else if (toNumber(before[1]) !== expected) problems.push(`${where}: ${before[1]} should be ${expected} (bench:${t[1]})`);
    }
    if (!inBench && !/bench|ratio/i.test(line)) return;
    for (const m of line.replace(TAG, (s) => ' '.repeat(s.length)).matchAll(NUM)) {
      if (tagged.has(m.index)) continue;
      const after = line.slice(m.index + m[1].length);
      if (!/[.,]/.test(m[1]) && !UNIT.test(after)) continue;
      if (!known.has(toNumber(m[1]))) problems.push(`${where}: ${m[1]} is not a number in bench/results.json`);
    }
  });
  return problems;
}

const readOptional = (p) => readFile(p, 'utf8').catch((e) => { if (e.code === 'ENOENT') return undefined; throw e; });

export async function main({ root = '.', out = console.log, err = console.error } = {}) {
  const resultsText = await readOptional(`${root}/bench/results.json`);
  if (resultsText === undefined) { err('claims-check: bench/results.json is missing; run the benchmark first'); return 1; }
  const readme = await readOptional(`${root}/README.md`);
  const problems = checkClaims({
    readme, results: JSON.parse(resultsText), benchReadmeText: (await readOptional(`${root}/bench/README.md`)) ?? '',
  });
  for (const p of problems) err(`claims-check: ${p}`);
  if (!problems.length) out(`claims-check: OK${readme === undefined ? ' (no README.md yet, checked bench/README.md only)' : ''}`);
  return problems.length ? 1 : 0;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  process.exitCode = await main();
}
