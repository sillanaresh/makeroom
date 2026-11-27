import { charWidth } from '../util/text.js';
import { S, row, type Row, type Seg } from './screen.js';
import type { Style } from './style.js';

export interface Box {
  index: number;
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * A squarified treemap: splits a W×H grid of terminal cells into boxes whose
 * areas match the values. Terminal cells are about twice as tall as they are
 * wide, so the layout counts one row as `aspect` columns, which keeps boxes
 * looking square. Edges are rounded, not sizes, so neighbours always meet.
 */
export function treemap(values: number[], W: number, H: number, aspect = 2): Box[] {
  const total = values.reduce((a, b) => a + Math.max(0, b), 0);
  if (total <= 0 || W <= 0 || H <= 0) return [];
  const area = W * H * aspect;
  type It = { index: number; a: number };
  const items: It[] = values.map((v, index) => ({ index, a: (Math.max(0, v) / total) * area })).filter((x) => x.a > 0).sort((p, q) => q.a - p.a);
  const out: Box[] = [];
  let x = 0;
  let y = 0;
  let w = W;
  let h = H * aspect;
  const worst = (r: It[], side: number) => {
    const s = r.reduce((a, b) => a + b.a, 0);
    const max = Math.max(...r.map((b) => b.a));
    const min = Math.min(...r.map((b) => b.a));
    return Math.max((side * side * max) / (s * s), (s * s) / (side * side * min));
  };
  const place = (r: It[]) => {
    const s = r.reduce((a, b) => a + b.a, 0);
    if (w >= h) {
      const cw = s / h;
      let yy = y;
      for (const b of r) {
        const bh = b.a / cw;
        out.push({ index: b.index, x, y: yy, w: cw, h: bh });
        yy += bh;
      }
      x += cw;
      w -= cw;
    } else {
      const rh = s / w;
      let xx = x;
      for (const b of r) {
        const bw = b.a / rh;
        out.push({ index: b.index, x: xx, y, w: bw, h: rh });
        xx += bw;
      }
      y += rh;
      h -= rh;
    }
  };
  let current: It[] = [];
  const rest = [...items];
  while (rest.length) {
    const side = Math.min(w, h);
    const next = rest[0];
    if (!current.length || side <= 1e-9 || worst([...current, next], side) <= worst(current, side)) {
      current.push(next);
      rest.shift();
    } else {
      place(current);
      current = [];
    }
  }
  if (current.length) place(current);
  return out
    .map((b) => {
      const x0 = Math.round(b.x);
      const x1 = Math.round(b.x + b.w);
      const y0 = Math.round(b.y / aspect);
      const y1 = Math.round((b.y + b.h) / aspect);
      return { index: b.index, x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
    })
    .filter((b) => b.w > 0 && b.h > 0);
}

/** A grid of cells to paint boxes and labels on, turned into rows at the end. */
export class Grid {
  private cells: { ch: string; st?: Style }[][];

  constructor(
    readonly w: number,
    readonly h: number,
  ) {
    this.cells = Array.from({ length: h }, () => Array.from({ length: w }, () => ({ ch: ' ' })));
  }

  fill(x: number, y: number, w: number, h: number, st: Style, ch = ' ') {
    for (let r = y; r < Math.min(this.h, y + h); r++) for (let c = x; c < Math.min(this.w, x + w); c++) this.cells[r][c] = { ch, st };
  }

  /** Writes text on top of whatever is there, keeping its background. Wide characters take two cells. */
  text(x: number, y: number, t: string, st: Style, maxW: number) {
    if (y < 0 || y >= this.h) return;
    let c = x;
    for (const ch of t) {
      const cw = charWidth(ch.codePointAt(0)!);
      if (cw === 0) continue;
      if (c + cw > x + maxW || c + cw > this.w) break;
      const bg = this.cells[y][c].st?.bg;
      this.cells[y][c] = { ch, st: { ...st, bg } };
      if (cw === 2) this.cells[y][c + 1] = { ch: '', st: { ...st, bg } };
      c += cw;
    }
  }

  rows(): Row[] {
    return this.cells.map((line) => {
      const segs: Seg[] = [];
      let key = '';
      for (const cell of line) {
        const st = cell.st;
        const k = st ? `${st.fg}|${st.bg}|${st.bold}` : '';
        if (segs.length && k === key) segs[segs.length - 1].t += cell.ch;
        else segs.push(S(cell.ch, cell.st));
        key = k;
      }
      return row(segs);
    });
  }
}

/** Mixes a color toward white (amount > 0) or black (amount < 0). */
export function shade(hex: string, amount: number): string {
  const n = parseInt(hex.slice(1), 16);
  const ch = (v: number) => Math.round(amount >= 0 ? v + (255 - v) * amount : v * (1 + amount));
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map(ch);
  return '#' + [r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('');
}
