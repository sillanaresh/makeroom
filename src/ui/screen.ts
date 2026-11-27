import { sliceWidth, width } from '../util/text.js';
import { C, sgr, type ColorMode, type Style } from './style.js';

/** A run of text in one style. */
export interface Seg {
  t: string;
  s?: Style;
}

/** One line on screen. `hit` names what a mouse click on this line means. */
export type Row = Seg[] & { hit?: string };

export const S = (t: string, s?: Style): Seg => ({ t, s });

export function row(segs: Seg[], hit?: string): Row {
  const r = segs as Row;
  if (hit) r.hit = hit;
  return r;
}

export function rowWidth(r: Seg[]): number {
  let w = 0;
  for (const s of r) w += width(s.t);
  return w;
}

/** Cuts or pads a line to exactly `w` columns. */
export function fitRow(r: Seg[], w: number, fill?: Style): Seg[] {
  const out: Seg[] = [];
  let used = 0;
  for (const s of r) {
    if (used >= w) break;
    const sw = width(s.t);
    if (used + sw <= w) {
      out.push(s);
      used += sw;
    } else {
      const cut = sliceWidth(s.t, w - used);
      out.push({ t: cut, s: s.s });
      used += width(cut);
    }
  }
  if (used < w) out.push({ t: ' '.repeat(w - used), s: fill });
  return out;
}

/** Left part, then right part pushed to the far edge of `w` columns. */
export function spread(left: Seg[], right: Seg[], w: number): Seg[] {
  const rw = rowWidth(right);
  const l = fitRow(left, Math.max(0, w - rw - 1));
  const gap = w - rowWidth(l) - rw;
  return [...l, S(' '.repeat(Math.max(0, gap))), ...right];
}

/** Adds a background to every part of a line. */
export function withBg(r: Seg[], bg: string): Seg[] {
  return r.map((s) => ({ t: s.t, s: { ...(s.s ?? {}), bg } }));
}

export function pad(n: number): Seg {
  return S(' '.repeat(Math.max(0, n)));
}

function toAnsi(r: Seg[], mode: ColorMode): string {
  // With 256 colors or more, every cell gets makeroom's background, then the rest of the line is filled too.
  const paint = mode === 'truecolor' || mode === '256';
  let out = '';
  let last = '';
  for (const s of r) {
    const code = sgr(paint ? { ...s.s, bg: s.s?.bg ?? C.bg } : s.s, mode);
    if (code !== last) {
      out += '\x1b[0m' + code;
      last = code;
    }
    out += s.t;
  }
  if (paint) out += '\x1b[0m' + sgr({ bg: C.bg }, mode) + '\x1b[K';
  return out + '\x1b[0m';
}

/**
 * Draws full screens, but only sends the lines that changed since the last
 * frame, wrapped in a synchronized update so the screen never flickers.
 */
export class Renderer {
  private prev: string[] = [];

  constructor(
    private write: (s: string) => void,
    private mode: ColorMode,
  ) {}

  invalidate() {
    this.prev = [];
  }

  draw(rows: Row[], cols: number, height: number) {
    let buf = '';
    // Never write the very last column: some terminals scroll when it fills.
    const w = Math.max(1, cols - 1);
    for (let y = 0; y < height; y++) {
      const line = toAnsi(fitRow(rows[y] ?? [], w), this.mode);
      if (this.prev[y] !== line) {
        buf += `\x1b[${y + 1};1H${line}`;
        this.prev[y] = line;
      }
    }
    if (buf) this.write('\x1b[?2026h' + buf + '\x1b[?2026l');
  }
}

/** The same frame as HTML, used to check layouts and make README screenshots without a real terminal. */
export function toHtml(rows: Row[], cols: number, height: number, bg = C.bg): string {
  // Every non-ASCII character sits in a one-column box, the way a terminal grid draws it.
  const esc = (t: string) =>
    [...t]
      .map((ch) => (ch === '&' ? '&amp;' : ch === '<' ? '&lt;' : ch === '>' ? '&gt;' : ch.charCodeAt(0) > 0x7e ? `<i style="display:inline-block;width:1ch;text-align:center;font-style:normal;vertical-align:top">${ch}</i>` : ch))
      .join('');
  const lines: string[] = [];
  for (let y = 0; y < height; y++) {
    const segs = fitRow(rows[y] ?? [], cols - 1);
    const html = segs
      .map((s) => {
        const st = s.s ?? {};
        // Backgrounds fill the whole row height, like terminal cells do.
        const css = [st.fg ? `color:${st.fg}` : '', st.bg ? `background:${st.bg};display:inline-block;height:100%;vertical-align:top` : '', st.bold ? 'font-weight:700' : '', st.underline ? 'text-decoration:underline' : '']
          .filter(Boolean)
          .join(';');
        return css ? `<span style="${css}">${esc(s.t)}</span>` : esc(s.t);
      })
      .join('');
    lines.push(`<div style="height:1.17em;white-space:pre;overflow:hidden">${html}</div>`);
  }
  return `<div style="display:inline-block;padding:14px 16px;background:${bg};color:#d2d2d8;font:13px/1.17 Menlo,'SF Mono',monospace;width:${cols}ch">${lines.join('')}</div>`;
}
