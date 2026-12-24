/**
 * lightningcss recurses once for each block a file nests, on the native stack. Running out there
 * ends the whole process: no worker limit or try/catch contains it, so one small file would stop
 * the service. Stylesheets don't come near this depth, so deeper ones never reach the parser.
 */
export const MAX_CSS_DEPTH = 128;

const NAME = String.raw`(?:[-_a-zA-Z0-9\u0080-\uFFFF]|\\(?:[0-9a-fA-F]{1,6}[ \n\t]?|[^\n0-9a-fA-F]))`;

/**
 * The CSS tokens that decide whether a bracket opens or closes a block. Comments and strings are
 * taken whole. A number is taken with its unit, so "1url(" isn't read as "url(". A name is taken
 * with its "#" or "@", which also stops it being "url(". Anything else goes one character at a time.
 */
const TOKEN = new RegExp(
  [
    String.raw`\/\*[\s\S]*?(?:\*\/|$)`,
    String.raw`"(?:\\[\s\S]|[^"\\\n])*"?`,
    String.raw`'(?:\\[\s\S]|[^'\\\n])*'?`,
    String.raw`<!--`,
    String.raw`[+-]?(?:\d*\.)?\d+(?:[eE][+-]?\d+)?${NAME}*`,
    String.raw`(?<prefix>[#@]?)(?<name>${NAME}+)(?<paren>\()?`,
    String.raw`[\s\S]`,
  ].join('|'),
  'gy',
);

/** What follows "url(" when it is a url token, not a function: everything up to the first ")". */
const URL_REST = /[ \n\t]*(?!["' \n\t])(?:\\[\s\S]|[^)\\])*\)?/y;

const CLOSER: Record<string, string> = { '{': '}', '(': ')', '[': ']' };

/** A name with its escapes read, so that "u\72 l" is "url" here as it is to the parser. */
function unescapeName(name: string): string {
  return name.replace(
    /\\(?:([0-9a-fA-F]{1,6})[ \n\t]?|([\s\S]))/g,
    (_match, hex: string | undefined, character: string | undefined) =>
      hex === undefined
        ? (character ?? '')
        : String.fromCodePoint(Math.min(Number.parseInt(hex, 16), 0x10ffff)),
  );
}

/**
 * Whether a CSS file ever has more than MAX_CSS_DEPTH blocks open: `{`, `(` and `[`, counted as
 * the CSS syntax spec tokenizes them. A closer that doesn't match the innermost open block closes
 * nothing, so it can't be used to hide depth.
 */
export function nestsTooDeeply(css: string): boolean {
  const text = css.replace(/\r\n?|\f/g, '\n').replaceAll('\0', '\uFFFD');
  const open: string[] = [];
  const token = new RegExp(TOKEN);
  for (let match = token.exec(text); match !== null; match = token.exec(text)) {
    const [matched] = match;
    const { prefix, name, paren } = match.groups ?? {};
    if (paren !== undefined && prefix === '' && unescapeName(name ?? '').toLowerCase() === 'url') {
      URL_REST.lastIndex = token.lastIndex;
      // No match: a quoted url, which is an ordinary function and opens a block.
      if (URL_REST.test(text)) {
        token.lastIndex = URL_REST.lastIndex;
        continue;
      }
    }
    const opener = paren ?? matched;
    const closer = CLOSER[opener];
    if (closer !== undefined) {
      open.push(closer);
      if (open.length > MAX_CSS_DEPTH) return true;
    } else if (matched === open.at(-1)) {
      open.pop();
    }
  }
  return false;
}
