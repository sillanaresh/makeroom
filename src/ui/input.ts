import type { Key } from './app.js';

export type InputEvent = { kind: 'key'; key: Key } | { kind: 'click'; x: number; y: number } | { kind: 'wheel'; dir: 1 | -1 };

const CSI_KEYS: Record<string, string> = {
  A: 'up',
  B: 'down',
  C: 'right',
  D: 'left',
  H: 'home',
  F: 'end',
  Z: 'tab',
};

/** Turns raw bytes from the terminal into keys, clicks and scrolls. */
export function parseInput(data: string): InputEvent[] {
  const out: InputEvent[] = [];
  let i = 0;
  while (i < data.length) {
    const ch = data[i];
    if (ch === '\x1b') {
      // Mouse, SGR format: ESC [ < button ; x ; y M (press) or m (release)
      const mouse = /^\x1b\[<(\d+);(\d+);(\d+)([Mm])/.exec(data.slice(i));
      if (mouse) {
        const b = Number(mouse[1]);
        if (b === 64) out.push({ kind: 'wheel', dir: -1 });
        else if (b === 65) out.push({ kind: 'wheel', dir: 1 });
        else if (b === 0 && mouse[4] === 'M') out.push({ kind: 'click', x: Number(mouse[2]) - 1, y: Number(mouse[3]) - 1 });
        i += mouse[0].length;
        continue;
      }
      const csi = /^\x1b[\[O]([0-9;]*)([A-Za-z~])/.exec(data.slice(i));
      if (csi) {
        const [all, params, final] = csi;
        if (final === '~') {
          const n = params.split(';')[0];
          const name = n === '5' ? 'pageup' : n === '6' ? 'pagedown' : n === '3' ? 'delete' : n === '1' || n === '7' ? 'home' : n === '4' || n === '8' ? 'end' : 'unknown';
          out.push({ kind: 'key', key: { name } });
        } else {
          const name = CSI_KEYS[final] ?? 'unknown';
          out.push({ kind: 'key', key: { name, shift: final === 'Z' || params.endsWith(';2') } });
        }
        i += all.length;
        continue;
      }
      out.push({ kind: 'key', key: { name: 'escape' } });
      i++;
      continue;
    }
    if (ch === '\r' || ch === '\n') out.push({ kind: 'key', key: { name: 'enter' } });
    else if (ch === ' ') out.push({ kind: 'key', key: { name: 'space', ch: ' ' } });
    else if (ch === '\t') out.push({ kind: 'key', key: { name: 'tab' } });
    else if (ch === '\x7f' || ch === '\b') out.push({ kind: 'key', key: { name: 'backspace' } });
    else if (ch === '\x03') out.push({ kind: 'key', key: { name: 'c', ch: 'c', ctrl: true } });
    else if (ch === '\x04') out.push({ kind: 'key', key: { name: 'd', ch: 'd', ctrl: true } });
    else if (ch < ' ') out.push({ kind: 'key', key: { name: 'unknown' } });
    else out.push({ kind: 'key', key: { name: 'char', ch } });
    i++;
  }
  return out;
}
