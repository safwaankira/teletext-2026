## Claims that are unproven, overstated or inaccurate

- [x] **"Nothing waits on the network."** Page 100 waits for a fetch of `decks/default.json`, which is 23,688 bytes. The request is same-origin and preloaded, but it is still a network request.
  - Fixed: README now says page 100 renders from a small same-origin deck preloaded with the page, with no wait on outside sites.
- [x] **Arif's case: "a page under 2 KB loads."** He never downloads a single 2 KB page. A first visit fetches about 69.9 KB before compression: the HTML, CSS and JS files plus the full deck, going by file sizes on disk. A Tune-in request returns the whole deck for that site, and that response size has never been measured. The benchmark discloses its 5-story subset, but this sentence implies a 2 KB download.
  - Fixed: README states the measured first-visit transfer (21,398 compressed body bytes plus headers, `scripts/first-visit-bytes.mjs`, 2026-12-04) and one measured Tune-in response (21,144 bytes), and says a single 2 KB page is never downloaded alone.
- [x] **"A news homepage of several megabytes."** The measured HTML ranges from 0.37 to 1.56 MB, and the repo doesn't measure full page weight with images and scripts. The claim has no source.
  - Fixed: Replaced with the measured benchmark range, tagged so `claims-check` verifies it.
- [x] **"`npm run claims` checks every benchmark number."** The checker only looks at tagged numbers and numbers with a comma, a decimal point or a unit. "10 sites", "2 failed", "7 sites", "first 5 story pages", 401 and 403 are not checked. They are correct today, but "every" is overstated.
  - Fixed: README now describes exactly which numbers the script checks and which it does not.
- [x] **"Use `netlify dev`" for Tune in.** That route was never shown to work. `netlify dev` hung in task 18 and wasn't re-run in task 22 (`tasks.md`).
  - Fixed: README says `netlify dev` is untested here and lists it under Known limits.
- [x] **"`gravedigger` is a read-only reviewer."** Its `tools` list includes `shell`. Only the missing approval in headless mode kept it read-only. Run with `--trust-all-tools`, it could run any command.
  - Fixed: `shell` removed from `tools` in `gravedigger.json` (and `execute_bash` from the `.bak`); its only tool is `read`.
- [x] **The function "stores nothing"** (also in the UI copy, see below). Successful responses send `Cache-Control: public, max-age=300` (`compile.mjs`), so browsers, and possibly Netlify's CDN, can keep compiled decks for 5 minutes.
  - Fixed: README, `compile.mjs` comment and `design.md` now say nothing personal is stored, URLs are not logged, and results may be cached for 5 minutes.
- [x] **"Body text across all subpages equals the extracted text."** P10 only holds when no story hits the 99-subpage cap (`fc.pre(deck.truncatedPages.length === 0)`). Known limits doesn't mention that cap.
  - Fixed: README states the 99-subpage condition; the cap is in Known limits.
- [x] **"Fastext: ... link page."** That's only true on story pages. On page 100 and page 500 blue opens Sources, and on link pages yellow opens Story (`FASTEXT` in `core/layout.mjs`).
  - Fixed: README describes the keys per page kind, matching `FASTEXT` in `core/layout.mjs`.
- [x] **IDE hook scope.** `test-on-core-save` watches `core/**` and `netlify/functions/**`, but the guard and fetch code are in `netlify/lib/`, which no hook watches. The contrast hook watches only `.css` and `.html`.
  - Fixed: `test-on-core-save` now also watches `netlify/lib/**/*.mjs`; README says the contrast hook covers CSS and HTML only.
- [x] **"Every colour pair meets WCAG AA."** True with scanlines off. With scanlines on, red on black is 4.59:1 only on average (`style.css` comment); the darkened pixel rows are lower.
  - Fixed: README says "with scanlines off (the default)"; Known limits covers the scanline rows.
- [x] **"Needs Node 22."** Nothing pins it. `package.json` has no `engines` field, and `netlify.toml` sets no Node version.
  - Fixed: `engines: {node: ">=22"}` in `package.json`, `NODE_VERSION = "22"` in `netlify.toml`.
- [x] **The live URL.** The only evidence is `06-readme.log`, which says the site answered with status 200. I couldn't check it in this run.
  - Fixed: Checked on 2026-12-04: the site and the compile function both answered 200.
- [x] **"Built by the Kiro CLI" leaves out the orchestrator.** The orchestration notes show Claude Code drove the Kiro runs and handled git and deploy, and the steering, requirements, agents and hooks were written before Kiro started. The README says only that `requirements.md` was written first.
  - Fixed: README now says Claude Code orchestrated the headless runs and did git, GitHub and the deploy, Kiro wrote design, tasks, code, tests, benchmark and README, and the steering, requirements, agents and hooks were written before the build.
- [x] **Log list.** The README names `01` to `06`, but `07-gravedigger.log` now exists.
  - Fixed: README lists logs 01 to 08.
- [x] **Arif.** He is described as a real person. If he's a persona, say so, to stay clear of product.md's "no fake testimonials" rule.
  - Fixed: README says Arif is a persona.

## Web copy against product.md

- [x] **No em dashes, gradients or lorem ipsum.** `test/style.test.mjs` checks `index.html` and `style.css`. I read the strings in `app.mjs`, `tune.mjs`, `nav.mjs` and `render.mjs` myself and found none, but no test covers JS strings. `toG0` turns em dashes in feed text into `-`.
- [x] **No logos or brand names in the shell.** Deck labels are neutral ("World news", "India news", "Tech news"). The README names news sites only in the benchmark.
- [x] **Authentic look and feel.** 40x24 grid, the 8 colours, double height, the mosaic band, the ticking counter, scanlines off by default, and Fastext buttons and keys.
- [x] **Payoff first.** Page 100 shows on load (53 ms in the task 17 check), and found pages land after 600 ms (`FOUND_MS`).
- [x] **Honest numbers.** Page and source bytes in the status bar are measured. The index and page 500 show a labelled total of the 3 sources, and the fallback page shows "Source not measured".
- [x] **Accessible.** Real DOM text, mosaics hidden from screen readers, a skip link, a "Searching for page N" announcement, controls at least 44 px tall, and axe finding no violations at 1280 px and 375 px (task 20).
- [x] **"Nothing is stored." and "No accounts, no cookies, nothing stored."** (the Tune-in hint and the footer in `index.html`). These conflict with the 5-minute public cache described above. Either say "Nothing is saved; results may be cached for 5 minutes", or send `no-store`.
  - Fixed: `index.html` now says nothing personal is stored and results may be cached for 5 minutes.
- [x] **"Live headlines."** The deck only changes when the site is deployed (`netlify.toml` build command), and there's no scheduled rebuild. Headlines get older until the next deploy.
  - Fixed: README and the `index.html` footer say headlines are refreshed on each deploy; Known limits says there is no scheduled rebuild.
- [x] **Brand names in deck content (decide whether this is allowed).** Page 500 and the link pages show feed URLs such as `feeds.bbci.co.uk` and `hnrss.org`, and headlines can contain brand names ("BBC boss warns...", noted in `04-build-web-ui.log`). The Tune-in success message shows the site's host name.
  - Fixed: Decision: brand names inside headline content and source URLs on page 500 and link pages are attribution, not UI chrome, so they stay.
