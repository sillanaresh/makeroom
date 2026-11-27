import { C, ST, type Style } from './style.js';
import { S, type Seg } from './screen.js';

/** Three-line digits drawn with box lines, for the one number that matters most. */
const BIG: Record<string, [string, string, string]> = {
  '0': ['┏━┓', '┃ ┃', '┗━┛'],
  '1': ['╺┓ ', ' ┃ ', '╺┻╸'],
  '2': ['╺━┓', '┏━┛', '┗━╸'],
  '3': ['╺━┓', ' ━┫', '╺━┛'],
  '4': ['╻ ╻', '┗━┫', '  ╹'],
  '5': ['┏━╸', '┗━┓', '╺━┛'],
  '6': ['┏━╸', '┣━┓', '┗━┛'],
  '7': ['╺━┓', '  ┃', '  ╹'],
  '8': ['┏━┓', '┣━┫', '┗━┛'],
  '9': ['┏━┓', '┗━┫', '╺━┛'],
  '.': [' ', ' ', '•'],
};

export function bigText(s: string): [string, string, string] {
  const out: [string, string, string] = ['', '', ''];
  let prev = '';
  for (const ch of s) {
    const g = BIG[ch];
    if (!g) continue;
    const gap = prev && prev !== '.' && ch !== '.' ? ' ' : '';
    for (let r = 0; r < 3; r++) out[r] += gap + g[r];
    prev = ch;
  }
  return out;
}

export const SPINNER = ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏'];
export const spin = (now: number) => SPINNER[Math.floor(now / 80) % SPINNER.length];

/** Splits `w` cells between values, so the parts always add up to exactly `w`. */
export function allocate(values: number[], w: number): number[] {
  const total = values.reduce((a, b) => a + b, 0);
  if (total <= 0 || w <= 0) return values.map(() => 0);
  const raw = values.map((v) => (v / total) * w);
  const base = raw.map(Math.floor);
  let left = w - base.reduce((a, b) => a + b, 0);
  raw
    .map((r, i) => [r - base[i], i] as const)
    .sort((a, b) => b[0] - a[0])
    .forEach(([, i]) => {
      if (left > 0) {
        base[i]++;
        left--;
      }
    });
  return base;
}

export interface MeterPart {
  bytes: number;
  color: string;
}

/**
 * The disk meter: a field of braille dots, one color per part of the disk,
 * with a one-dot gap between parts. Free space is a faint dot grid.
 * `reveal` (0 to 1) lights the parts up from left to right.
 * `sweep` adds a soft moving highlight while measuring.
 */
function layout(parts: MeterPart[], total: number, w: number) {
  const shown = parts.filter((p) => p.bytes > 0);
  const free = Math.max(0, total - shown.reduce((a, p) => a + p.bytes, 0));
  const gaps = shown.length; // one gap after each part, before the next part or the free space
  const cells = allocate([...shown.map((p) => p.bytes), free], Math.max(0, w - gaps));
  // Every part that exists gets at least one cell, so small parts stay visible.
  shown.forEach((_, i) => {
    if (cells[i] === 0) {
      const big = cells.indexOf(Math.max(...cells));
      if (cells[big] > 1) {
        cells[big]--;
        cells[i] = 1;
      }
    }
  });
  return { shown, free, cells };
}

/**
 * One line under the meter: each part's size starts under that part, in its
 * color, when it fits. The free space is labeled too, so the meter explains itself.
 */
export function meterLabels(parts: MeterPart[], total: number, w: number, size: (b: number) => string): Seg[] {
  const { shown, free, cells } = layout(parts, total, w);
  const items = [...shown.map((p, i) => ({ text: size(p.bytes), color: p.color, cells: cells[i] + 1 })), { text: `${size(free)} free`, color: C.dim, cells: cells[shown.length] }];
  const out: Seg[] = [];
  let x = 0;
  let used = 0; // where the last label ended
  items.forEach((it, i) => {
    const last = i === items.length - 1;
    // Part labels need room under their own part; the free label may line up with the right edge.
    const at = last ? Math.min(x, w - it.text.length) : x;
    const fits = last ? at >= (used ? used + 2 : 0) : it.text.length + 2 <= it.cells && at >= used;
    if (it.cells > 0 && fits) {
      if (at > used) out.push(S(' '.repeat(at - used)));
      out.push(S(it.text, { fg: it.color }));
      used = at + it.text.length;
    }
    x += it.cells;
  });
  return out;
}

/** Where each part starts on the meter, in cells (null if it is too small to show), and where free space starts. */
export function meterStarts(parts: MeterPart[], total: number, w: number): { starts: (number | null)[]; freeAt: number } {
  const { shown, cells } = layout(parts, total, w);
  const starts: (number | null)[] = parts.map(() => null);
  let x = 0;
  shown.forEach((p, i) => {
    starts[parts.indexOf(p)] = x;
    x += cells[i] + 1;
  });
  return { starts, freeAt: x };
}

export function meter(parts: MeterPart[], total: number, w: number, opts: { height?: number; reveal?: number; sweep?: number } = {}): Seg[][] {
  const height = opts.height ?? 2;
  const { shown, cells } = layout(parts, total, w);
  const colors: (string | null)[] = [];
  shown.forEach((p, i) => {
    for (let k = 0; k < cells[i]; k++) colors.push(p.color);
    colors.push(null);
  });
  for (let k = 0; k < cells[shown.length]; k++) colors.push(C.dot);
  const revealAt = Math.round((opts.reveal ?? 1) * colors.length);

  // Free space is drawn as an empty floor of dots, so the used part reads as a filled tank.
  const build = (floor: boolean): Seg[] => {
    const line: Seg[] = [];
    colors.forEach((c, x) => {
      let color = c;
      let ch = c === null ? ' ' : '⣿';
      if (c && c !== C.dot && x >= revealAt) color = C.dot;
      if (c === C.dot) {
        if (opts.sweep !== undefined && Math.abs(x - opts.sweep) <= 1) color = C.faint;
        else {
          ch = floor ? '⣀' : ' ';
          color = floor ? C.track : null;
        }
      }
      const last = line[line.length - 1];
      if (last && last.s?.fg === (color ?? undefined)) last.t += ch;
      else line.push(S(ch, color ? { fg: color } : undefined));
    });
    return line;
  };
  return Array.from({ length: height }, (_, r) => build(r === height - 1));
}

/** A thin bar for a list: a heavy colored line, with no track so short bars stay clean. */
export function lineBar(frac: number, w: number, color: string): Seg[] {
  const f = Math.max(0, Math.min(1, frac));
  // Tiny items get no bar at all: a row of identical one-cell dashes says nothing.
  const n = Math.round(f * w);
  return [S('━'.repeat(n), { fg: color }), S(' '.repeat(w - n))];
}

/** "key label" pairs for the bottom line: keys bright, words dim. */
export function keys(pairs: [string, string][], gap = 3): Seg[] {
  const out: Seg[] = [];
  pairs.forEach(([k, label], i) => {
    if (i) out.push(S(' '.repeat(gap)));
    out.push(S(k, ST.hi), S(' ' + label, ST.dim));
  });
  return out;
}

export function styleFor(color: string, bold = false): Style {
  return { fg: color, bold };
}
