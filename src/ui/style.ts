// Colors and how to send them to the terminal.
// One calm palette: mostly grays, with color only where it carries meaning.

export interface Style {
  fg?: string;
  bg?: string;
  bold?: boolean;
  underline?: boolean;
}

export const C = {
  /** makeroom paints its own background, so it looks the same in every terminal, light theme or dark. */
  bg: '#16171d',
  text: '#d2d2d8',
  hi: '#f4f4f6',
  dim: '#8f8f99',
  faint: '#666672',
  track: '#3c3c44',
  dot: '#25262d',
  selBg: '#24252e',
  safe: '#6fcf97',
  safeDim: '#3f7d5c',
  ask: '#e8b65a',
  keep: '#6489b3',
  system: '#8d8d96',
  hidden: '#9182c4',
  bad: '#f07178',
  measuring: '#5f5f68',
};

export const ST = {
  text: { fg: C.text } as Style,
  hi: { fg: C.hi } as Style,
  bold: { fg: C.hi, bold: true } as Style,
  dim: { fg: C.dim } as Style,
  faint: { fg: C.faint } as Style,
  safe: { fg: C.safe } as Style,
  ask: { fg: C.ask } as Style,
  keep: { fg: C.keep } as Style,
  system: { fg: C.system } as Style,
  hidden: { fg: C.hidden } as Style,
  bad: { fg: C.bad } as Style,
};

export type ColorMode = 'truecolor' | '256' | '16' | 'none';

const TRUECOLOR_APPS = new Set(['iTerm.app', 'WezTerm', 'ghostty', 'vscode', 'Hyper', 'Tabby', 'WarpTerminal', 'zed', 'rio']);

export function detectColorMode(env: NodeJS.ProcessEnv = process.env, isTTY = !!process.stdout.isTTY): ColorMode {
  if ('NO_COLOR' in env && env.NO_COLOR !== '') return 'none';
  if (env.FORCE_COLOR === '0') return 'none';
  if (env.COLORTERM === 'truecolor' || env.COLORTERM === '24bit') return 'truecolor';
  if (TRUECOLOR_APPS.has(env.TERM_PROGRAM ?? '')) return 'truecolor';
  if (env.TERM === 'xterm-kitty' || env.TERM === 'xterm-ghostty' || env.KITTY_WINDOW_ID) return 'truecolor';
  if (!isTTY && !env.FORCE_COLOR) return 'none';
  if ((env.TERM ?? '').includes('256') || env.TERM_PROGRAM === 'Apple_Terminal') return '256';
  return '16';
}

function rgb(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

export function to256(r: number, g: number, b: number): number {
  if (Math.abs(r - g) < 12 && Math.abs(g - b) < 12) {
    if (r < 8) return 16;
    if (r > 246) return 231;
    return 232 + Math.round(((r - 8) / 238) * 23);
  }
  const q = (v: number) => (v < 48 ? 0 : v < 115 ? 1 : Math.min(5, Math.floor((v - 35) / 40)));
  return 16 + 36 * q(r) + 6 * q(g) + q(b);
}

const BASIC: [number, number, number][] = [
  [0, 0, 0], [205, 49, 49], [13, 188, 121], [229, 229, 16], [36, 114, 200], [188, 63, 188], [17, 168, 205], [229, 229, 229],
  [102, 102, 102], [241, 76, 76], [35, 209, 139], [245, 245, 67], [59, 142, 234], [214, 112, 214], [41, 184, 219], [255, 255, 255],
];

function to16(r: number, g: number, b: number): number {
  let best = 0;
  let bestD = Infinity;
  BASIC.forEach(([R, G, B], i) => {
    const d = (r - R) ** 2 + (g - G) ** 2 + (b - B) ** 2;
    if (d < bestD) {
      bestD = d;
      best = i;
    }
  });
  return best;
}

function colorCode(hex: string, mode: ColorMode, bg: boolean): string {
  const [r, g, b] = rgb(hex);
  if (mode === 'truecolor') return `${bg ? 48 : 38};2;${r};${g};${b}`;
  if (mode === '256') return `${bg ? 48 : 38};5;${to256(r, g, b)}`;
  const i = to16(r, g, b);
  return String((bg ? 40 : 30) + (i % 8) + (i >= 8 ? 60 : 0));
}

const cache = new Map<string, string>();

/** The escape code that switches the terminal to `s`, starting from plain text. */
export function sgr(s: Style | undefined, mode: ColorMode): string {
  if (!s || mode === 'none') {
    if (mode === 'none' && s?.bold) return '\x1b[1m';
    return '';
  }
  const key = `${mode}|${s.fg}|${s.bg}|${s.bold}|${s.underline}`;
  let out = cache.get(key);
  if (out === undefined) {
    const codes: string[] = [];
    if (s.bold) codes.push('1');
    if (s.underline) codes.push('4');
    // In 16-color terminals, dark grays and backgrounds look harsh, so only foregrounds are used.
    if (s.fg) codes.push(colorCode(s.fg, mode, false));
    if (s.bg && mode !== '16') codes.push(colorCode(s.bg, mode, true));
    out = codes.length ? `\x1b[${codes.join(';')}m` : '';
    cache.set(key, out);
  }
  return out;
}
