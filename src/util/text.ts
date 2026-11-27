// Width-aware text helpers. Terminal columns are not the same as string length:
// CJK characters and most emoji take two columns, combining marks take none.

function isZeroWidth(cp: number): boolean {
  return (
    (cp >= 0x0300 && cp <= 0x036f) ||
    (cp >= 0x1ab0 && cp <= 0x1aff) ||
    (cp >= 0x1dc0 && cp <= 0x1dff) ||
    (cp >= 0x200b && cp <= 0x200f) ||
    (cp >= 0x20d0 && cp <= 0x20ff) ||
    (cp >= 0xfe00 && cp <= 0xfe0f) ||
    (cp >= 0xe0100 && cp <= 0xe01ef) ||
    cp === 0x200d
  );
}

function isWide(cp: number): boolean {
  return (
    (cp >= 0x1100 && cp <= 0x115f) ||
    (cp >= 0x2e80 && cp <= 0x303e) ||
    (cp >= 0x3041 && cp <= 0x33ff) ||
    (cp >= 0x3400 && cp <= 0x4dbf) ||
    (cp >= 0x4e00 && cp <= 0x9fff) ||
    (cp >= 0xa000 && cp <= 0xa4cf) ||
    (cp >= 0xac00 && cp <= 0xd7a3) ||
    (cp >= 0xf900 && cp <= 0xfaff) ||
    (cp >= 0xfe30 && cp <= 0xfe4f) ||
    (cp >= 0xff00 && cp <= 0xff60) ||
    (cp >= 0xffe0 && cp <= 0xffe6) ||
    (cp >= 0x1f300 && cp <= 0x1f64f) ||
    (cp >= 0x1f680 && cp <= 0x1f6ff) ||
    (cp >= 0x1f900 && cp <= 0x1f9ff) ||
    (cp >= 0x20000 && cp <= 0x3fffd)
  );
}

export function charWidth(cp: number): number {
  if (cp < 0x20 || (cp >= 0x7f && cp < 0xa0)) return 0;
  if (isZeroWidth(cp)) return 0;
  return isWide(cp) ? 2 : 1;
}

export function width(s: string): number {
  let w = 0;
  for (const ch of s) w += charWidth(ch.codePointAt(0)!);
  return w;
}

/** Longest prefix of `s` that fits in `max` columns. */
export function sliceWidth(s: string, max: number): string {
  let w = 0;
  let out = '';
  for (const ch of s) {
    const cw = charWidth(ch.codePointAt(0)!);
    if (w + cw > max) break;
    w += cw;
    out += ch;
  }
  return out;
}

/** Longest suffix of `s` that fits in `max` columns. */
function sliceWidthEnd(s: string, max: number): string {
  const chars = [...s];
  let w = 0;
  let i = chars.length;
  while (i > 0) {
    const cw = charWidth(chars[i - 1].codePointAt(0)!);
    if (w + cw > max) break;
    w += cw;
    i--;
  }
  return chars.slice(i).join('');
}

export function truncate(s: string, max: number): string {
  if (max <= 0) return '';
  if (width(s) <= max) return s;
  return sliceWidth(s, max - 1) + '…';
}

export function truncateMiddle(s: string, max: number): string {
  if (max <= 0) return '';
  if (width(s) <= max) return s;
  const left = Math.ceil((max - 1) / 2);
  return sliceWidth(s, left) + '…' + sliceWidthEnd(s, max - 1 - left);
}

export function padEnd(s: string, w: number): string {
  const n = w - width(s);
  return n > 0 ? s + ' '.repeat(n) : s;
}

export function padStart(s: string, w: number): string {
  const n = w - width(s);
  return n > 0 ? ' '.repeat(n) + s : s;
}

/** Fits `s` into exactly `w` columns: cut with an ellipsis or pad with spaces. */
export function fit(s: string, w: number): string {
  return padEnd(truncate(s, w), w);
}

export function wrap(text: string, w: number): string[] {
  const lines: string[] = [];
  let cur = '';
  for (const word of text.split(/\s+/).filter(Boolean)) {
    if (!cur) cur = word;
    else if (width(cur) + 1 + width(word) <= w) cur += ' ' + word;
    else {
      lines.push(cur);
      cur = word;
    }
    while (width(cur) > w) {
      lines.push(sliceWidth(cur, w));
      cur = cur.slice(sliceWidth(cur, w).length);
    }
  }
  if (cur) lines.push(cur);
  return lines;
}

/**
 * File names can contain newlines or escape sequences. Printing them raw could
 * break the layout or even send commands to the terminal, so control
 * characters are replaced before anything reaches the screen.
 */
export function clean(s: string): string {
  return s.replace(/[\u0000-\u001f\u007f-\u009f]/g, '?');
}
