# Design: Teletext 2026 core engine and app

## Overview

Teletext 2026 compiles a web page or RSS/Atom feed into a deck of Teletext pages (40x24 cells, 8 colours, page numbers 100-899) and shows them in a TV-style web UI. One pure engine in `/core` is shared by three hosts: the Netlify Function, the CLI and the web UI.

```
            HTML / RSS / Atom text
                     |
   /core  extract.mjs  ->  Doc {title, stories[]}
          layout.mjs   ->  Frame[] per story (24 rows x 40 cells)
          pages.mjs    ->  Deck {pages[], links{}}  (numbers, index, link pages)
          encode.mjs   ->  compact string per frame, measured bytes
          attributes.mjs   colour/attribute model, palette, contrast, row runs
                     |
   +-----------------+------------------+---------------------+
   |                 |                  |                     |
 netlify/functions/  cli/teletext.mjs   cli --deck            web/app.mjs
 compile.mjs         ANSI print, bench  -> web/decks/*.json   renders decks in DOM
 (fetch + guard)     (fetch + guard)                          (decode only)
```

`/core` imports nothing outside `/core`, touches no DOM, network, clock or randomness. The current time is passed in as an argument, so every core function is deterministic and property-testable.

`core/attributes.mjs` is the one addition to the module list in `tech.md`. It holds the colour and attribute model that the web renderer, the CLI renderer and the contrast property all need, so it lives in the engine instead of being copied into each host.

## Architecture

### Module responsibilities and public API

| Module | Exports | Notes |
|---|---|---|
| `core/attributes.mjs` | `ATTR` (control code constants), `PALETTE` (8 colours, hex + luminance), `contrast(a, b)`, `rowRuns(row)` | `rowRuns` applies Teletext attribute semantics to one 40-cell row and returns styled runs `{text, fg, bg, mosaic, double, cells}`. Used by web, CLI and tests. |
| `core/extract.mjs` | `extract(text, {url, contentType})`, `decodeEntities(s)`, `toG0(s)`, `norm(s)` | Detects feed vs HTML, returns a `Doc`. Never throws on malformed input. |
| `core/layout.mjs` | `wrap(text, width)`, `headerRow(num, now)`, `fastextRow(labels)`, `storyFrames(story, opts)`, `bodyText(frames)` | Builds frames. `bodyText` reads body rows back as text (used by property 10 and by screen-reader summaries). |
| `core/pages.mjs` | `buildDeck(sources, {now, maxStories})` | Assigns numbers, builds index (100), story pages, link pages, sources page (500) and the link map. |
| `core/encode.mjs` | `encodeFrame(frame)`, `decodeFrame(str)`, `encodeRows(frame)`, `frameBytes(frame)` | Compact, printable, lossless. |
| `core/index.mjs` | `compile(sources, {now, maxStories})` | Convenience: `extract` each source, `buildDeck`, encode, attach measured bytes. Output is the deck JSON shape below. |

### Hosts

- **Function** `netlify/functions/compile.mjs` (Netlify Functions v2, `export default async (req) => Response`). Validates the URL, fetches safely, calls `compile`, returns JSON. It also exports the pure helpers `parseTarget(url)` and `isBlockedAddress(ip)` and a `safeFetch(url, deps)` so the CLI reuses the same guarded fetch and the tests can inject a resolver and transport.
- **CLI** `cli/teletext.mjs`:
  - `node cli/teletext.mjs URL [--page 101] [--all]` prints frames in ANSI colour using `rowRuns`.
  - `--deck out.json URL [URL...] [--max 19]` writes a preloaded deck.
  - `--bench bench-sites.txt` writes `bench/results.json` and `bench/README.md`.
- **Web** `web/index.html`, `web/style.css`, `web/app.mjs` (state, input, fetch), `web/render.mjs` (frame to DOM), `web/nav.mjs` (pure navigation reducer, unit-tested under node). The web UI decodes frames from deck JSON; it does not re-run extraction.
- **Scripts** `scripts/claims-check.mjs` compares numbers in `README.md` with `bench/results.json` and exits non-zero on mismatch.

## Data models

### Doc (output of extract)

```js
Doc = {
  kind: 'html' | 'rss' | 'atom',
  title: string,                 // G0, normalised, may be ''
  stories: [{ title: string, text: string, link: string | null }],
  dropped: number                // stories removed by caps or de-duplication, reported, never silent
}
```

All strings in a `Doc` are already decoded, transliterated to G0 and whitespace-normalised (`norm`: collapse `\s+` to one space, trim). `link` is an absolute http(s) URL or `null`.

### Frame

A frame is an array of exactly 24 strings, each exactly 40 UTF-16 code units, each code unit in `0x00-0x7F`.

- `0x20-0x7F` are displayable G0 characters (alpha mode) or mosaic sextants (mosaic mode).
- `0x00-0x1F` are spacing attributes. Each occupies one cell and displays as a space (or a held mosaic).

Strings were chosen over `Uint8Array` because they compare with `===`/`deepStrictEqual`, are immutable and read naturally in tests. Access is `frame[row].charCodeAt(col)`.

### Row map (all generated frames)

| Row | Content |
|---|---|
| 0 | Header: page number, service name, date, clock |
| 1 | Double-height title row (attribute at col 0, `DOUBLE` at col 1) |
| 2 | All spaces. The lower half of row 1's double height; renderers skip it |
| 3-21 | Body (19 rows) |
| 22 | Status: subpage indicator, "continues at source" notice |
| 23 | Fastext row |

Header row 0 template (40 cells):

| Cols | 0 | 1-4 | 5 | 6-18 | 19 | 20 | 21-30 | 31 | 32-39 |
|---|---|---|---|---|---|---|---|---|---|
| Content | WHITE | `P101` | YELLOW | `TELETEXT 2026` | space | WHITE | `Thu 04 Dec` | YELLOW | `21:45/09` |

The date and clock come from the injected `now` (UTC). The web UI overwrites cols 21-39 with the viewer's local time at render; the stored frame keeps the compile time.

Body row (rows 3-21): col 0 is always an alpha colour attribute (YELLOW for headline rows, WHITE for text rows), cols 1-39 hold up to 39 text characters. Word wrap width is therefore 39, which is exactly the longest word Requirement 2.3 forbids splitting.

Hard-split marker: when a word of 40 or more characters is split, each row except the last chunk holds 38 characters in cols 1-38 and `ATTR.STEADY` (0x09) at col 39. Steady is a no-op attribute (rows start steady), so it displays as a space. Text is always G0 printable, so a control code at col 39 cannot be confused with text. `bodyText` joins a row ending in the marker to the next body row with no space, and all other rows with one space. This is what makes property 10 decidable from frames alone.

Index body row: col 0 WHITE, cols 1-3 page number, col 4 CYAN, cols 5-39 headline (35 cells). Headlines longer than 35 are cut at the last word boundary within 32 characters and given `...`; if no boundary exists they are cut at 32. The full headline is on the story page, so nothing is lost.

Fastext row 23: four slots of 10 cells.

| Slot | Cols | Cells |
|---|---|---|
| Red | 0-9 | RED, label (9) |
| Green | 10-19 | GREEN, label (9) |
| Yellow | 20-29 | YELLOW, label (9) |
| Blue | 30-39 | BLUE, NEW_BG, WHITE, label (7) |

Blue text on black fails AA contrast (2.44:1), so the blue key is white text on a blue background (8.59:1).

### Deck (output of compile, function response, deck files)

```js
Deck = {
  version: 1,
  source:  { url, bytes, truncated, fetchedAt },   // first or only source
  sources: [{ url, bytes, truncated, fetchedAt, title }],
  pages: [{ num, sub, of, kind, rows: [24 encoded row strings], bytes, src? }],  // src: index into sources (story and link pages)
  links: { "101": { red: 100, green: 102, yellow: 119, blue: 501 }, ... },
  dropped: number,
  truncatedPages: [{ num, droppedChars }]
}
```

`sources[].title` is the source's neutral label when the host passes one (`compile([{..., label}])`, the deck generator's `--label`, for example `World news`), so preloaded decks never show a feed's brand name; the source URL stays on pages 500 and 501-899 as plain text. Otherwise it is the document title.

This is a superset of the shape in `tech.md` (`{source:{url,bytes}, pages:[{num, rows, bytes}]}`). `pages` is sorted by `num`, then `sub`. `sub` is 1-based; `of` is the subpage count of that page number.

### Byte sizes (honest numbers)

- **Page bytes** = UTF-8 byte length of `encodeFrame(frame)`, which is `rows.join('\n')`. Computed with `TextEncoder` (web) or `Buffer.byteLength` (node) over the actual string. The JSON envelope and HTTP compression are not counted; the UI labels the number as "page bytes".
- **Source bytes** = number of bytes of the HTML or XML document body actually read, after HTTP content decoding. Images, CSS, JS and fonts are not counted. If the 3 MB cap stopped the read, `truncated: true` and the UI shows "3 MB or more".
- No number shown anywhere is computed from a formula or estimate. The size is never written inside the frame (that would be circular); the UI shows it in a status bar next to the grid.

## Teletext colour and attribute model

### Palette and contrast

Luminance uses the WCAG 2.x formula. Contrast = (L1 + 0.05) / (L2 + 0.05).

| Colour | Code (alpha / mosaic) | Hex | Luminance | On black |
|---|---|---|---|---|
| Black | 0x00 / 0x10 (not emitted) | #000000 | 0 | n/a |
| Red | 0x01 / 0x11 | #FF0000 | 0.2126 | 5.25 pass |
| Green | 0x02 / 0x12 | #00FF00 | 0.7152 | 15.30 pass |
| Yellow | 0x03 / 0x13 | #FFFF00 | 0.9278 | 19.56 pass |
| Blue | 0x04 / 0x14 | #0000FF | 0.0722 | 2.44 FAIL |
| Magenta | 0x05 / 0x15 | #FF00FF | 0.2848 | 6.70 pass |
| Cyan | 0x06 / 0x16 | #00FFFF | 0.7874 | 16.75 pass |
| White | 0x07 / 0x17 | #FFFFFF | 1 | 21.00 pass |

Allowed (foreground, background) pairs for generated frames: any of red, green, yellow, magenta, cyan, white on black; white or yellow on blue (8.59, 8.00). Blue is never a foreground on black. Red and blue are never backgrounds for white or red text. Property 12 enforces this over every generated frame.

Scanlines are off by default. When on, the overlay may darken by at most 15% on average, which keeps red on black at or above 4.5:1 (needs at least 82% of red's luminance).

### Attributes used (Level 1 subset)

| Code | Name | Timing | Effect |
|---|---|---|---|
| 0x01-0x07 | Alpha colour | set-after | Text mode, set foreground |
| 0x11-0x17 | Mosaic colour | set-after | Mosaic mode, set foreground |
| 0x09 | Steady | set-at | No flash. Also the hard-split marker at col 39 |
| 0x0C | Normal height | set-at | |
| 0x0D | Double height | set-after | Row is drawn double height; next row is hidden |
| 0x19 / 0x1A | Contiguous / separated mosaics | set-at | |
| 0x1C | Black background | set-at | |
| 0x1D | New background | set-at | Background = current foreground |
| 0x1E / 0x1F | Hold / release mosaics | set-at / set-after | |

Flash (0x08) and conceal (0x18) are decoded and rendered by `rowRuns` but never emitted by layout (flash is unfriendly to motion-sensitive users). Each row starts as white, alpha, black background, normal height, steady, contiguous, release.

Mosaic cells: in mosaic mode, codes 0x20-0x3F and 0x60-0x7F are 2x3 sextants (bit 0 top-left ... bit 4 bottom-left, bit 6 bottom-right); 0x40-0x5F show as letters (blast-through). The index title row uses a short mosaic band after the title for the authentic look. The web renderer draws sextants with CSS-blocked spans marked `aria-hidden="true"`; the CLI uses Unicode sextant characters (U+1FB00 block) or `#` as a fallback.

### `rowRuns(row)`

Pure function: 40-cell row to an ordered list of runs, each with the same `{fg, bg, mosaic, separated, double, flash}` and the cells it covers. Renderers only map runs to spans or ANSI codes, so attribute semantics exist in one place.

## Extraction

### Detection

Skip BOM, whitespace, `<?xml ...?>`, comments and doctype. If the first element is `rss`, `feed` or `rdf:RDF`, parse as a feed; otherwise parse as HTML. A `contentType` hint containing `rss`, `atom` or `xml` makes the feed parser try first, falling back to HTML if no root matches.

### HTML

A small tolerant tokenizer (tags, attributes, comments, CDATA, raw-text elements) with an open-element stack. No DOM.

- Dropped subtrees: `script, style, noscript, template, svg, math, iframe, object, nav, footer, aside, form, button, select, textarea`, plus any element with `hidden`, `aria-hidden="true"` or `role="navigation"`.
- `<header>` is kept, because article headers contain the `h1`.
- Title: `<title>`, else the first `h1`, else the URL host.
- Headlines: `h1-h3` anywhere not dropped; inside `<article>` also `h4-h6`. Each headline starts a story.
- Text: `p, li, blockquote` blocks. If the document has a `<main>` or `<article>`, only blocks inside them count. Text blocks attach to the most recent headline; blocks before the first headline form a story titled with the document title.
- Link: the `href` of an `<a>` enclosing or inside the headline, else the first link in the enclosing `<article>`. Resolved against `<base href>` or the page URL; only http(s) kept.
- Stories with empty title and empty text are removed. Exact duplicates (same title, text and link) are removed and counted in `dropped`.

### Feeds

- RSS 2.0 / RSS 1.0: channel `title`; per `item`: `title`, `description` (or `content:encoded` if no description), `link` (or `guid` when `isPermaLink` is not `false`).
- Atom: feed `title`; per `entry`: `title`, `summary` (or `content`), `link[rel=alternate]` href, else the first `link` href.
- Summaries are HTML. They go through: decode entities, strip tags with the HTML text path, decode entities again (handles double-escaped feeds), then `toG0` and `norm`.

### Text normalisation (`toG0`)

1. Decode entities: numeric (`&#38;`, `&#x26;`) and a named table of about 120 common entities. Unknown named entities stay literal.
2. Map a fixed table: curly quotes to `'` and `"`, en and em dashes to `-`, ellipsis to `...`, non-breaking and other Unicode spaces to space, `ß` to `ss`, `æ/Æ` to `ae/AE`, `œ` to `oe`, `ø` to `o`, `ł` to `l`, `đ` to `d`, `þ` to `th`, `€` to `EUR`, `£` to `GBP`, `×` to `x`, bullet to `*`.
3. NFKD, then remove combining marks (`\p{M}`), which turns accented Latin letters into base letters.
4. Any code point still outside 0x20-0x7E becomes `?` (one `?` per code point, so an emoji is one `?`). Control characters become spaces.
5. `norm`.

The G0 set is rendered as ASCII. The UK national option characters (for example 0x23 as `£`) are not used, so `#`, `[`, `\`, `]`, `^`, `` ` ``, `{`, `|`, `}`, `~` display as in ASCII. Known limitation: non-Latin scripts (for example Bengali or Devanagari headlines) become runs of `?`. This is reported in the README, not hidden.

## Layout

### `wrap(text, width = 39)`

Greedy word wrap over space-separated words.

- A word of length 39 or less is never split; it moves to the next row if it does not fit.
- A word of 40 or more characters starts on a fresh row (unless the current row is empty) and is cut into 38-character chunks, each followed by the hard-split marker, with the final chunk shorter than 39 continuing the row normally.
- Returns rows of `{text, cont}`; `layout` turns them into cells.

### `storyFrames(story, {num, label, now})`

- Headline rows (YELLOW) from `wrap(story.title)`, then one empty row if there is text, then text rows (WHITE) from `wrap(story.text)`.
- Rows fill body rows 3-21 of subpage 1, then of subpage 2, and so on. Each subpage repeats rows 0-2 and has its own rows 22-23.
- Row 22 when `of > 1`: `Subpage 2/3` and a hint for the arrow keys. It never contains a 3-digit number.
- Limit: 99 subpages per page number (1881 body rows, about 73,000 characters). If text goes beyond it, the last subpage's row 22 reads `Text continues at the source` and the page is listed in `truncatedPages` with the dropped character count. Under the limit nothing is dropped.

### `bodyText(frames)`

Reads body rows 3-21 of the given frames in order. For each row: take cols 1-39; if col 39 is the marker, drop it and join to the next row without a space; otherwise trim right and join with a space. Result passes through `norm`.

## Encoding

`encodeFrame(frame)` produces a printable ASCII string; `encodeRows(frame)` returns the same thing as 24 row strings (the `rows` field in deck JSON).

| Cell code | Encoded as |
|---|---|
| 0x20-0x7D | itself |
| 0x7E `~` | `~~` |
| 0x00-0x1F | `~` + the character 0x40 + code (`~@` ... `~_`) |
| 0x7F | `~?` |

- Trailing 0x20 cells of each row are dropped; `decodeFrame` pads back to 40.
- Rows are joined with `\n` (0x0A). Exactly 24 rows.
- Every byte of the output is in 0x0A or 0x20-0x7E, so the UTF-8 byte length equals the string length.
- `decodeFrame` is the exact inverse and rejects anything `encodeFrame` cannot produce (see Error handling).

## Page numbering and link map

### Number plan

| Range | Kind | Content |
|---|---|---|
| 100 | `index` | Up to 19 headlines per subpage, in story order. More stories give 100/2, 100/3 ... |
| 101-499 | `story` | Story i (0-based) is page 101 + i. Max 399 stories |
| 500 | `sources` | Each source's title, URL, measured source bytes, fetch time, and counts of dropped or truncated items |
| 501-899 | `link` | Link page for story s is s + 400: headline, the story URL (wrapped; URLs hard-split), and the source name |

Teletext magazines and hex page numbers are not used; numbers are plain decimal 100-899.

Stories beyond 399 (or beyond `maxStories`, used by the deck generator to keep page 100 to one subpage of 19 headlines) are not paged. They are counted in `dropped` and the count is shown on page 500. That is a visible, reported cap, not a silent drop.

With several sources (preloaded decks), stories are interleaved round-robin across sources so page 100 shows a mix. Each story page's row 1 label is its source's title.

### Fastext link map

`next` and `prev` wrap around within the story list. With zero stories they point to 100.

| Kind | Red | Green | Yellow | Blue | Labels |
|---|---|---|---|---|---|
| index (100) | 100 | first story | last story | 500 | Index, Next, Prev, Sources |
| story s | 100 | next(s) | prev(s) | s + 400 | Index, Next, Prev, Link |
| link (s + 400) | 100 | next(s) | s | 500 | Index, Next, Story, Sources |
| sources (500) | 100 | first story | last story | 500 | Index, Next, Prev, Sources |

`links` is keyed by page number (as a string). All subpages of a page share its links.

### Reference regions

The page numbers a page "shows" (Requirement 3.2) are those in its chrome: row 0, rows 22-23, and index entry cells (cols 1-3 of index body rows), plus every value in `links`. Body text of story, link and sources pages is source content (it may say "100 people"), so it is not treated as a reference. Layout guarantees chrome rows only contain page numbers that exist.

## Error handling

### Core

- `extract` never throws. Unparseable or empty input yields a `Doc` with zero stories. `buildDeck` then makes an index whose body says `No readable text found at this address.`, plus page 500.
- `decodeFrame` throws `TypeError` with a position on: not 24 rows, a row over 40 cells, an unknown escape. These indicate a corrupt deck, not user error.
- Layout and pages throw only on programmer error (for example `now` missing).

### Function

| Case | HTTP | `error.code` |
|---|---|---|
| Missing or unparseable `url`, not http(s), has credentials, port not 80/443 | 400 | `bad_url` |
| Host is `localhost`, `*.localhost`, `*.local`, `*.internal`, or resolves to any blocked address | 403 | `blocked_host` |
| DNS failure | 502 | `dns_failed` |
| Upstream status not 2xx after redirects, or more than 3 redirects | 502 | `upstream_status` |
| Content-Type not HTML, XHTML, RSS, Atom, XML or text/plain | 415 | `unsupported_type` |
| 8 s deadline exceeded (DNS + connect + headers + body) | 504 | `timeout` |
| Unexpected exception | 500 | `internal` (message generic, no stack) |

Body over 3 MB is not an error: reading stops at 3,145,728 bytes (measured after content decoding, which also stops decompression bombs), the deck is built from what was read, and `source.truncated` is `true`.

Blocked addresses (IPv4 and IPv6, including IPv4-mapped IPv6): `0.0.0.0/8, 10/8, 100.64/10, 127/8, 169.254/16, 172.16/12, 192.0.0/24, 192.168/16, 198.18/15, 224/4, 240/4, ::, ::1, fc00::/7, fe80::/10, ff00::/8`, and the IPv4 ranges again when embedded as `::ffff:a.b.c.d`.

SSRF approach: `node:https`/`node:http` request with a custom `lookup` that resolves all addresses and refuses the connection if any is blocked. Because the check runs inside the socket's own lookup, DNS rebinding between check and connect is closed. Redirects are followed manually (max 3), each hop re-validated by `parseTarget` and the same lookup. Requests send no cookies or auth, a fixed `User-Agent: Teletext2026/1.0`, and `Accept-Encoding: gzip, deflate, br`.

Charset: from `Content-Type`, else `<meta charset>` in the first 1 KB, else UTF-8; decoded with `TextDecoder` (`fatal: false`).

Privacy: the function stores nothing personal and logs only status codes and durations, not URLs. Responses get `Cache-Control: public, max-age=300` (results depend only on the public URL), so browsers and the CDN may keep a compiled deck for 5 minutes. No cookies are set or forwarded.

### Web UI

- Missing deck file: the grid shows a built-in static page 100 saying the deck could not load, with the Tune-in box still usable.
- Typing a page number that does not exist: the counter ticks for up to 1.5 s, then the status line says `Page 345 not found` and the current page stays.
- Tune-in failure: the function's `error.code` maps to a short plain message in an `aria-live="polite"` status line; the current deck stays.

## Web UI design

- Grid: 24 `div` rows of real text in a `<pre>`-like monospaced block; each run from `rowRuns` is a `span` with colour classes. Row 2 under a double-height row is omitted from the DOM; the double row uses `transform: scaleY(2)`. A visually hidden heading gives the page number and headline for screen readers; mosaics are `aria-hidden`.
- Scaling: cell width `min(calc((100vw - 16px) / 40), ...)`; at 375 px wide a cell is about 8.9 px. Pinch zoom stays enabled.
- Input: digits `0-9` build a 3-digit entry shown in the header while the counter ticks through numbers; `ArrowLeft`/`ArrowRight` change subpage; `r g y b` keys trigger Fastext; on-screen Fastext buttons and a numeric keypad for touch. All controls are native buttons with visible focus.
- Tune-in: a labelled form with a URL input and submit button; calls `/.netlify/functions/compile?url=...`, shows the ticking counter while waiting, loads the returned deck at page 100.
- Status bar under the grid, built by the pure `formatStatus` in `web/nav.mjs`: for example `Page 312 bytes | Source 1,204,553 bytes (document only)`, using the deck's measured numbers as they are. Story and link pages show their own source (`page.src`); the index and sources pages of a multi-source deck show the total, for example `3 sources 86,783 bytes (documents only)`. The note says "document only" rather than "HTML only" because preloaded decks come from RSS feeds, which are XML.
- `web/nav.mjs` is a pure reducer `(state, event) -> state` for digits, subpages, Fastext and not-found handling, so keyboard behaviour is unit-tested without a browser.
- Load: `index.html` preloads `decks/default.json` (`<link rel="preload" as="fetch">`), a same-origin static file built ahead of time, so page 100 renders without waiting on any third-party network call.

## Benchmark

`--bench FILE` compiles each URL sequentially with the same `safeFetch`. Per site it records `sourceBytes` (HTML document only), `teletextBytes` = bytes of 100/1 plus all subpages of the first 5 story pages (fewer if the site has fewer stories, recorded as `storiesCounted`), and `ratio = sourceBytes / teletextBytes` rounded to one decimal. Failures record the URL and error code. The file records the ISO date, Node version and the note `sourceBytes counts the HTML document only, not images, CSS, JS or fonts`. `bench/README.md` is generated from the same data. `scripts/claims-check.mjs` reads both and the main README.

## Testing strategy

Tools: `node:test` and `node:assert/strict`, `fast-check` for properties. Test files are `test/*.test.mjs`; shared generators live in `test/arbitraries.mjs`. Property tests run 200 cases by default (`fc.assert(..., {numRuns: 200})`); fast-check prints the seed and shrunk counterexample on failure. Each property test's name starts with `Property N (Req X.Y)`.

Note: Node 22 rejects a bare directory in `node --test test/`, so the test script must be `node --test "test/**/*.test.mjs"` (task 1).

### Shared generators (`test/arbitraries.mjs`)

- `g0Char`, `g0Word(min, max)`: printable 0x20-0x7E without space.
- `longWord`: `g0Word(40, 200)`.
- `g0Text`: words of length 1-60 (biased so about 10% are 40+) joined by single spaces.
- `story`, `doc(maxStories)`: stories built from `g0Text` and optional http(s) URLs.
- `anyFrame`: 24 strings of 40 code units in 0x00-0x7F (fully random, including controls and `~`).
- `messyText`: `fc.string({unit: 'binary'})` mixed with HTML entities, tags, curly quotes, accented letters and emoji.

### Correctness properties

| # | Property | Requirement | Generator | File |
|---|---|---|---|---|
| 1 | Every frame of every deck has exactly 24 rows, each exactly 40 cells, every code in 0x00-0x7F | 2.1 | `doc` (0-60 stories) | `pages.test.mjs` |
| 2 | Row 0 matches the header template with that page's number; row 23 matches the Fastext template for that page's kind | 2.2 | `doc` | `layout.test.mjs` |
| 3 | For any text: every word of 39 characters or less appears whole within one row's cols 1-39; only rows holding a chunk of a 40+ word end with the marker; chunks rejoin to the original word | 2.3 | `g0Text` | `layout.test.mjs` |
| 4 | Text never lost to page overflow: for any story under the 99-subpage limit, `bodyText(storyFrames(story))` equals `norm(title + ' ' + text)`, and subpages are numbered 1..of with no gaps | 2.4 | `story` with long text (up to 5,000 words) | `layout.test.mjs` |
| 5 | Index: each index subpage lists at most 19 entries; entries across subpages list every story page exactly once, in order | 3.1 | `doc` | `pages.test.mjs` |
| 6 | Page numbers are unique per (num, sub), all within 100-899; every number in reference regions and every value in `links` resolves to an existing page | 3.2 | `doc` (0-450 stories, crossing the 399 cap) | `pages.test.mjs` |
| 7 | Fastext: for every page, red = 100, and green, yellow, blue follow the link-map table for its kind, including wrap-around and the zero-story case | 3.3 | `doc` (0-30 stories) | `pages.test.mjs` |
| 8 | Round trip: `decodeFrame(encodeFrame(f))` deep-equals `f` for any frame, and for every frame of any generated deck | 4.1 | `anyFrame`, `doc` | `encode.test.mjs` |
| 9 | Size: `Buffer.byteLength(encodeFrame(f)) <= 2048` for any frame, and each deck page's `bytes` equals the measured byte length of its encoded rows | 4.2 | `anyFrame`, `doc` | `encode.test.mjs` |
| 10 | Nothing lost or invented: for any doc with no truncation, `norm` of `bodyText` over all story pages in order equals `norm` of all `title + ' ' + text` in order | 4.3 | `doc` | `pages.test.mjs` |
| 11 | Extraction output is clean: for any input, `extract` does not throw and every title, text and link character is in 0x20-0x7E with no leading, trailing or double spaces; `toG0` is idempotent | 1.3 | `messyText` | `extract.test.mjs` |
| 12 | Contrast: for every non-space cell displayed by `rowRuns` in any generated frame, contrast(fg, bg) >= 4.5 | 6.5 | `doc` | `attributes.test.mjs` |
| 13 | The row after any double-height row is all spaces | 2.2 | `doc` | `layout.test.mjs` |
| 14 | Feed extraction is faithful: for any generated RSS or Atom document built from known items, `extract` returns those items' titles, summaries and links in order (after `toG0` and `norm`) | 1.2 | generated items rendered to RSS 2.0 and Atom XML | `extract.test.mjs` |
| 15 | SSRF guard: every address generated inside a blocked range (IPv4, IPv6, IPv4-mapped) is blocked; generated public addresses are allowed; any URL whose scheme is not http or https is rejected | 5.2 | CIDR-based address generators, `fc.webUrl` with random schemes | `compile.test.mjs` |

Why the bound in property 9 always holds: each cell encodes to at most 2 bytes and rows are joined by 23 newlines, so the maximum is 24 x 40 x 2 + 23 = 1943 bytes. The property test checks the code, not the arithmetic.

### Example-based tests

- `extract.test.mjs`: entity table, transliteration table, fixtures for HTML with nav/footer/aside/form/script removed (1.1), `<main>` restriction, relative link resolution, RSS 2.0, RSS 1.0 and Atom fixtures (1.2), double-escaped descriptions.
- `encode.test.mjs`: escape table, exact encoded form of a known frame, decode errors.
- `layout.test.mjs`: header for a fixed `now`, 39-character word not split, 100-character word split 38/38/24, truncation at 99 subpages reported with `droppedChars` (2.4).
- `pages.test.mjs`: number plan for 0, 1, 19, 20 and 400 stories; page 500 content; round-robin interleave of 3 sources.
- `compile.test.mjs`: handler with injected resolver and transport: success shape and measured bytes (5.1), 400/403/415/502/504 cases, redirect to a private host blocked, 3 MB cap sets `truncated`, gzip body measured after decoding (5.2).
- `nav.test.mjs`: digits jump with ticking state, not-found, arrows on subpages, r/g/y/b follow `links` (6.2); `formatStatus(page, source)` prints the deck's measured numbers unchanged and "3 MB or more" when truncated (6.4).
- `cli.test.mjs`: bench run over a stub list with injected fetch writes the documented `results.json` shape including failures and the HTML-only note (7.1); deck generator output is a valid deck with page 100 (6.1).
- `claims.test.mjs`: `claims-check` passes on matching numbers and fails on a changed one.

Manual checks (recorded in the task, not automated): keyboard-only walkthrough, 375 px viewport, screen reader reads page text (6.5); live Tune-in of a real news URL (6.3).

## Requirement traceability

| Req | Design section | Properties / tests | Tasks |
|---|---|---|---|
| 1.1 | Extraction, HTML | extract fixtures | 4 |
| 1.2 | Extraction, Feeds | P14, fixtures | 5 |
| 1.3 | Text normalisation | P11 | 3, 4, 5 |
| 2.1 | Frame, Row map | P1 | 6, 7, 8 |
| 2.2 | Row map, header, Fastext | P2, P13 | 7 |
| 2.3 | `wrap`, hard-split marker | P3 | 6 |
| 2.4 | `storyFrames`, subpages | P4, truncation test | 7 |
| 3.1 | Number plan, index | P5 | 8 |
| 3.2 | Number plan, reference regions | P6 | 8 |
| 3.3 | Fastext link map | P7 | 8 |
| 4.1 | Encoding | P8 | 2 |
| 4.2 | Encoding, byte sizes | P9 | 2, 9 |
| 4.3 | `bodyText`, hard-split marker | P10 | 7, 8 |
| 5.1 | Function, Deck | compile tests | 9, 11, 12 |
| 5.2 | Function error handling, SSRF | P15, compile tests | 10, 11 |
| 6.1 | Web load, decks | cli deck test | 14, 17 |
| 6.2 | Web input, `nav.mjs` | nav tests | 16, 17 |
| 6.3 | Tune-in | manual live check | 18 |
| 6.4 | Status bar, byte sizes | status formatter test | 19 |
| 6.5 | Palette, Web UI design | P12, manual checks | 1, 9, 15, 17, 20 |
| 7.1 | Benchmark | cli bench test | 13, 21, 22 |
