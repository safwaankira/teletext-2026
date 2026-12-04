// Frame <-> compact printable string. Pure.
//
// Cell 0x20-0x7D -> itself; 0x7E -> "~~"; 0x00-0x1F -> "~" + (0x40 + code); 0x7F -> "~?".
// Trailing spaces of each row are dropped; rows are joined with "\n".

export const ROWS = 24;
export const COLS = 40;

function checkFrame(frame) {
  if (!Array.isArray(frame) || frame.length !== ROWS) {
    throw new TypeError(`frame must have ${ROWS} rows`);
  }
  frame.forEach((row, r) => {
    if (typeof row !== 'string' || row.length !== COLS) {
      throw new TypeError(`row ${r} must be a string of ${COLS} cells`);
    }
  });
}

function encodeRow(row, r) {
  const end = row.replace(/ +$/, '').length;
  let out = '';
  for (let i = 0; i < end; i++) {
    const c = row.charCodeAt(i);
    if (c < 0x20) out += '~' + String.fromCharCode(0x40 + c);
    else if (c === 0x7e) out += '~~';
    else if (c === 0x7f) out += '~?';
    else if (c < 0x7f) out += row[i];
    else throw new TypeError(`cell code 0x${c.toString(16)} out of range at row ${r}, col ${i}`);
  }
  return out;
}

/** Encoded form of each of the 24 rows (the `rows` field of deck JSON). */
export function encodeRows(frame) {
  checkFrame(frame);
  return frame.map(encodeRow);
}

export function encodeFrame(frame) {
  return encodeRows(frame).join('\n');
}

/** Measured UTF-8 byte length of the encoded frame. */
export function frameBytes(frame) {
  return new TextEncoder().encode(encodeFrame(frame)).length;
}

function decodeError(msg, row, col) {
  const err = new TypeError(`decodeFrame: ${msg} at row ${row}, col ${col}`);
  err.row = row;
  err.col = col;
  return err;
}

function decodeRow(enc, r) {
  let out = '';
  for (let i = 0; i < enc.length; i++) {
    const col = out.length;
    if (col >= COLS) throw decodeError(`row longer than ${COLS} cells`, r, col);
    const c = enc.charCodeAt(i);
    if (c === 0x7e) {
      if (i + 1 >= enc.length) throw decodeError('unterminated escape', r, col);
      const e = enc.charCodeAt(++i);
      if (e === 0x7e) out += '~';
      else if (e === 0x3f) out += '\x7f';
      else if (e >= 0x40 && e <= 0x5f) out += String.fromCharCode(e - 0x40);
      else throw decodeError(`unknown escape "~${enc[i]}"`, r, col);
    } else if (c >= 0x20 && c <= 0x7d) {
      out += enc[i];
    } else {
      throw decodeError(`invalid character code 0x${c.toString(16)}`, r, col);
    }
  }
  if (enc.endsWith(' ')) throw decodeError('trailing space is never encoded', r, out.length - 1);
  return out.padEnd(COLS, ' ');
}

/** Exact inverse of encodeFrame. Accepts the joined string or the 24-row array. */
export function decodeFrame(input) {
  let rows;
  if (Array.isArray(input)) {
    rows = input;
    rows.forEach((row, r) => {
      if (typeof row !== 'string' || row.includes('\n')) throw decodeError('row is not a single-line string', r, 0);
    });
  } else if (typeof input === 'string') {
    rows = input.split('\n');
  } else {
    throw new TypeError('decodeFrame: input must be a string or an array of rows');
  }
  if (rows.length !== ROWS) throw decodeError(`expected ${ROWS} rows, got ${rows.length}`, Math.min(rows.length, ROWS), 0);
  return rows.map(decodeRow);
}
