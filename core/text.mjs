// Text normalisation to the Teletext G0 set (rendered as printable ASCII). Pure.
// Re-exported by extract.mjs.

const LATIN1 = (
  'nbsp iexcl cent pound curren yen brvbar sect uml copy ordf laquo not shy reg macr ' +
  'deg plusmn sup2 sup3 acute micro para middot cedil sup1 ordm raquo frac14 frac12 frac34 iquest ' +
  'Agrave Aacute Acirc Atilde Auml Aring AElig Ccedil Egrave Eacute Ecirc Euml Igrave Iacute Icirc Iuml ' +
  'ETH Ntilde Ograve Oacute Ocirc Otilde Ouml times Oslash Ugrave Uacute Ucirc Uuml Yacute THORN szlig ' +
  'agrave aacute acirc atilde auml aring aelig ccedil egrave eacute ecirc euml igrave iacute icirc iuml ' +
  'eth ntilde ograve oacute ocirc otilde ouml divide oslash ugrave uacute ucirc uuml yacute thorn yuml'
).split(' ');

const ENTITIES = new Map([
  ['amp', '&'], ['lt', '<'], ['gt', '>'], ['quot', '"'], ['apos', "'"],
  ...LATIN1.map((name, i) => [name, String.fromCharCode(0xa0 + i)]),
  ['OElig', '\u0152'], ['oelig', '\u0153'], ['Scaron', '\u0160'], ['scaron', '\u0161'],
  ['Yuml', '\u0178'], ['fnof', '\u0192'], ['circ', '\u02c6'], ['tilde', '\u02dc'],
  ['ensp', '\u2002'], ['emsp', '\u2003'], ['thinsp', '\u2009'], ['zwnj', '\u200c'],
  ['zwj', '\u200d'], ['lrm', '\u200e'], ['rlm', '\u200f'], ['ndash', '\u2013'],
  ['mdash', '\u2014'], ['lsquo', '\u2018'], ['rsquo', '\u2019'], ['sbquo', '\u201a'],
  ['ldquo', '\u201c'], ['rdquo', '\u201d'], ['bdquo', '\u201e'], ['dagger', '\u2020'],
  ['Dagger', '\u2021'], ['bull', '\u2022'], ['hellip', '\u2026'], ['permil', '\u2030'],
  ['prime', '\u2032'], ['Prime', '\u2033'], ['lsaquo', '\u2039'], ['rsaquo', '\u203a'],
  ['oline', '\u203e'], ['frasl', '\u2044'], ['euro', '\u20ac'], ['trade', '\u2122'],
  ['larr', '\u2190'], ['uarr', '\u2191'], ['rarr', '\u2192'], ['darr', '\u2193'],
  ['minus', '\u2212'], ['hyphen', '\u2010'], ['dash', '\u2010'], ['rupee', '\u20b9'],
]);

// Windows-1252 code points that browsers substitute for numeric references 128-159.
const CP1252 = {
  0x80: 0x20ac, 0x82: 0x201a, 0x83: 0x0192, 0x84: 0x201e, 0x85: 0x2026, 0x86: 0x2020, 0x87: 0x2021,
  0x88: 0x02c6, 0x89: 0x2030, 0x8a: 0x0160, 0x8b: 0x2039, 0x8c: 0x0152, 0x8e: 0x017d, 0x91: 0x2018,
  0x92: 0x2019, 0x93: 0x201c, 0x94: 0x201d, 0x95: 0x2022, 0x96: 0x2013, 0x97: 0x2014, 0x98: 0x02dc,
  0x99: 0x2122, 0x9a: 0x0161, 0x9b: 0x203a, 0x9c: 0x0153, 0x9e: 0x017e, 0x9f: 0x0178,
};

function fromCode(n) {
  if (CP1252[n]) return String.fromCodePoint(CP1252[n]);
  if (!Number.isFinite(n) || n === 0 || n > 0x10ffff || (n >= 0xd800 && n <= 0xdfff)) return '\ufffd';
  return String.fromCodePoint(n);
}

/** Decode numeric references and the named table. Unknown names stay literal. */
export function decodeEntities(s) {
  return String(s).replace(/&(?:#(\d{1,8})|#[xX]([0-9a-fA-F]{1,8})|([A-Za-z][A-Za-z0-9]{1,31}));/g, (m, dec, hex, name) => {
    if (dec !== undefined) return fromCode(parseInt(dec, 10));
    if (hex !== undefined) return fromCode(parseInt(hex, 16));
    return ENTITIES.has(name) ? ENTITIES.get(name) : m;
  });
}

// Fixed transliteration table, applied before NFKD.
const MAP = new Map(Object.entries({
  '\u2018': "'", '\u2019': "'", '\u201a': "'", '\u201b': "'", '\u2032': "'", '\u2039': "'", '\u203a': "'",
  '\u201c': '"', '\u201d': '"', '\u201e': '"', '\u201f': '"', '\u2033': '"', '\u00ab': '"', '\u00bb': '"',
  '\u2010': '-', '\u2011': '-', '\u2012': '-', '\u2013': '-', '\u2014': '-', '\u2015': '-', '\u2212': '-',
  '\u2026': '...', '\u00df': 'ss', '\u1e9e': 'SS', '\u00e6': 'ae', '\u00c6': 'AE', '\u0153': 'oe', '\u0152': 'OE',
  '\u00f8': 'o', '\u00d8': 'O', '\u0142': 'l', '\u0141': 'L', '\u0111': 'd', '\u0110': 'D', '\u00f0': 'd',
  '\u00d0': 'D', '\u00fe': 'th', '\u00de': 'TH', '\u0131': 'i', '\u20ac': 'EUR', '\u00a3': 'GBP',
  '\u20b9': 'Rs', '\u00d7': 'x', '\u00f7': '/', '\u2044': '/', '\u2022': '*', '\u00b7': '.', '\u00a9': '(c)',
  '\u00ae': '(R)', '\u2028': ' ', '\u2029': ' ',
}));

/**
 * Transliterate to printable G0 (0x20-0x7E) and normalise whitespace.
 * Leftover code points become one "?" each; controls become spaces; invisible
 * format characters (soft hyphen, zero-width joiners, BOM) are removed.
 */
export function toG0(s) {
  let mapped = '';
  for (const ch of String(s)) {
    if (MAP.has(ch)) mapped += MAP.get(ch);
    else if (/\p{Zs}/u.test(ch)) mapped += ' ';
    else mapped += ch;
  }
  const stripped = mapped.normalize('NFKD').replace(/\p{M}/gu, '').replace(/\p{Cf}/gu, '');
  let out = '';
  for (const ch of stripped) {
    const c = ch.codePointAt(0);
    if (c >= 0x20 && c <= 0x7e) out += ch;
    else if (/\p{Cc}/u.test(ch)) out += ' ';
    else if (MAP.has(ch)) out += MAP.get(ch); // characters NFKD produced, for example U+2044
    else out += '?';
  }
  return norm(out);
}

/** Collapse whitespace runs to one space and trim. */
export function norm(s) {
  return String(s).replace(/\s+/g, ' ').trim();
}
