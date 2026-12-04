# Requirements: Teletext 2026 core engine and app

## Introduction
Compile any web page or RSS feed into Teletext pages (40x24, Teletext colour set, 3-digit page numbers) and browse them in a TV-style web UI.

### Requirement 1: Extraction
**User story:** As Arif, I want the readable part of a page, not menus and ads.
1. WHEN given HTML THEN the system SHALL extract the title, headlines (h1-h3, article titles) and main paragraph text, dropping script, style, nav, footer, aside and forms.
2. WHEN given RSS or Atom THEN the system SHALL extract each item's title, summary and link.
3. The system SHALL decode HTML entities and normalise whitespace; characters outside the Teletext G0 set SHALL be transliterated (e.g. curly quotes to straight, accented letters to base letters) or replaced with "?".

### Requirement 2: Layout
1. Every frame SHALL have exactly 24 rows of exactly 40 character cells.
2. Row 0 SHALL be the header (page number, service name, clock); row 23 SHALL be the Fastext row.
3. Word wrap SHALL never split a word shorter than 40 characters; longer words SHALL be hard-split.
4. Text that does not fit SHALL continue on subpages (e.g. 101/1, 101/2), never be silently dropped.

### Requirement 3: Pages and links
1. Page 100 SHALL be the index listing up to 19 headlines, each with its page number.
2. Page numbers SHALL be unique, within 100-899, and every page number shown on any page SHALL resolve to an existing page (no dangling links).
3. Fastext red/green/yellow/blue SHALL link to index, next story, previous story and the source link page.

### Requirement 4: Encoding (property-based)
1. encode then decode SHALL return the identical frame for any frame (round trip).
2. Each encoded page SHALL be at most 2048 bytes.
3. For any input text, the concatenated body text of all pages (whitespace normalised) SHALL equal the normalised extracted text (nothing lost, nothing invented).

### Requirement 5: Compile function
1. GIVEN a public http(s) URL THEN the function SHALL return pages plus the measured source byte size and each page's byte size.
2. The function SHALL refuse private, loopback, link-local and non-http(s) URLs, time out after 8 s and stop reading after 3 MB.

### Requirement 6: UI
1. On load page 100 SHALL show from a preloaded deck without a network wait.
2. Typing 3 digits SHALL jump to that page with a ticking page counter; arrow keys move between subpages; R/G/Y/B keys trigger Fastext.
3. A "Tune in" box SHALL compile any pasted URL via the function.
4. Each page SHALL show its byte size next to the source page's byte size.
5. Text SHALL be real DOM text, AA contrast, usable at 375 px and by keyboard only.

### Requirement 7: Measured benchmark
1. The CLI SHALL compile every URL in bench-sites.txt and write bench/results.json with source bytes (HTML document only, and noted as such), Teletext bytes for index + first 5 stories, and the reduction ratio, plus date and failures.
