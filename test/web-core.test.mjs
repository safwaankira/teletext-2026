import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';

const root = new URL('../', import.meta.url);

test('web/core holds exact copies of the core modules (run npm run sync:web after changing them)', async () => {
  const files = (await readdir(new URL('web/core/', root))).sort();
  assert.deepEqual(files, ['attributes.mjs', 'encode.mjs']);
  for (const f of files) {
    const [a, b] = await Promise.all([readFile(new URL(`core/${f}`, root)), readFile(new URL(`web/core/${f}`, root))]);
    assert.ok(a.equals(b), `web/core/${f} differs from core/${f}`);
  }
});

test('the copied modules import nothing, so they load in the browser as they are', async () => {
  for (const f of ['attributes.mjs', 'encode.mjs']) {
    assert.doesNotMatch(await readFile(new URL(`web/core/${f}`, root), 'utf8'), /^\s*import\b/m, f);
  }
});
