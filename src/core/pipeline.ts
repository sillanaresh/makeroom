import { homedir } from 'node:os';
import { realpathSync } from 'node:fs';
import { classify, startLookups } from './classify.js';
import { demoReport } from './demo.js';
import { readDisk } from './disk.js';
import { hasFullDiskAccess, measure, planRoots, type MeasureProgress } from './scan.js';
import type { DiskInfo, Report } from './types.js';

export interface ScanHooks {
  onDisk: (d: DiskInfo) => void;
  onMeasure: (p: MeasureProgress, biggest: { path: string; bytes: number }[]) => void;
  onMeasured: () => void;
  onStep: (label: string) => void;
  signal?: AbortSignal;
}

function selfPath(): string {
  try {
    return realpathSync(process.argv[1] ?? '');
  } catch {
    return process.argv[1] ?? '';
  }
}

/** The whole read-only scan: disk, folder sizes, then sorting into verdicts. Nothing is changed. */
export async function scanMac(hooks: ScanHooks): Promise<Report> {
  const started = Date.now();
  const home = homedir();
  // Measuring folders takes most of the time, so everything that does not need the sizes starts at the same moment:
  // reading the disk, and asking which programs and apps are running and which simulators exist.
  const disk = readDisk().then((d) => {
    hooks.onDisk(d);
    return d;
  });
  const lookups = startLookups();
  // These are awaited later; until then, a failure must not crash the app.
  for (const p of [disk, lookups.procs, lookups.apps, lookups.sims]) p.catch(() => {});
  const { roots, looseBytes } = planRoots(home);
  const m = await measure(
    roots,
    looseBytes,
    (p) => hooks.onMeasure(p, p.finished.slice().sort((a, b) => b.bytes - a.bytes)),
    { signal: hooks.signal },
  );
  const d = await disk;
  hooks.onMeasured();
  const report = await classify(
    { m, disk: d, home, fullDiskAccess: hasFullDiskAccess(home), elapsedMs: 0, selfPath: selfPath(), lookups },
    hooks.onStep,
  );
  report.elapsedMs = Date.now() - started;
  return report;
}

/** The demo scan: the same steps, with made-up numbers and no disk access. */
export async function scanDemo(hooks: ScanHooks): Promise<Report> {
  const r = demoReport();
  const wait = (ms: number) => new Promise((res) => setTimeout(res, ms));
  await wait(350);
  hooks.onDisk(r.disk);
  const { DEMO_PATHS } = await import('./demo.js');
  const target = r.disk.dataUsed - 48.4e9;
  const roots = [
    ['~/conductor', 152.3e9], ['~/Library', 61.2e9], ['/Applications', 24.7e9], ['~/Documents', 27.1e9], ['~/.lmstudio', 20.0e9],
    ['~/Movies', 14.2e9], ['~/.rustup', 8.1e9], ['/opt/homebrew', 6.8e9], ['~/.cargo', 6.4e9], ['~/Downloads', 9.2e9],
  ] as [string, number][];
  const steps = 60;
  for (let i = 1; i <= steps; i++) {
    if (hooks.signal?.aborted) throw new Error('aborted');
    const f = i / steps;
    const done = roots.slice(0, Math.floor(f * roots.length)).map(([path, bytes]) => ({ path, bytes })).sort((a, b) => b.bytes - a.bytes);
    hooks.onMeasure({ bytes: target * f, folders: Math.round(312_551 * f), current: DEMO_PATHS[i % DEMO_PATHS.length], rootsDone: i, rootsTotal: steps, finished: done }, done);
    await wait(55);
  }
  hooks.onMeasured();
  for (const s of ['Checking which apps and tools are running', 'Asking git about build folders', 'Matching known caches and downloads', 'Looking at Xcode simulators', 'Adding up the rest']) {
    hooks.onStep(s);
    await wait(260);
  }
  return r;
}
