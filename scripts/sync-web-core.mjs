#!/usr/bin/env node
// Copy the pure core modules the browser needs into web/core/, byte for byte.
// The site is published from web/, so it cannot import ../core at runtime.
// test/web-core.test.mjs fails if the copies drift from /core.
import { copyFile, mkdir } from 'node:fs/promises';

export const WEB_CORE = ['attributes.mjs', 'encode.mjs'];

const root = new URL('../', import.meta.url);
await mkdir(new URL('web/core/', root), { recursive: true });
for (const f of WEB_CORE) await copyFile(new URL(`core/${f}`, root), new URL(`web/core/${f}`, root));
console.log(`Copied ${WEB_CORE.join(', ')} to web/core/`);
