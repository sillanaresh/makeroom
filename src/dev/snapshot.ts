// Renders screens from the demo data to HTML, to check layouts without a terminal.
// Usage: node dist/dev/snapshot.js <out-dir>
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { demoReport } from '../core/demo.js';
import type { CleanStep } from '../core/types.js';
import { App } from '../ui/app.js';
import { toHtml } from '../ui/screen.js';

const out = process.argv[2] ?? 'snapshots';
mkdirSync(out, { recursive: true });
const report = demoReport();
const T = 1_000_000;

function fresh() {
  const app = new App({ demo: false, dryRun: false, keep: new Set(), history: [{ version: 1, at: Date.parse('2026-10-29T11:02:00'), freeBefore: 0, freeAfter: 0, freed: 155.6e9, trashed: 0, steps: [] }] });
  app.disk = report.disk;
  return app;
}

const shots: [string, number, number, (a: App) => void][] = [
  ['01-scan', 120, 36, (a) => {
    a.phase = 'measure';
    a.scanStart = T - 21_000;
    a.progress = { bytes: 190e9, folders: 181_204, current: '/Users/you/code/studio/desktop/src-tauri/target/debug/deps', rootsDone: 30, rootsTotal: 80, finished: [] };
    a.biggest = [['~/code', 152.3e9], ['~/Library/Application Support', 31.2e9], ['/Applications', 24.7e9], ['~/.lmstudio', 20.0e9], ['~/Movies', 14.2e9], ['~/.rustup', 8.1e9], ['/opt/homebrew', 6.8e9]].map(([path, bytes]) => ({ path: String(path), bytes: Number(bytes) }));
  }],
  ['02-scan-checks', 120, 36, (a) => {
    a.phase = 'checks';
    a.scanStart = T - 44_000;
    a.measureDone = T - 3000;
    a.stepLabel = 'Asking git about build folders';
    a.progress = { bytes: 324e9, folders: 312_551, current: '', rootsDone: 80, rootsTotal: 80, finished: [] };
    a.biggest = [['~/code', 152.3e9], ['~/Library/Application Support', 31.2e9], ['/Applications', 24.7e9], ['~/.lmstudio', 20.0e9], ['~/Movies', 14.2e9], ['~/.rustup', 8.1e9], ['/opt/homebrew', 6.8e9], ['~/.cargo', 6.4e9], ['~/Downloads', 9.2e9]].map(([path, bytes]) => ({ path: String(path), bytes: Number(bytes) })).sort((x, y) => y.bytes - x.bytes);
  }],
  ['03-explore', 120, 36, (a) => a.setReport(report, 0)],
  ['04-explore-busy', 120, 36, (a) => {
    a.setReport(report, 0);
    a.cursor.safe = 3;
  }],
  ['05-explore-ask', 120, 36, (a) => {
    a.setReport(report, 0);
    a.group = 'ask';
  }],
  ['06-explore-keep', 120, 36, (a) => {
    a.setReport(report, 0);
    a.group = 'keep';
    a.keep.add(report.items.find((i) => i.title === 'LM Studio models')!.id);
    a.refresh();
    a.cursor.keep = 1;
  }],
  ['07-explore-hidden', 120, 36, (a) => {
    a.setReport(report, 0);
    a.group = 'hidden';
  }],
  ['08-review', 120, 36, (a) => {
    a.setReport(report, 0);
    a.selected.add(report.items.find((i) => i.title === 'Installers in Downloads')!.id);
    a.screen = 'review';
  }],
  ['09-clean', 120, 36, (a) => {
    a.setReport(report, 0);
    const items = a.chosen();
    const steps: CleanStep[] = items.map((item, i) => ({ item, progress: i < 6 ? 1 : i === 6 ? 0.45 : 0, status: i < 6 ? 'done' : i === 6 ? 'running' : 'waiting' }));
    a.screen = 'clean';
    a.cleanState = { result: null, steps, stopping: false, startedAt: T - 40_000 };
  }],
  ['10-clean-done', 120, 36, (a) => {
    a.setReport(report, 0);
    a.selected.add(report.items.find((i) => i.title === 'Installers in Downloads')!.id);
    const items = a.chosen();
    const steps: CleanStep[] = items.map((item) => ({ item, progress: 1, status: 'done' }));
    steps[1] = { ...steps[1], status: 'skipped', message: 'cargo started running in this project' };
    a.screen = 'clean';
    const freed = steps.filter((s) => s.status === 'done' && s.item.action.type !== 'trash').reduce((x, s) => x + s.item.bytes, 0) - 0.4e9;
    a.cleanState = { result: { steps, freeBefore: 79.1e9, freeAfter: 79.1e9 + freed, trashed: 6.2e9, dryRun: false, startedAt: T - 112_000, endedAt: T, logPath: '/Users/you/.makeroom/history/2026-11-26-141203.json' }, steps, stopping: false, startedAt: T - 112_000 };
  }],
  ['11-help', 120, 36, (a) => {
    a.setReport(report, 0);
    a.screen = 'help';
  }],
  ['12-narrow', 90, 30, (a) => a.setReport(report, 0)],
  ['13-small', 70, 20, (a) => a.setReport(report, 0)],
];

const pages: string[] = [];
for (const [name, cols, rows, setup] of shots) {
  const app = fresh();
  setup(app);
  const html = toHtml(app.render(cols, rows, T), cols, rows);
  writeFileSync(join(out, name + '.html'), `<!doctype html><meta charset="utf-8"><link href="https://fonts.googleapis.com/css2?family=JetBrains+Mono:wght@400;700&display=swap" rel="stylesheet"><body style="margin:0;background:#0b0b0d">${html}</body>`);
  pages.push(name);
}
console.log(pages.join('\n'));
