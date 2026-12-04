---
inclusion: always
---
# Product: Teletext 2026

Teletext (CEEFAX, 1974 to 2012) is dead. Teletext 2026 brings it back: paste any URL or RSS feed and a serverless compiler turns it into Teletext pages, 40 columns x 24 rows, under 2 KB each, that you flip through by typing 3-digit page numbers (100 to 899) exactly like a 1980s TV.

Category: Kiroween "Resurrection".

## Why it matters (impact)
Most of the web is heavy (the median news homepage is several MB). Teletext pages are tiny, fast on patchy 2G/3G, distraction free, and readable on any screen. Named first user: Arif, a delivery rider in Kolkata who reads the news on a budget phone with a 1.5 GB/day data cap and dead zones on the Metro; a 2 KB page loads where a 3 MB page does not.

## Rules for every screen
- Payoff first: on load, page 100 (index) is already showing with live headlines from preloaded feeds; typing 101 flips a page within 10 seconds of landing. No login, no install, no wallet.
- Authentic: 40x24 grid, the 8 Teletext colours, double-height headers, blocky mosaic graphics, a page counter that ticks while "searching", optional scanlines. Fastext coloured keys (red/green/yellow/blue) jump to linked pages.
- Honest numbers: every page shows its real byte size and the original page's real byte size, measured, never estimated.
- Accessible: real text in the DOM (screen readers work), WCAG AA contrast for all colour pairs used, works at 375 px (grid scales), full keyboard control.
- No em dashes, no gradient text, no lorem ipsum, no fake testimonials, no third-party logos or trademarks in the UI (say "a news site", not brand logos).
