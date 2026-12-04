import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { checkClaims, valueAt, main } from '../scripts/claims-check.mjs';
import { benchReadme } from '../cli/bench.mjs';

const results = {
  date: '2026-10-31T12:00:00.000Z', node: 'v22.0.0', note: 'sourceBytes counts the HTML document only, not images, CSS, JS or fonts',
  method: { storiesCounted: 5, ratio: 'sourceBytes / teletextBytes, rounded to one decimal' },
  sites: [
    { url: 'https://a.example/', sourceBytes: 1204553, truncated: false, teletextBytes: 2401, teletextFrames: 6, storiesCounted: 5, storiesTotal: 40, ratio: 501.7 },
    { url: 'https://b.example/', sourceBytes: 300000, truncated: false, teletextBytes: 3000, teletextFrames: 7, storiesCounted: 5, storiesTotal: 9, ratio: 100 },
  ],
  failures: [{ url: 'https://c.example/', code: 'upstream_status', message: 'The site answered with status 403.' }],
  summary: { sitesListed: 3, sitesMeasured: 2, sitesFailed: 1, sitesInSummary: 2, totalSourceBytes: 1504553, totalTeletextBytes: 5401,
    overallRatio: 278.6, medianRatio: 300.9, minRatio: 100, maxRatio: 501.7 },
};
const README = `# Teletext 2026

Every page is under 2 KB; the largest possible frame is 1,943 bytes.

## Benchmark

Median reduction 300.9x <!-- bench:summary.medianRatio --> across 2 sites, range 100x to 501.7x.
One site sent 1,204,553 bytes of HTML; its first 5 stories took 2,401 bytes. Run \`npm run claims\` (see \`1.5 GB\` below).

## Who it is for

A rider with a 1.5 GB daily cap.
`;

test('valueAt reads dotted and indexed paths', () => {
  assert.equal(valueAt(results, 'summary.medianRatio'), 300.9);
  assert.equal(valueAt(results, 'sites[1].ratio'), 100);
  assert.equal(valueAt(results, 'sites[9].ratio'), undefined);
});

test('claims-check passes when README numbers match bench/results.json', () => {
  assert.deepEqual(checkClaims({ readme: README, results, benchReadmeText: benchReadme(results) }), []);
});

test('claims-check fails on a changed number, tagged or untagged', () => {
  const tagged = README.replace('300.9x <!--', '310.0x <!--');
  assert.deepEqual(checkClaims({ readme: tagged, results }), ['README.md:7: 310.0 should be 300.9 (bench:summary.medianRatio)']);
  const untagged = README.replace('1,204,553 bytes', '1,204,554 bytes');
  assert.deepEqual(checkClaims({ readme: untagged, results }), ['README.md:8: 1,204,554 is not a number in bench/results.json']);
  const ratioLine = README.replace('A rider with a 1.5 GB daily cap.', 'A ratio of 12x for a rider.');
  assert.deepEqual(checkClaims({ readme: ratioLine, results }), ['README.md:12: 12 is not a number in bench/results.json']);
  assert.deepEqual(checkClaims({ readme: '## Bench\n5 <!-- bench:summary.nope -->\n', results }),
    ['README.md:2: bench:summary.nope is not a number in bench/results.json']);
  assert.deepEqual(checkClaims({ readme: '## Bench\n9.9x <!-- claims:skip -->\n', results }), []);
});

test('claims-check fails when bench/README.md was edited by hand', () => {
  const edited = benchReadme(results).replace('501.7x', '601.7x');
  assert.equal(checkClaims({ readme: README, results, benchReadmeText: edited }).length, 1);
});

test('main exits 0 on matching files and 1 on a mismatch', async () => {
  const root = await mkdtemp(join(tmpdir(), 'teletext-claims-'));
  try {
    await mkdir(join(root, 'bench'));
    await writeFile(join(root, 'bench', 'results.json'), JSON.stringify(results));
    await writeFile(join(root, 'bench', 'README.md'), benchReadme(results));
    await writeFile(join(root, 'README.md'), README);
    const log = [];
    const io = { root, out: (l) => log.push(l), err: (l) => log.push(l) };
    assert.equal(await main(io), 0, log.join('\n'));
    await writeFile(join(root, 'README.md'), README.replace('501.7x', '502x'));
    assert.equal(await main(io), 1);
    assert.match(log.at(-1), /502 is not a number/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('netlify.toml publishes web, serves netlify/functions and builds the decks', async () => {
  const { readFile } = await import('node:fs/promises');
  const toml = await readFile(new URL('../netlify.toml', import.meta.url), 'utf8');
  assert.match(toml, /^\s*publish\s*=\s*"web"\s*$/m);
  assert.match(toml, /^\s*functions\s*=\s*"netlify\/functions"\s*$/m);
  assert.match(toml, /^\s*command\s*=\s*"npm run build:decks"\s*$/m);
});
