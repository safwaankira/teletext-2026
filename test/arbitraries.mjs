// Shared fast-check generators (design.md, Testing strategy).
import fc from 'fast-check';

/** One printable G0 character other than space (0x21-0x7E). */
export const g0Char = fc.integer({ min: 0x21, max: 0x7e }).map((c) => String.fromCharCode(c));

/** A word of G0 characters, lengths spread evenly over [min, max]. */
export const g0Word = (min = 1, max = 20) =>
  fc.string({ unit: g0Char, minLength: min, maxLength: max, size: 'max' });

export const longWord = g0Word(40, 200);

/**
 * Words of length 1-60 (about 10% are 40+) joined by single spaces.
 * `size` controls how many words fast-check tends to generate.
 */
export const g0Text = ({ minWords = 0, maxWords = 40, size = 'medium' } = {}) =>
  fc
    .array(
      fc.oneof({ weight: 9, arbitrary: g0Word(1, 39) }, { weight: 1, arbitrary: g0Word(40, 60) }),
      { minLength: minWords, maxLength: maxWords, size },
    )
    .map((words) => words.join(' '));

const httpUrl = fc.webUrl().map((u) => new URL(u).href);

/** A Doc story as plain data. */
export const story = ({ maxWords = 40, size = 'medium', titleWords = 12 } = {}) =>
  fc.record({
    title: g0Text({ maxWords: titleWords, size: 'small' }),
    text: g0Text({ maxWords, size }),
    link: fc.option(httpUrl, { nil: null }),
  });

/** A Doc as plain data with 0..maxStories stories. */
export const doc = (maxStories = 30, { minStories = 0, maxWords = 30, size = 'max' } = {}) =>
  fc.record({
    kind: fc.constantFrom('html', 'rss', 'atom'),
    title: g0Text({ maxWords: 6, size: 'small' }),
    stories: fc.array(story({ maxWords, size: 'small' }), { minLength: minStories, maxLength: maxStories, size }),
    dropped: fc.nat({ max: 5 }),
  });

/** 24 rows of 40 code units in 0x00-0x7F, fully random. */
export const anyFrame = fc.array(
  fc.string({
    unit: fc.integer({ min: 0, max: 0x7f }).map((c) => String.fromCharCode(c)),
    minLength: 40,
    maxLength: 40,
  }),
  { minLength: 24, maxLength: 24 },
);

const MESSY_PIECES = [
  '&amp;', '&lt;', '&gt;', '&quot;', '&#39;', '&#8217;', '&#x201C;', '&#x1F600;', '&nbsp;',
  '&eacute;', '&bogus;', '&#0;', '&#xD800;', '&#99999999;', '&', '&#', '&#x;',
  '<b>', '</p>', '<a href="x">', '<br/>', '<!-- c -->', '<![CDATA[', ']]>',
  '\u201C', '\u201D', '\u2018', '\u2019', '\u2014', '\u2013', '\u2026', '\u00A0',
  '\u00E9', 'e\u0301', '\u00DF', '\u00C6', '\u0153', '\u00F8', '\u0142', '\u20AC',
  '\u{1F600}', '\u{1F468}\u200D\u{1F469}', '\u0995\u09B2', '\u4E2D', '\t', '\n', '\r\n', '\u0000', '\u007F',
  '\uD800', '\uFEFF', '\u00AD', '  ', ' ',
];

/** Arbitrary text mixed with entities, tags, typographic punctuation, accents and emoji. */
export const messyText = fc
  .array(fc.oneof(fc.string({ unit: 'binary' }), fc.constantFrom(...MESSY_PIECES)), { maxLength: 20 })
  .map((parts) => parts.join(''));
