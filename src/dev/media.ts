/**
 * Makes every picture and video in docs/ from the demo, drawn by the real
 * renderer frame by frame inside a macOS terminal window:
 *
 *   docs/demo.mp4    the whole flow, for sharing
 *   docs/demo.gif    the same, for the README
 *   docs/*.png       stills of the main screens
 *
 * Run it with `npm run media`. It needs ffmpeg and Google Chrome, Chromium,
 * Microsoft Edge or Brave.
 *
 * The video has music that src/dev/music.ts makes from scratch.
 *   MUSIC_STYLE=lofi|house|piano   picks the style (house by default)
 *   MUSIC=/path/to/song.mp3        uses your own song instead
 *   MUSIC_OPTIONS=/some/folder     also writes one video per style, to compare
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { demoReport } from '../core/demo.js';
import type { Item } from '../core/types.js';
import { App, type Key } from '../ui/app.js';
import { row, S, toHtml, type Row } from '../ui/screen.js';
import { C, ST } from '../ui/style.js';
import { STYLES, writeMusic, type Style } from './music.js';

const COLS = 160;
const ROWS = 46;
const BOX_W = 1360; // one frame in CSS pixels: the window plus a margin around it
const BOX_H = 830;
const SCALE = 2;
const PER_SHEET = 9;

const out = resolve(process.argv[2] ?? 'docs');
const work = join(tmpdir(), 'makeroom-media');
rmSync(work, { recursive: true, force: true });
mkdirSync(work, { recursive: true });
mkdirSync(out, { recursive: true });

const frames: { rows: Row[]; ms: number; still?: string }[] = [];
const report = demoReport();
const T = Date.parse('2026-11-28T10:00:00');
let now = T;
const app = new App({ demo: false, dryRun: false, keep: new Set(), history: [] });
const snap = (ms: number, still?: string) => {
  frames.push({ rows: app.render(COLS, ROWS, now), ms, still });
  now += ms;
};
const press = (k: Key) => app.key(k);
const key = (name: string) => press({ name } as Key);
const char = (ch: string) => press({ name: 'char', ch } as Key);

// 1. Typing the command.
const promptRow = (typed: string, cursor: boolean): Row => row([S('  you@mac', { fg: C.safe }), S(' ~ % ', ST.dim), S(typed, ST.hi), S(cursor ? '█' : ' ', { fg: C.dim })]);
const shell = (history: Row[], typed: string, cursor: boolean): Row[] => {
  const rows: Row[] = [row([]), ...history, promptRow(typed, cursor)];
  while (rows.length < ROWS) rows.push(row([]));
  return rows;
};
const prompt = (typed: string, cursor: boolean) => shell([], typed, cursor);
const cmd = 'npx makeroom';
frames.push({ rows: prompt('', true), ms: 500 });
for (let i = 1; i <= cmd.length; i++) frames.push({ rows: prompt(cmd.slice(0, i), true), ms: 65 });
frames.push({ rows: prompt(cmd, false), ms: 220 }, { rows: prompt(cmd, true), ms: 220 });

// 2. The scan counts up.
app.screen = 'scan';
app.scanStart = now;
app.phase = 'disk';
snap(250);
app.disk = report.disk;
const biggest = [['~/code', 152.3e9], ['~/Library/Application Support', 31.2e9], ['/Applications', 24.7e9], ['~/.lmstudio', 20.0e9], ['~/Movies', 14.2e9], ['~/Downloads', 9.2e9], ['~/.rustup', 8.1e9], ['/opt/homebrew', 6.8e9], ['~/.cargo', 6.4e9]] as const;
const paths = ['/Users/you/code/studio/desktop/target/debug/deps', '/Applications/Xcode.app/Contents/Developer/Platforms', '/Users/you/.lmstudio/models', '/Users/you/Library/Caches/com.spotify.client', '/Users/you/code/notes/web/node_modules/.pnpm'];
app.phase = 'measure';
for (let i = 1; i <= 18; i++) {
  const f = i / 18;
  const eased = 1 - (1 - f) ** 1.6;
  app.progress = { bytes: eased * 404e9, folders: Math.round(eased * 231_000), current: paths[i % paths.length], rootsDone: Math.round(eased * 141), rootsTotal: 141, finished: [] };
  app.biggest = biggest.slice(0, Math.ceil(f * biggest.length)).map(([path, bytes]) => ({ path, bytes })).sort((a, b) => b.bytes - a.bytes);
  snap(110);
}
app.phase = 'checks';
app.measureDone = now;
for (const label of ['Asking git about build folders', 'Looking for running programs', 'Checking simulators']) {
  app.stepLabel = label;
  snap(380);
}

// 3. The answer, with the disk bar filling in.
app.setReport(report, now);
for (let t = 0; t < 8; t++) snap(90);
snap(3200, 'answer');

// 4. Everything: down the list, then through every group.
char('e');
snap(1300, 'everything');
for (let i = 0; i < 4; i++) {
  key('down');
  snap(520);
}
key('right');
snap(1800, 'your-call');
key('down');
snap(700);
for (const ms of [900, 700, 900]) {
  key('right');
  snap(ms);
}
char('1');
snap(700);

// 5. The map.
char('m');
snap(1500, 'map');
for (let i = 0; i < 4; i++) {
  key('right');
  snap(520);
}

// 6. Review and clear.
key('escape');
key('escape');
snap(900);
key('enter');
snap(2600, 'review');
const chosen: Item[] = app.chosen();
const freed = chosen.filter((i) => i.action.type !== 'trash').reduce((a, i) => a + i.bytes, 0);
app.screen = 'clean';
const steps = chosen.map((item) => ({ item, status: 'waiting' as string, progress: 0 }));
app.cleanState = { result: null, steps: steps as never, stopping: false, startedAt: now };
for (let k = 1; k <= 12; k++) {
  const upto = Math.floor((k / 12) * steps.length);
  steps.forEach((s, i) => {
    s.status = i < upto ? 'done' : i === upto ? 'running' : 'waiting';
    s.progress = i < upto ? 1 : i === upto ? 0.6 : 0;
  });
  snap(170);
}
steps.forEach((s) => (s.status = 'done'));
app.cleanState.result = { steps: steps as never, freeBefore: report.disk.free, freeAfter: report.disk.free + freed, trashed: 0, dryRun: false, startedAt: T, endedAt: T + 38_000, logPath: '/Users/you/.makeroom/history/2026-11-28-100000.json' };
snap(2800, 'done');

// 7. Quit, back to the shell, where makeroom says what it did. The cursor blinks until the end.
const goodbye = [promptRow(cmd, false), row([S('  makeroom: freed ', ST.text), S('139.2 GB', { fg: C.safe, bold: true }), S('. Details are in ~/.makeroom/history/2026-11-28-100000.json', ST.text)])];
for (let i = 0; i < 6; i++) frames.push({ rows: shell(goodbye, '', i % 2 === 0), ms: 520 });

// Draw each frame inside a macOS window. Nine frames share one screenshot, which is then cut up.
const windowHtml = (rows: Row[]) => {
  const dot = (c: string, m: number) => `<span style="display:inline-block;width:12px;height:12px;border-radius:50%;background:${c};margin-left:${m}px"></span>`;
  return `<div style="width:${BOX_W}px;height:${BOX_H}px;display:flex;align-items:center;justify-content:center;background:#0b0c10;overflow:hidden">
<div style="border-radius:12px;overflow:hidden;border:1px solid #2c2d35;box-shadow:0 24px 60px rgba(0,0,0,.6);background:#16171d">
<div style="height:30px;background:#1f2027;border-bottom:1px solid #2c2d35;position:relative;display:flex;align-items:center">${dot('#ff5f57', 13)}${dot('#febc2e', 8)}${dot('#28c840', 8)}
<span style="position:absolute;left:0;right:0;text-align:center;font:12px -apple-system,Helvetica,sans-serif;color:#8f8f99">makeroom</span></div>
${toHtml(rows, COLS, ROWS)}</div></div>`;
};
const browser = [process.env.CHROME ?? '', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/Applications/Chromium.app/Contents/MacOS/Chromium', '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge', '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser'].find((b) => b && existsSync(b));
if (!browser) throw new Error('Needs Chrome, Chromium, Edge or Brave to draw the frames.');

const [w, h] = [BOX_W * SCALE, BOX_H * SCALE];
const files: string[] = [];
for (let start = 0; start < frames.length; start += PER_SHEET) {
  const chunk = frames.slice(start, start + PER_SHEET);
  const cols = 3;
  const page = chunk.map((f, i) => `<div style="position:absolute;left:${(i % cols) * BOX_W}px;top:${Math.floor(i / cols) * BOX_H}px">${windowHtml(f.rows)}</div>`).join('');
  const pagePath = join(work, `sheet${start}.html`);
  writeFileSync(pagePath, `<!doctype html><meta charset="utf-8"><body style="margin:0;background:#0b0c10;position:relative">${page}</body>`);
  const sheet = join(work, `sheet${start}.png`);
  execFileSync(browser, ['--headless=new', '--disable-gpu', '--hide-scrollbars', `--force-device-scale-factor=${SCALE}`, `--window-size=${cols * BOX_W},${Math.ceil(chunk.length / cols) * BOX_H}`, `--screenshot=${sheet}`, 'file://' + pagePath], { stdio: 'ignore' });
  chunk.forEach((_, i) => {
    const file = join(work, `f${String(start + i).padStart(3, '0')}.png`);
    execFileSync('ffmpeg', ['-loglevel', 'error', '-y', '-i', sheet, '-vf', `crop=${w}:${h}:${(i % cols) * w}:${Math.floor(i / cols) * h}`, file]);
    files.push(file);
  });
}

// Stills for the README, then the video and the GIF.
frames.forEach((f, i) => {
  if (f.still) execFileSync('ffmpeg', ['-loglevel', 'error', '-y', '-i', files[i], '-vf', 'scale=1600:-1:flags=lanczos', join(out, `${f.still}.png`)]);
});
const list = frames.flatMap((f, i) => [`file '${files[i]}'`, `duration ${(f.ms / 1000).toFixed(3)}`]);
list.push(`file '${files[files.length - 1]}'`);
const listPath = join(work, 'list.txt');
writeFileSync(listPath, list.join('\n') + '\n');
const seconds = frames.reduce((a, f) => a + f.ms, 0) / 1000;
// The music fades in and out with the video and is brought to an even loudness.
const mux = (song: string, filter: string, dest: string) => {
  const audio = `${filter ? filter + ',' : ''}afade=t=in:d=1.2,afade=t=out:st=${(seconds - 2.8).toFixed(2)}:d=2.8,loudnorm=I=-18:TP=-1.5`;
  execFileSync('ffmpeg', ['-loglevel', 'error', '-y', '-f', 'concat', '-safe', '0', '-i', listPath, '-i', song, '-filter_complex', `[0:v]scale=1920:-2:flags=lanczos,fps=30[v];[1:a]${audio}[a]`, '-map', '[v]', '-map', '[a]', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '16', '-c:a', 'aac', '-b:a', '192k', '-t', seconds.toFixed(2), '-movflags', '+faststart', dest]);
};
const song = (style: Style) => {
  const path = join(work, `music-${style}.wav`);
  writeMusic(path, seconds + 1, style);
  return path;
};
const own = process.env.MUSIC ?? '';
const style = (process.env.MUSIC_STYLE ?? 'house') as Style;
if (own && existsSync(own)) mux(own, '', join(out, 'demo.mp4'));
else mux(song(style), STYLES[style].filter, join(out, 'demo.mp4'));
const options = process.env.MUSIC_OPTIONS;
if (options) {
  mkdirSync(options, { recursive: true });
  (Object.keys(STYLES) as Style[]).forEach((st, i) => mux(song(st), STYLES[st].filter, join(options, `${i + 1} ${STYLES[st].name}.mp4`)));
}
execFileSync('ffmpeg', ['-loglevel', 'error', '-y', '-f', 'concat', '-safe', '0', '-i', listPath, '-vf', 'scale=1280:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=160:stats_mode=diff[p];[b][p]paletteuse=dither=none', '-loop', '0', join(out, 'demo.gif')]);
console.log(`${frames.length} frames, ${seconds.toFixed(1)} s`);
