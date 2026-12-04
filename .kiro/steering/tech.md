---
inclusion: always
---
# Tech

- Front end: plain HTML, CSS and ES modules in /web. No framework, no build step.
- Core engine in /core (pure ES modules, no DOM, no network): HTML/RSS text to Teletext frames. Modules: extract.mjs (readable text + headlines + links from HTML or RSS), layout.mjs (word wrap to 40 cols, paginate to 24 rows incl. header row 0 and Fastext row 24), encode.mjs (frame to compact string and back), pages.mjs (assign page numbers 100-899, build index page 100 and subpages, link map).
- Serverless: one Netlify Function /netlify/functions/compile.mjs: GET ?url=..., fetches with a 8 s timeout and 3 MB cap, refuses private/loopback/link-local hosts (SSRF guard), runs core, returns JSON {source:{url,bytes}, pages:[{num, rows:[...], bytes}]}. Caches nothing personal.
- Preloaded decks: web/decks/*.json generated at build time by the CLI from a few public RSS feeds, so the first screen never waits on the network.
- CLI: /cli/teletext.mjs URL -> prints pages to the terminal in ANSI colour; also runs the benchmark.
- Tests: node:test plus fast-check property-based tests in /test. `npm test`.
- Deploy: Netlify (netlify.toml: publish web, functions netlify/functions).
