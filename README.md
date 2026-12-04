# Teletext 2026

Paste any web page or RSS feed and get it back as Teletext pages: 40 columns, 24 rows, the 8 Teletext colours, each page under 2 KB, flipped by typing a 3-digit page number.

Live: https://teletext-2026.netlify.app (answered with status 200 on 2026-12-04)

Demo video (69 s): https://youtu.be/Nb8ZQwnD3-I

## Try it in 10 seconds

1. Open https://teletext-2026.netlify.app. It opens on page 100, the index, with headlines from three preloaded feeds (world news, India news, tech news). Page 100 renders from a small same-origin deck preloaded with the page, with no wait on outside sites. The deck is a static file built at deploy time, so the headlines are refreshed on each deploy, not continuously.
2. Type `1`, `0`, `1`. The page counter in the header ticks while it "searches", then page 101 shows.
3. Press `r`, `g`, `y` or `b` (or the coloured buttons) for Fastext. Red always goes to the index. On a story page, green, yellow and blue go to the next story, the previous story and the story's link page. On the index and the sources page (500), blue goes to the sources page; on a link page, yellow goes back to its story. Left and right arrows move between subpages.
4. Paste a URL into the Tune in box to compile any public page or feed.

Under the grid, the status bar shows the page's own byte size and the source document's byte size. Both are measured, not estimated.

## Benchmark

Median: 214.9x <!-- bench:summary.medianRatio --> fewer bytes than the source HTML, over the 7 sites that gave readable stories (range 96.8x <!-- bench:summary.minRatio --> to 767.2x <!-- bench:summary.maxRatio -->).

Those sites together: 6,309,266 <!-- bench:summary.totalSourceBytes --> source bytes against 29,512 <!-- bench:summary.totalTeletextBytes --> Teletext bytes, an overall ratio of 213.8x <!-- bench:summary.overallRatio -->.

What the numbers count, and what they leave out:

- Source bytes are the HTML document only, after HTTP decompression. Images, CSS, JS and fonts are not counted. A browser downloads those too, so the real saving is larger than these ratios, but this benchmark does not measure it.
- Teletext bytes are page 100/1 plus every subpage of the first 5 story pages, measured from the encoded rows. They are not what a visitor downloads: the web app fetches a whole deck at once (see "Who it is for").
- The benchmark lists 10 sites in `bench-sites.txt`. 2 failed with `upstream_status`: `https://www.reuters.com/` answered 401 and `https://apnews.com/` answered 403.
- `https://news.ycombinator.com/` was fetched but no readable story came out of its markup, so its deck is only an index saying so. Its ratio is recorded as n/a and it is left out of the median and totals, because comparing against an empty index would flatter the engine.

Run on 2026-12-04 with Node v22.23.1. Per-site table: [bench/README.md](bench/README.md). Raw data: [bench/results.json](bench/results.json).

`npm run claims` checks the benchmark numbers in this README against `bench/results.json`: every number tagged with a `bench:` comment, and every number on a benchmark line written with a comma, a decimal point or a unit (x, bytes, %). Plain counts such as the number of sites or the 401 and 403 status codes are not checked by the script. It also fails if `bench/README.md` is not exactly what the generator makes from `results.json`.

## Who it is for

Arif is a persona, not a real user: a delivery rider in Kolkata who reads the news on a budget phone with a 1.5 GB a day data cap and dead zones on the Metro.

The news homepages in the benchmark were 367,036 <!-- bench:sites[0].sourceBytes --> to 1,563,486 <!-- bench:sites[4].sourceBytes --> bytes of HTML alone, before any images or scripts.

What Arif actually downloads, measured against the live site on 2026-12-04 with `node scripts/first-visit-bytes.mjs` (compressed transfer, as a browser requests it):
- A first visit: 21,818 bytes of file bodies (the HTML, CSS, six JS modules and the preloaded deck) plus about 4.3 KB of response headers. The deck alone is 24,040 bytes on disk and 4,812 bytes on the wire. After that, flipping pages downloads nothing.
- A Tune in: the function returns the whole compiled deck in one response. For one large news homepage (1,562,388 bytes of HTML, 354 frames) that was 21,144 bytes compressed. A single 2 KB page is never downloaded on its own.

The script's numbers move by a few hundred bytes between runs (the CDN's compression varies, and the deck changes on each deploy). Teletext pages are also free of distractions, readable on any screen and quick to flip through with one thumb.

## How it works

One pure engine in `core/` (no DOM, no network, no clock; the time is passed in) is shared by three hosts.

- `core/extract.mjs` detects HTML or RSS/Atom and returns the title, headlines, paragraph text and links. Script, style, nav, footer, aside and forms are dropped. Entities are decoded and text is transliterated to the Teletext G0 character set.
- `core/layout.mjs` wraps text to 39 columns without splitting words shorter than 40 characters, then builds 24-row frames: header row 0, a double-height title, 19 body rows, a status row and the Fastext row 23. Long stories continue on subpages (101/1, 101/2 ...), up to 99 subpages.
- `core/pages.mjs` numbers the deck: 100 is the index (19 headlines per subpage), 101-499 are stories, 500 lists the sources with their measured sizes, 501-899 are link pages. It also builds the Fastext link map.
- `core/encode.mjs` turns each frame into a compact printable string and back. Page bytes are the length of that string.

Hosts:

- `netlify/functions/compile.mjs` handles `GET ?url=...`, using the guard and fetch code in `netlify/lib/`. It allows only http(s) on ports 80 and 443, refuses private, loopback and link-local addresses inside the socket's own DNS lookup (so DNS rebinding cannot slip past), re-checks every redirect (at most 3), stops after 8 s, and stops reading after 3 MB. Nothing personal is stored and URLs are not logged (the log line holds only the status code and duration). Successful responses carry `Cache-Control: public, max-age=300`, so a compiled result may be cached by the browser or the CDN for 5 minutes.
- `cli/teletext.mjs` prints pages to the terminal in ANSI colour, builds the preloaded deck (`--deck`) and runs the benchmark (`--bench`).
- `web/` is plain HTML, CSS and ES modules with no framework and no build step. It only decodes frames; it never re-runs extraction. Page text is real DOM text, every colour pair meets WCAG AA with scanlines off (the default), the grid scales down to 375 px, and every control works from the keyboard.

## How Kiro was used

The work was split between two tools, and this section says which did what.

- Written by hand before the build: the steering files (`.kiro/steering/`), `requirements.md`, the two custom agents (`.kiro/agents/`) and the IDE hooks (`.kiro/hooks/`).
- Written by Kiro: `design.md`, `tasks.md`, all the code and tests, the benchmark run and this README.
- Claude Code orchestrated: it ran the Kiro CLI headless, one prompt per step, and did the git commits, the GitHub repository and the Netlify deploy. Each run looked like this:

```sh
kiro-cli chat --no-interactive --trust-all-tools --agent necromancer "<prompt>" 2>&1 | tee kiro-logs/NN-step.log
```

Details:

- Spec: `.kiro/specs/core-engine/` holds `requirements.md`, `design.md` and `tasks.md`. The 22 tasks were built in order, each marked `[x]` only once its tests passed. Results of the manual browser checks are recorded in `tasks.md`.
- Steering: `.kiro/steering/product.md` (user, copy rules, honest numbers), `tech.md` (stack and limits) and `structure.md` (where files go).
- Custom agents in `.kiro/agents/`:
  - `necromancer` builds the app from the spec. Its agent hooks print `git status` and `tasks.md` on start, run `npm test` after every file write, and run the tests and the claims check when it stops.
  - `gravedigger` is a reviewer that checks README claims against files, tests and bench results, and checks UI copy against `product.md`. Its only tool is file reading, so it cannot run commands or edit files. Its findings are in `.kiro/reviews/gravedigger-01.md`.
- Hooks in `.kiro/hooks/`: run tests when `core/`, the function or `netlify/lib/` changes, check colour contrast when a CSS or HTML file in `web/` changes, and run the claims check when this README or the bench results change. These are IDE hooks; in the headless CLI runs, the necromancer agent hooks above did that job.
- MCP: the `fetch` server (`uvx mcp-server-fetch`) is configured in `.kiro/settings/mcp.json` and in the necromancer agent. The logs do not show it being called; the feeds and the benchmark were fetched through the app's own `safeFetch`.
- Property-based tests: 15 correctness properties from `design.md`, written with fast-check at 200 runs each (for example: encode then decode returns the identical frame, every page is at most 2,048 bytes, every SSRF-blocked range stays blocked, and the body text across all story pages equals the extracted text for any deck where no story hits the 99-subpage cap). The logs report that no property found a real bug. An RSS fixture test did catch one: a double-escaped summary left a literal `<p>` in the text. A deliberate mutation check confirmed that the SSRF property catches a broken range.
- Logs: every Kiro run is saved in `kiro-logs/`: `01-spec.log`, `02-build-core.log`, `03-build-function-cli.log`, `04-build-web-ui.log`, `05-benchmark.log`, `06-readme.log`, `07-gravedigger.log` (the review), `08-fix-audit.log` (the fixes for it), `09-fix-fastext-wrap.log` (Fastext labels kept on one line), `10-readme-refresh.log` (a README update) and `11-readme-demo-link.log` (the demo video link).

## Known limits

- Non-Latin scripts become `?`. Teletext G0 is close to ASCII, so a Bengali or Devanagari headline turns into a run of question marks. Accented Latin letters become their base letters.
- Pages built in the browser by JavaScript give little or no text, because the compiler reads the HTML document only. Sites that refuse unknown clients fail (two did in the benchmark).
- Reading stops at 3 MB; the source size then shows as "3 MB or more".
- A deck holds at most 399 stories, and the preloaded deck keeps 19. Stories left out are counted on page 500.
- A story longer than 99 subpages (about 73,000 characters) is cut: its last subpage says the text continues at the source, and page 500 lists it with the number of characters dropped.
- Preloaded headlines are only as fresh as the last deploy; there is no scheduled rebuild.
- With scanlines on, red on black averages 4.59:1, but the darkened pixel rows themselves fall below 4.5:1. Scanlines are off by default.
- The screen reader check used Chrome's accessibility tree, not VoiceOver or NVDA.
- `netlify dev` has not been shown to work with this project: in the task 18 check it hung, and Tune in was tested through a local server calling the same function handler instead.

## Run it

Needs Node 22 or later (`engines` in `package.json`; Netlify builds with `NODE_VERSION = "22"`).

```sh
npm install
npm test                                   # unit and property-based tests
node cli/teletext.mjs https://example.com  # print pages in the terminal (--page 101, --all)
npm run build:decks                        # rebuild web/decks/default.json from the three feeds
npm run bench                              # rerun the benchmark over bench-sites.txt
npm run claims                             # check README numbers against bench/results.json
node scripts/first-visit-bytes.mjs         # measure what a first visit to the live site transfers
```

To view the site locally, serve `web/` with any static server, for example `python3 -m http.server -d web 8000`. The preloaded deck works that way. Tune in needs the function; `netlify dev` is the usual way to run it locally, but it is untested here (see Known limits).

## Deploy

`netlify.toml` publishes `web/`, serves functions from `netlify/functions/`, sets Node 22 and runs `npm run build:decks` as the build command, so every deploy fetches fresh headlines.

```sh
npx netlify-cli deploy --build --prod
```

Or connect the repository in Netlify; the same settings apply.

## License

MIT. See [LICENSE](LICENSE).
