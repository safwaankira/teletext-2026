# Tasks: Teletext 2026 core engine and app

Work one task at a time. Run `npm test` after each task. Mark a task `[x]` only when its tests pass and the full suite is green. Property numbers (P1-P15) refer to the Testing strategy in design.md.

## Core engine (`/core`, pure)

- [x] 1. Test setup and colour/attribute model
  - Change the `test` script in `package.json` to `node --test "test/**/*.test.mjs"` (Node 22 rejects a bare directory).
  - Create `test/arbitraries.mjs` with the shared generators listed in design.md (`g0Char`, `g0Word`, `longWord`, `g0Text`, `story`, `doc`, `anyFrame`, `messyText`). `story` and `doc` stay as plain data for now.
  - Create `core/attributes.mjs`: `ATTR` constants, `PALETTE` (hex + luminance), `contrast(a, b)`, `rowRuns(row)` with set-at/set-after semantics for the codes in the attribute table.
  - `test/attributes.test.mjs`: palette contrast values match the design table to 2 decimals; blue on black fails, white on blue passes; `rowRuns` examples for alpha colour, new background, double height, mosaic and hold mosaics.
  - _Requirements: 2.1, 6.5_

- [x] 2. Frame encoding
  - `core/encode.mjs`: `encodeFrame`, `encodeRows`, `decodeFrame` (throws `TypeError` with position on malformed input), `frameBytes`.
  - `test/encode.test.mjs`: escape table examples, exact encoded form of a known frame, decode error cases, P8 (round trip over `anyFrame`), P9 (any frame encodes to at most 2048 bytes).
  - _Requirements: 4.1, 4.2_

- [x] 3. Text normalisation
  - In `core/extract.mjs`: `decodeEntities` (numeric + named table), `toG0` (fixed map, NFKD, strip marks, `?` per leftover code point, controls to space), `norm`.
  - `test/extract.test.mjs`: entity and transliteration examples (curly quotes, dashes, accents, `ß`, emoji to one `?`), P11 for `toG0` and `norm` (output alphabet, idempotence) over `messyText`.
  - _Requirements: 1.3_

- [x] 4. HTML extraction
  - Tolerant tokenizer and `extractHtml(text, {url})` producing a `Doc`: dropped subtrees, `hidden`/`aria-hidden`/`role=navigation`, title fallback chain, headlines h1-h3 (h4-h6 inside `<article>`), `p/li/blockquote` text with the `<main>`/`<article>` restriction, link resolution, de-duplication counted in `dropped`.
  - Tests: fixtures proving script, style, nav, footer, aside and form text never appears; heading/paragraph grouping; relative link resolution and `javascript:` links dropped; P11 extended to `extract` on arbitrary HTML-like input (never throws, clean output).
  - _Requirements: 1.1, 1.3_

- [x] 5. Feed extraction and format detection
  - `extractFeed` for RSS 2.0, RSS 1.0 and Atom; `extract(text, {url, contentType})` dispatcher with the detection rules from design.md; double-escaped summaries.
  - Tests: one fixture per feed format; detection with and without `contentType`; P14 (generated items rendered to RSS and Atom come back in order).
  - _Requirements: 1.2, 1.3_

- [x] 6. Word wrap
  - `core/layout.mjs`: `wrap(text, width = 39)` returning `{text, cont}` rows, with 38-character chunks for words of 40 or more characters.
  - Tests: 39-character word kept whole, 100-character word split 38/38/24, long word starts on a fresh row; P3 over `g0Text`.
  - _Requirements: 2.3, 2.1_

- [x] 7. Frame builders and body text reader
  - `headerRow(num, now)`, `fastextRow(labels)`, `storyFrames(story, {num, label, now})` (rows 1-2 double height, body rows 3-21, row 22 status, 99-subpage limit with `droppedChars`), `bodyText(frames)`.
  - Tests: header for a fixed `now` equals the template exactly; truncation at 99 subpages is reported; P2, P4, P13.
  - _Requirements: 2.1, 2.2, 2.4, 4.3_

- [x] 8. Page numbering, index, link pages, link map
  - `core/pages.mjs`: `buildDeck(sources, {now, maxStories})` with the number plan (100, 101-499, 500, 501-899), index subpages of 19 with 35-cell headlines, link pages, sources page 500 (dropped and truncated counts), round-robin interleave across sources, Fastext link map per kind, empty-doc index message.
  - Tests: examples for 0, 1, 19, 20 and 400 stories and 3 sources; P1, P5, P6 (0-450 stories), P7, P10.
  - _Requirements: 3.1, 3.2, 3.3, 2.1, 4.3_

- [x] 9. Compile entry point and deck-level checks
  - `core/index.mjs`: `compile(sources, {now, maxStories})` returning the Deck JSON shape from design.md, with `bytes` measured from the encoded rows.
  - Tests: P9 deck part (each page's `bytes` equals the measured length of its encoded rows), P8 over deck frames, P12 (contrast of every displayed non-space cell is at least 4.5).
  - _Requirements: 5.1, 4.2, 6.5_

## Compile function (`/netlify/functions/compile.mjs`)

- [x] 10. URL validation and SSRF address guard
  - Pure exports `parseTarget(url)` (http/https only, no credentials, ports 80/443, blocked host names) and `isBlockedAddress(ip)` (all ranges in design.md, IPv4-mapped IPv6).
  - `test/compile.test.mjs`: examples for each range and scheme; P15.
  - _Requirements: 5.2_

- [x] 11. Guarded fetch
  - `safeFetch(url, deps)` using `node:http`/`node:https` with a custom `lookup` that refuses blocked addresses, manual redirects (max 3, each re-validated), 8 s overall deadline, 3 MB cap measured after content decoding (gzip, deflate, br), charset detection, content-type allow list. `deps` lets tests inject the resolver and a local test server.
  - Tests: redirect to a private address blocked, slow server times out, oversized body sets `truncated` with bytes = 3,145,728, gzip body measured after decoding, unsupported type refused.
  - _Requirements: 5.1, 5.2_

- [x] 12. Function handler
  - Default export (Functions v2): read `?url=`, `safeFetch`, `compile`, JSON response; error table mapping to 400/403/415/502/504/500 with `{error:{code, message}}`; `Cache-Control: public, max-age=300`; no URL logging.
  - Tests: success shape (`source.url`, `source.bytes`, `pages[].num/rows/bytes`) and each error status, using injected deps.
  - _Requirements: 5.1, 5.2_

## CLI, decks and benchmark

- [x] 13. CLI print mode
  - `cli/teletext.mjs URL [--page N] [--all]`: uses `safeFetch` and `compile`, prints frames in ANSI colour via `rowRuns` (double height shown as one row, mosaics as sextant characters with `#` fallback), plus page and source bytes.
  - Tests: ANSI rendering of a fixed frame; argument parsing.
  - _Requirements: 7.1 (prerequisite), 2.1_

- [x] 14. Deck generator
  - `--deck out.json URL [URL...] [--max 19]` writes a deck from several sources. Add `npm run build:decks` that builds `web/decks/default.json` from 3 public RSS feeds (a world news feed, an India news feed, a tech feed), and run it.
  - Tests: generator with injected fetch writes a valid deck with page 100 as one subpage of at most 19 headlines and `dropped` reported.
  - _Requirements: 6.1_

## Web UI (`/web`)

- [x] 15. Page shell and styles
  - `web/index.html` (grid container, status bar, Fastext buttons, keypad, Tune-in form, scanlines toggle, deck preload) and `web/style.css` (8-colour palette classes, double height, mosaic cells, visible focus, scaling to 375 px, scanlines at most 15% darkening and off by default).
  - Check: every colour pair used in the CSS chrome meets AA (list them in a comment with ratios).
  - _Requirements: 6.5_

- [x] 16. Navigation reducer and status formatter
  - `web/nav.mjs`: pure `(state, event) -> state` for digit entry with ticking counter state, not-found after 1.5 s, subpage arrows, r/g/y/b via `links`; `formatStatus(page, source)`.
  - `test/nav.test.mjs`: typing 1-0-1 lands on 101, unknown page shows not-found and keeps the current page, arrows wrap subpages, each Fastext key follows `links`.
  - _Requirements: 6.2, 6.4_

- [x] 17. Renderer and app wiring
  - `web/render.mjs`: decoded frame to DOM via `rowRuns` (real text spans, mosaics `aria-hidden`, row 2 omitted under double height, live clock in cols 21-39, visually hidden page heading).
  - `web/app.mjs`: load `decks/default.json`, show page 100 at once, keyboard and button input through `nav.mjs`, ticking counter in the header while searching, built-in fallback page if the deck fails.
  - Check in a browser: page 100 shows on load, typing 101 flips, arrows and r/g/y/b work, no console errors.
  - Result (Chrome, headless, local static server): page 100 visible 53 ms after navigation with one deck request; 1-0-1 lands on 101 after the counter ticks; arrows wrap 106/1-3; r/g/y/b and the on-screen buttons and keypad follow `links`; 345 shows "Page 345 not found" after 1.5 s and keeps the page; at 375 px the grid is 343 px wide with no horizontal scroll; no console errors. With the deck missing, the built-in page 100 shows (the only console entry is that 404).
  - `web/core/` holds byte-exact copies of `core/attributes.mjs` and `core/encode.mjs` (`npm run sync:web`), because the site is published from `web/`; `test/web-core.test.mjs` fails if they drift.
  - _Requirements: 6.1, 6.2, 6.5_

- [x] 18. Tune-in
  - Form submit calls `/.netlify/functions/compile?url=...`, ticks the counter while waiting, loads the returned deck at page 100, maps `error.code` to a plain message in an `aria-live` status line, keeps the current deck on failure.
  - Check with `netlify dev`: a real public news URL compiles; `http://127.0.0.1/` is refused with the blocked-host message.
  - Result: `netlify dev` (netlify-cli, `--offline --dir web --functions netlify/functions`) loaded the function but its proxy on port 8888 accepted connections and never answered, so the check ran in Chrome against a local server that serves `web/` and passes `/.netlify/functions/compile` to the function's default export (same handler, real `safeFetch`). `https://www.theguardian.com/international` compiled: 171 stories, source 1,563,083 bytes, page 100/1 911 bytes. `http://127.0.0.1/` showed "That address is on a private or local network, so it cannot be fetched." (403). An unknown host showed the DNS message (502) and kept the current deck. With a 1.5 s delay injected, the header counter ticked 105, 110, 115, 120 while waiting. Chrome logs the 403 and 502 responses as failed resource loads; there were no script errors. Re-run with `netlify dev` once `netlify.toml` exists (task 22).
  - Tests: `test/tune.test.mjs` (address check, every function error code mapped, request through the real handler, offline, timeout, one request at a time).
  - _Requirements: 6.3_

- [x] 19. Byte size display
  - Status bar shows the current page's `bytes` and the source's `bytes` from the deck via `formatStatus` ("3 MB or more" when truncated, "HTML only" note). Updates on every page and subpage change.
  - Done: pages carry `src`, so story and link pages show their own source; index and 500 show the measured total. The note reads "document only" (feeds are XML, not HTML). Checked in Chrome on 100, 101-103 and 115/1-3 against the deck file; `test/nav.test.mjs` walks every subpage of a compiled two-source deck.
  - _Requirements: 6.4_

- [x] 20. Accessibility pass
  - Keyboard-only walkthrough of every control, 375 px viewport, screen reader reads page text, focus order sensible, `prefers-reduced-motion` shortens the counter. Fix anything found and note the results in the task.
  - Results (Chrome, headless, with axe-core 4 rules wcag2a/wcag2aa/wcag21aa/best-practice): no axe violations at 1280 px or 375 px.
    - Keyboard: Tab order is skip link, Fastext red/green/yellow/blue, keypad 1-9, Prev sub, 0, Next sub, URL box, Tune in, Scanlines; every stop shows the 2 px yellow ring. The skip link moves focus to the screen, which then takes digits, arrows and r/g/y/b. Digits typed into the URL box stay in the box. Enter and Space activate buttons.
    - Screen reader: checked through Chrome's accessibility tree, not with VoiceOver or NVDA. The region is named by the page heading ("Page 103: Tech news"), the body is real text, mosaics and the header and Fastext rows are hidden (the heading and buttons carry the same information), and the status line is readable.
    - 375 px: no horizontal scroll, grid 343 px wide.
    - Reduced motion: 103 landed 63 ms after typing; the counter stays still while searching.
    - Fixed: the URL box, Tune in and Scanlines were 36-42 px tall, now at least 44 px. A search was silent for screen reader users until the page arrived; it now announces "Searching for page N".
  - _Requirements: 6.5_

## Benchmark and project checks

- [x] 21. Benchmark run
  - `--bench bench-sites.txt` writes `bench/results.json` (ISO date, Node version, per site `sourceBytes`, `teletextBytes` for 100/1 plus all subpages of the first 5 stories, `storiesCounted`, `ratio`, failures with error codes, the HTML-only note) and generates `bench/README.md` from it. Run it against the real list.
  - Tests: bench over a stub list with injected fetch produces the documented shape, including a failure entry.
  - Done: `cli/bench.mjs`, `npm run bench`, `test/bench.test.mjs`. Run on 2026-12-04 (Node v22.23.1) over the 10 listed sites: 8 fetched, 2 failed (`upstream_status`: one answered 401, one 403). One fetched site gave no readable story (its markup has no h1-h3 or p blocks), so its deck is only an index; it is recorded with `ratio: null` and left out of the summary, because a ratio against an empty index would flatter the engine. `summary` covers the other 7. All numbers are in `bench/results.json`; none are copied here.
  - _Requirements: 7.1_

- [x] 22. Claims check and deploy config
  - `scripts/claims-check.mjs`: finds numbers in `README.md` that refer to benchmark results and compares them with `bench/results.json`; non-zero exit on mismatch. Add `npm run claims`.
  - `netlify.toml`: publish `web`, functions `netlify/functions`, build command runs `npm run build:decks`.
  - Tests: `test/claims.test.mjs` passes on matching numbers and fails on a changed one.
  - Done: a README number is checked when it is tagged with `<!-- bench:PATH -->` (must equal that value) or when it sits on a benchmark line (heading mentioning "bench", or a line saying bench or ratio) and is written with a comma or decimal, or followed by x, times, bytes or %: it must equal a number in `results.json`. Inline code and lines marked `<!-- claims:skip -->` are ignored. It also fails if `bench/README.md` differs from what the generator makes from `results.json`. With no `README.md` yet it checks `bench/README.md` only. `netlify dev` was not re-run for task 18: netlify-cli is not installed in this environment.
  - _Requirements: 7.1_
