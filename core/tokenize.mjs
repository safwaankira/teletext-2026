// Small tolerant tokenizer for HTML and XML. No DOM, never throws.
// Tokens: {type:'start', name, attrs, selfClosing} | {type:'end', name} | {type:'text', text, raw?, cdata?}
// Text is not entity-decoded here; callers decide (CDATA and raw text must not be decoded).

const RAW = new Set(['script', 'style', 'textarea', 'title', 'xmp', 'iframe', 'noembed', 'noframes', 'noscript', 'plaintext']);
const RCDATA = new Set(['textarea', 'title']);

const isSpace = (c) => c === 32 || (c >= 9 && c <= 13);
const isAlpha = (c) => (c >= 65 && c <= 90) || (c >= 97 && c <= 122);

export function tokenize(src, { xml = false } = {}) {
  src = String(src);
  const n = src.length;
  const tokens = [];
  let i = 0;
  let textStart = 0;
  const pushText = (end) => {
    if (end > textStart) tokens.push({ type: 'text', text: src.slice(textStart, end) });
  };

  while (i < n) {
    const lt = src.indexOf('<', i);
    if (lt < 0) break;
    const c1 = src.charCodeAt(lt + 1);

    if (src.startsWith('<!--', lt)) {
      pushText(lt);
      const end = src.indexOf('-->', lt + 4);
      i = textStart = end < 0 ? n : end + 3;
    } else if (src.startsWith('<![CDATA[', lt)) {
      pushText(lt);
      const end = src.indexOf(']]>', lt + 9);
      tokens.push({ type: 'text', text: src.slice(lt + 9, end < 0 ? n : end), cdata: true });
      i = textStart = end < 0 ? n : end + 3;
    } else if (c1 === 33 || c1 === 63) { // <! or <?
      pushText(lt);
      const end = src.indexOf('>', lt + 2);
      i = textStart = end < 0 ? n : end + 1;
    } else if (c1 === 47 && isAlpha(src.charCodeAt(lt + 2))) { // </name
      pushText(lt);
      let j = lt + 2;
      while (j < n && !isSpace(src.charCodeAt(j)) && src[j] !== '>' && src[j] !== '/') j++;
      const name = src.slice(lt + 2, j).toLowerCase();
      const end = src.indexOf('>', j);
      tokens.push({ type: 'end', name });
      i = textStart = end < 0 ? n : end + 1;
    } else if (isAlpha(c1)) {
      const tag = readStartTag(src, lt);
      if (!tag) { // unterminated tag at end of input is ignored
        pushText(lt);
        i = textStart = n;
        break;
      }
      pushText(lt);
      tokens.push(tag.token);
      i = textStart = tag.end;
      const name = tag.token.name;
      if (!xml && RAW.has(name) && !tag.token.selfClosing) {
        const re = new RegExp(`</${name}(?=[\\s/>]|$)`, 'gi');
        re.lastIndex = i;
        const m = re.exec(src);
        const stop = m ? m.index : n;
        if (stop > i) tokens.push({ type: 'text', text: src.slice(i, stop), raw: !RCDATA.has(name) });
        tokens.push({ type: 'end', name });
        const close = m ? src.indexOf('>', stop) : -1;
        i = textStart = close < 0 ? n : close + 1;
      }
    } else {
      i = lt + 1; // a literal "<" in text
    }
  }
  pushText(n);
  return tokens;
}

function readStartTag(src, lt) {
  const n = src.length;
  let j = lt + 1;
  while (j < n && !isSpace(src.charCodeAt(j)) && src[j] !== '>' && src[j] !== '/') j++;
  const name = src.slice(lt + 1, j).toLowerCase();
  const attrs = {};
  let selfClosing = false;
  for (;;) {
    while (j < n && isSpace(src.charCodeAt(j))) j++;
    if (j >= n) return null;
    if (src[j] === '>') { j++; break; }
    if (src[j] === '/') {
      if (src[j + 1] === '>') { selfClosing = true; j += 2; break; }
      j++;
      continue;
    }
    const k = j;
    j++; // the first character of a name may be "="
    while (j < n && !isSpace(src.charCodeAt(j)) && src[j] !== '>' && src[j] !== '/' && src[j] !== '=') j++;
    const aname = src.slice(k, j).toLowerCase();
    let value = '';
    let p = j;
    while (p < n && isSpace(src.charCodeAt(p))) p++;
    if (src[p] === '=') {
      p++;
      while (p < n && isSpace(src.charCodeAt(p))) p++;
      const q = src[p];
      if (q === '"' || q === "'") {
        const end = src.indexOf(q, p + 1);
        if (end < 0) return null;
        value = src.slice(p + 1, end);
        j = end + 1;
      } else {
        const s = p;
        while (p < n && !isSpace(src.charCodeAt(p)) && src[p] !== '>') p++;
        value = src.slice(s, p);
        j = p;
      }
    }
    if (!(aname in attrs)) attrs[aname] = value;
  }
  return { token: { type: 'start', name, attrs, selfClosing }, end: j };
}
