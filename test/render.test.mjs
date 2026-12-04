import { test } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { compile } from '../core/index.mjs';
import { decodeFrame } from '../core/encode.mjs';
import {
  frameView, withClock, withOverlay, rowText, fastextLabels, pageHeading, sextants, renderGrid,
} from '../web/render.mjs';
import { anyFrame } from './arbitraries.mjs';

const NOW = Date.UTC(2025, 11, 4, 21, 45, 9);
const RSS = `<?xml version="1.0"?><rss version="2.0"><channel><title>A news site</title>
<item><title>Bridge opens after six years</title><description>${'The new bridge opened today. '.repeat(60)}</description><link>https://news.example.org/1</link></item>
<item><title>Markets steady</title><description>Prices held firm.</description><link>https://news.example.org/2</link></item>
</channel></rss>`;
const deck = compile([{ url: 'https://news.example.org/rss', text: RSS }], { now: NOW });
const pageOf = (num, sub = 1) => deck.pages.find((p) => p.num === num && p.sub === sub);
const frameOf = (num, sub = 1) => decodeFrame(pageOf(num, sub).rows);

// Minimal DOM stand-in: enough for createElement, append, attributes and text.
class El {
  constructor(tag, doc) { this.tag = tag; this.ownerDocument = doc; this.children = []; this.attrs = {}; this.dataset = {}; this.className = ''; }
  append(...nodes) { this.children.push(...nodes); }
  replaceChildren(...nodes) { this.children = nodes; }
  replaceWith(el) { const p = this.parent; p.children[p.children.indexOf(this)] = el; }
  setAttribute(k, v) { this.attrs[k] = String(v); }
  get firstChild() { const c = this.children[0]; if (c) c.parent = this; return c ?? null; }
  set textContent(v) { this.children = [String(v)]; }
  get textContent() { return this.children.map((c) => (typeof c === 'string' ? c : c.textContent)).join(''); }
  all(pred, out = []) { for (const c of this.children) if (c instanceof El) { if (pred(c)) out.push(c); c.all(pred, out); } return out; }
}
const fakeDoc = () => { const doc = { createElement: (t) => new El(t, doc) }; return doc; };

test('frameView leaves out the row under a double-height row', () => {
  const view = frameView(frameOf(101));
  assert.equal(view.length, 23);
  assert.deepEqual(view.slice(0, 3).map((v) => [v.r, v.double]), [[0, false], [1, true], [3, false]]);
});

test('withClock puts the local date and time in cols 21-39 and keeps everything else', () => {
  const row = frameOf(100)[0];
  const d = new Date(2026, 0, 2, 7, 8, 9); // local time
  const out = withClock(row, d);
  assert.equal(out.length, 40);
  assert.equal(out.slice(0, 21), row.slice(0, 21));
  assert.equal(out[31], row[31]);
  const days = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  assert.equal(out.slice(21, 31), `${days[d.getDay()]} 02 Jan`);
  assert.equal(out.slice(32), '07:08/09');
});

test('withOverlay shows typed digits in cols 1-4 and the ticking counter after the service name', () => {
  const row = frameOf(100)[0];
  assert.equal(withOverlay(row, null), row);
  const typing = withOverlay(row, { page: 'P1', counter: null });
  assert.equal(typing.slice(1, 5), 'P1  ');
  assert.equal(typing.slice(5), row.slice(5));
  const search = withOverlay(row, { page: 'P345', counter: 123 });
  assert.equal(search.length, 40);
  assert.equal(search.slice(1, 5), 'P345');
  assert.equal(search.slice(6, 19), 'TELETEXT 123 ');
  assert.equal(search.slice(19), row.slice(19));
});

test('Property: withClock and withOverlay keep any frame row at 40 cells', () => {
  fc.assert(fc.property(anyFrame, fc.date({ noInvalidDate: true }), fc.integer({ min: 100, max: 899 }), (f, d, n) => {
    assert.equal(withClock(f[0], d).length, 40);
    assert.equal(withOverlay(f[0], { page: `P${n}`, counter: n }).length, 40);
  }), { numRuns: 200 });
});

test('fastextLabels, rowText and pageHeading read the frame', () => {
  assert.deepEqual(fastextLabels(frameOf(100)), ['Index', 'Next', 'Prev', 'Sources']);
  assert.deepEqual(fastextLabels(frameOf(101)), ['Index', 'Next', 'Prev', 'Link']);
  assert.equal(rowText(frameOf(100)[1]), 'A news site', 'mosaic band left out');
  const p = pageOf(101, 2);
  assert.ok(p.of > 1, 'story 1 has subpages');
  assert.equal(pageHeading(p, frameOf(101, 2)), `Page 101, subpage 2 of ${p.of}: A news site`);
  assert.equal(pageHeading(pageOf(102), frameOf(102)), 'Page 102: A news site');
});

test('sextants: bits 0-4 and 6 map to the six cells', () => {
  assert.deepEqual(sextants(0x20), [false, false, false, false, false, false]);
  assert.deepEqual(sextants(0x21), [true, false, false, false, false, false]);
  assert.deepEqual(sextants(0x60), [false, false, false, false, false, true]);
  assert.deepEqual(sextants(0x7f), [true, true, true, true, true, true]);
});

test('renderGrid: real text in the DOM, mosaics and chrome rows hidden from screen readers', () => {
  const doc = fakeDoc();
  const grid = new El('div', doc);
  const frame = frameOf(100);
  renderGrid(grid, frame);
  const rows = grid.children;
  assert.equal(rows.length, 23);
  assert.deepEqual(rows.map((r) => r.dataset.row).slice(0, 4), ['0', '1', '3', '4']);
  assert.equal(rows[0].attrs['aria-hidden'], 'true');
  assert.equal(rows.at(-1).attrs['aria-hidden'], 'true');
  assert.equal(rows[1].className, 'row dbl');
  assert.equal(rows[2].attrs['aria-hidden'], undefined);
  assert.match(rows[2].textContent, /101 *Bridge opens after six years/);
  // The title row's mosaic band is drawn as 2x3 cells inside an aria-hidden span.
  const mosaics = rows[1].all((e) => e.className.startsWith('m'));
  assert.equal(mosaics.length, 9);
  const hidden = rows[1].all((e) => e.attrs['aria-hidden'] === 'true');
  assert.ok(hidden.length >= 1 && hidden.every((e) => e.all((c) => c.className.startsWith('m')).length > 0));
  assert.ok(mosaics.every((m) => m.children.length === 6));
  // Every run span carries palette classes only.
  for (const span of grid.all((e) => e.tag === 'span' && /^f\d/.test(e.className))) {
    assert.match(span.className, /^f[0-7] b[0-7]( fl)?$/);
  }
});
