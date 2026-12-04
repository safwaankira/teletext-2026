---
inclusion: always
---
# Structure
- /core  pure engine (extract, layout, encode, pages)
- /web   index.html, style.css, app.mjs, decks/
- /netlify/functions/compile.mjs
- /cli/teletext.mjs
- /bench  bench script output: bench/results.json, bench/README.md
- /scripts/claims-check.mjs  checks README numbers against bench/results.json
- /test  unit + property-based tests
Keep files small. Every README claim maps to a file, a test or a bench result.
