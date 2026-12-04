// Teletext Level 1 colour and attribute model. Pure: no DOM, no I/O.
// Used by the web renderer, the CLI renderer and the contrast property test.

export const ATTR = Object.freeze({
  BLACK: 0x00, RED: 0x01, GREEN: 0x02, YELLOW: 0x03,
  BLUE: 0x04, MAGENTA: 0x05, CYAN: 0x06, WHITE: 0x07,
  FLASH: 0x08, STEADY: 0x09, END_BOX: 0x0a, START_BOX: 0x0b,
  NORMAL: 0x0c, DOUBLE: 0x0d,
  MOS_BLACK: 0x10, MOS_RED: 0x11, MOS_GREEN: 0x12, MOS_YELLOW: 0x13,
  MOS_BLUE: 0x14, MOS_MAGENTA: 0x15, MOS_CYAN: 0x16, MOS_WHITE: 0x17,
  CONCEAL: 0x18, CONTIGUOUS: 0x19, SEPARATED: 0x1a,
  BLACK_BG: 0x1c, NEW_BG: 0x1d, HOLD: 0x1e, RELEASE: 0x1f,
});

const NAMES = ['black', 'red', 'green', 'yellow', 'blue', 'magenta', 'cyan', 'white'];
const HEX = ['#000000', '#FF0000', '#00FF00', '#FFFF00', '#0000FF', '#FF00FF', '#00FFFF', '#FFFFFF'];

// WCAG 2.x relative luminance.
function channel(v) {
  const c = v / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}
function luminance(hex) {
  const n = parseInt(hex.slice(1), 16);
  return 0.2126 * channel((n >> 16) & 255) + 0.7152 * channel((n >> 8) & 255) + 0.0722 * channel(n & 255);
}

export const PALETTE = Object.freeze(
  NAMES.map((name, i) => Object.freeze({ name, hex: HEX[i], luminance: luminance(HEX[i]) })),
);

/** WCAG contrast ratio between two palette indices (0-7). */
export function contrast(a, b) {
  const la = PALETTE[a].luminance;
  const lb = PALETTE[b].luminance;
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

const KEYS = ['fg', 'bg', 'mosaic', 'separated', 'double', 'flash', 'conceal'];

/**
 * Apply Teletext spacing-attribute semantics to one row.
 * Returns runs {text, start, cells, fg, bg, mosaic, separated, double, flash, conceal}.
 * `mosaic` is true when the run's cells are drawn as 2x3 sextants (text holds the
 * sextant codes); otherwise text is displayable characters. Control cells show as a
 * space, or as the held mosaic while hold is on in mosaic mode.
 */
export function rowRuns(row) {
  let fg = 7, bg = 0, mosaic = false, separated = false, double = false;
  let flash = false, conceal = false, hold = false;
  let held = 0x20, heldSep = false;
  const runs = [];
  let run = null;

  const resetHeld = () => { held = 0x20; heldSep = false; };

  for (let i = 0; i < row.length; i++) {
    const c = row.charCodeAt(i);
    let ch = 0x20, cellMosaic = false, cellSep = false;

    if (c >= 0x20) {
      ch = c;
      if (mosaic && (c & 0x20)) {
        cellMosaic = true; cellSep = separated;
        held = c; heldSep = separated;
      }
    } else {
      // Set-at attributes take effect in this cell.
      switch (c) {
        case ATTR.STEADY: flash = false; break;
        case ATTR.NORMAL: if (double) { double = false; resetHeld(); } break;
        case ATTR.CONCEAL: conceal = true; break;
        case ATTR.CONTIGUOUS: separated = false; break;
        case ATTR.SEPARATED: separated = true; break;
        case ATTR.BLACK_BG: bg = 0; break;
        case ATTR.NEW_BG: bg = fg; break;
        case ATTR.HOLD: hold = true; break;
        default: break;
      }
      if (hold && mosaic) { ch = held; cellMosaic = true; cellSep = heldSep; }
    }

    const cell = { fg, bg, mosaic: cellMosaic, separated: cellMosaic && cellSep, double, flash, conceal };
    if (run && KEYS.every((k) => run[k] === cell[k])) {
      run.text += String.fromCharCode(ch);
      run.cells++;
    } else {
      run = { text: String.fromCharCode(ch), start: i, cells: 1, ...cell };
      runs.push(run);
    }

    // Set-after attributes take effect from the next cell.
    if (c < 0x20) {
      if (c <= 0x07) {
        if (mosaic) { mosaic = false; resetHeld(); }
        fg = c; conceal = false;
      } else if (c >= 0x10 && c <= 0x17) {
        if (!mosaic) { mosaic = true; resetHeld(); }
        fg = c - 0x10; conceal = false;
      } else if (c === ATTR.FLASH) {
        flash = true;
      } else if (c === ATTR.DOUBLE) {
        if (!double) { double = true; resetHeld(); }
      } else if (c === ATTR.RELEASE) {
        hold = false;
      }
    }
  }
  return runs;
}
