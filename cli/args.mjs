// Command-line arguments for cli/teletext.mjs. Pure.
import { parseArgs as nodeParseArgs } from 'node:util';

export const USAGE = `Usage:
  node cli/teletext.mjs URL [--page N] [--all] [--ascii] [--no-color]
  node cli/teletext.mjs --deck out.json URL [URL...] [--max 19] [--label NAME ...]
  node cli/teletext.mjs --bench bench-sites.txt

  --page N     print page N (100-899), all its subpages. Default: 100
  --all        print every page
  --ascii      draw mosaics as # instead of Unicode sextants
  --no-color   plain text, no ANSI colour
  --deck FILE  write a preloaded deck from one or more URLs
  --max N      stories to page in a deck (default 19, one index subpage)
  --label NAME neutral source name shown instead of the feed's own title;
               give one per URL, in the same order
  --bench FILE compile every URL in FILE (one per line) and write
               bench/results.json and bench/README.md`;

export class UsageError extends Error {}

const int = (v, name, min, max) => {
  if (!/^\d+$/.test(v) || +v < min || +v > max) throw new UsageError(`${name} must be a whole number from ${min} to ${max}`);
  return +v;
};

/** argv (without node and script) -> {mode: 'help'|'print'|'deck', ...}. Throws UsageError. */
export function parseArgs(argv) {
  let parsed;
  try {
    parsed = nodeParseArgs({
      args: argv,
      allowPositionals: true,
      options: {
        page: { type: 'string' }, all: { type: 'boolean' }, ascii: { type: 'boolean' },
        'no-color': { type: 'boolean' }, deck: { type: 'string' }, max: { type: 'string' },
        label: { type: 'string', multiple: true }, bench: { type: 'string' },
        help: { type: 'boolean', short: 'h' },
      },
    });
  } catch (e) {
    throw new UsageError(e.message);
  }
  const { values: v, positionals: urls } = parsed;
  if (v.help) return { mode: 'help' };
  if (v.bench !== undefined) {
    if (!v.bench) throw new UsageError('--bench needs a site list file');
    if (urls.length || Object.keys(v).length > 1) throw new UsageError('--bench takes only the site list file');
    return { mode: 'bench', file: v.bench };
  }
  if (!urls.length) throw new UsageError('give at least one URL');

  if (v.deck !== undefined) {
    if (!v.deck) throw new UsageError('--deck needs an output file');
    if (v.page !== undefined || v.all) throw new UsageError('--page and --all do not apply to --deck');
    const labels = v.label ?? [];
    if (labels.length && labels.length !== urls.length) throw new UsageError(`give one --label per URL (${urls.length} URLs, ${labels.length} labels)`);
    if (labels.some((l) => !l.trim())) throw new UsageError('--label must not be empty');
    return { mode: 'deck', out: v.deck, urls, max: v.max === undefined ? 19 : int(v.max, '--max', 1, 399), labels };
  }
  if (urls.length > 1) throw new UsageError('print mode takes one URL');
  if (v.max !== undefined) throw new UsageError('--max applies to --deck only');
  if (v.label !== undefined) throw new UsageError('--label applies to --deck only');
  if (v.page !== undefined && v.all) throw new UsageError('use --page or --all, not both');
  return {
    mode: 'print', url: urls[0], all: Boolean(v.all),
    page: v.page === undefined ? 100 : int(v.page, '--page', 100, 899),
    ascii: Boolean(v.ascii), color: !v['no-color'],
  };
}
