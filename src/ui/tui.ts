import { spawn } from 'node:child_process';
import { homedir } from 'node:os';
import { APP } from '../app-info.js';
import { cleanItems } from '../core/clean.js';
import { scanDemo, scanMac, type ScanHooks } from '../core/pipeline.js';
import { loadKeep, readHistory, saveKeep } from '../core/store.js';
import { planUndo, runUndo } from '../core/undo.js';
import type { CleanResult } from '../core/types.js';
import { size } from '../util/format.js';
import { App, type Effect } from './app.js';
import { parseInput } from './input.js';
import { Renderer, type Row } from './screen.js';
import { detectColorMode } from './style.js';

const ENTER = '\x1b[?1049h\x1b[?25l\x1b[?1000h\x1b[?1006h\x1b[2J';
const LEAVE = '\x1b[?1000l\x1b[?1006l\x1b[0m\x1b[?25h\x1b[?1049l';
const FDA_SETTINGS = 'x-apple.systempreferences:com.apple.preference.security?Privacy_AllFiles';

/** Runs the full-screen interface. Resolves with one line to print after the screen closes. */
export function runTui(opts: { demo: boolean; dryRun: boolean }): Promise<string> {
  const out = process.stdout;
  const inp = process.stdin;
  const write = (s: string) => {
    out.write(s);
  };

  let restored = false;
  const restore = () => {
    if (restored) return;
    restored = true;
    try {
      if (inp.isTTY) inp.setRawMode(false);
    } catch {
      // ignore
    }
    write(LEAVE);
  };
  process.on('exit', restore);
  const onSignal = () => {
    restore();
    process.exit(130);
  };
  process.on('SIGTERM', onSignal);
  process.on('SIGHUP', onSignal);
  process.on('uncaughtException', (e) => {
    restore();
    console.error(`${APP.name} stopped because of an error. Nothing more was changed.\n`, e);
    process.exit(1);
  });

  const app = new App({ demo: opts.demo, dryRun: opts.dryRun, keep: opts.demo ? new Set() : loadKeep(), history: opts.demo ? [] : readHistory() });
  const renderer = new Renderer(write, detectColorMode());
  let lastRows: Row[] = [];
  let dirty = true;
  let lastClean: CleanResult | null = null;
  let stopClean = false;
  let scanAbort: AbortController | null = null;

  const cols = () => out.columns || 80;
  const rows = () => out.rows || 24;
  const draw = () => {
    lastRows = app.render(cols(), rows(), Date.now());
    renderer.draw(lastRows, cols(), rows());
  };

  write(ENTER);
  if (inp.isTTY) inp.setRawMode(true);
  inp.setEncoding('utf8');
  inp.resume();

  return new Promise((resolve) => {
    const tick = setInterval(() => {
      if (dirty || app.animating(Date.now())) {
        dirty = false;
        draw();
      }
    }, 33);

    const onResize = () => {
      renderer.invalidate();
      write('\x1b[2J');
      dirty = true;
    };
    out.on('resize', onResize);

    const finish = () => {
      clearInterval(tick);
      scanAbort?.abort();
      stopClean = true;
      out.off('resize', onResize);
      inp.off('data', onData);
      inp.pause();
      restore();
      let msg = `${APP.name}: nothing was changed.`;
      if (lastClean && !lastClean.dryRun) {
        const freed = Math.max(0, lastClean.freeAfter - lastClean.freeBefore);
        msg = `${APP.name}: freed ${size(freed)}.` + (lastClean.logPath ? ` Details are in ${lastClean.logPath.replace(homedir(), '~')}` : '');
      } else if (opts.demo) msg = `${APP.name} demo: nothing on your Mac was read or changed.`;
      resolve(msg);
    };

    const startScan = () => {
      scanAbort?.abort();
      const abort = new AbortController();
      scanAbort = abort;
      app.screen = 'scan';
      app.phase = 'disk';
      app.progress = null;
      app.biggest = [];
      app.report = null;
      app.scanStart = Date.now();
      app.measureDone = 0;
      const hooks: ScanHooks = {
        onDisk: (d) => {
          app.disk = d;
          app.phase = 'measure';
        },
        onMeasure: (p, big) => {
          app.progress = p;
          app.biggest = big;
        },
        onMeasured: () => {
          app.phase = 'checks';
          app.measureDone = Date.now();
        },
        onStep: (label) => {
          app.stepLabel = label;
        },
        signal: abort.signal,
      };
      (opts.demo ? scanDemo(hooks) : scanMac(hooks))
        .then((r) => {
          if (abort.signal.aborted) return;
          app.disk = r.disk;
          app.setReport(r);
          dirty = true;
        })
        .catch((e: Error) => {
          if (abort.signal.aborted) return;
          app.error = e?.message ?? String(e);
          app.screen = 'error';
          dirty = true;
        });
    };

    const startClean = () => {
      const items = app.chosen();
      stopClean = false;
      const dry = opts.dryRun || opts.demo;
      cleanItems(items, {
        home: homedir(),
        dryRun: dry,
        keep: app.keep,
        onUpdate: (steps) => {
          if (app.cleanState) app.cleanState.steps = steps;
          dirty = true;
        },
        shouldStop: () => stopClean,
        readFree: opts.demo ? () => Promise.resolve(app.disk?.free ?? 0) : undefined,
      })
        .then((res) => {
          lastClean = res;
          if (app.cleanState) app.cleanState.result = res;
          if (!opts.demo) app.opts.history = readHistory();
          dirty = true;
        })
        .catch((e: Error) => {
          app.error = e?.message ?? String(e);
          app.screen = 'error';
          dirty = true;
        });
    };

    const handle = (eff: Effect) => {
      switch (eff.type) {
        case 'quit':
          return finish();
        case 'saveKeep':
          if (!opts.demo) saveKeep(app.keep);
          return;
        case 'reveal':
          spawn('/usr/bin/open', ['-R', eff.path], { stdio: 'ignore', detached: true }).unref();
          app.say('Showing it in Finder.');
          return;
        case 'fda':
          if (opts.demo) {
            app.say('In the demo this would open System Settings › Privacy & Security › Full Disk Access.');
            return;
          }
          spawn('/usr/bin/open', [FDA_SETTINGS], { stdio: 'ignore', detached: true }).unref();
          app.say('Opened System Settings. Turn on your terminal app there, then press r to scan again.');
          return;
        case 'rescan':
          return startScan();
        case 'clean':
          return startClean();
        case 'stop':
          stopClean = true;
          return;
        case 'undo': {
          if (!lastClean?.logPath) return;
          const r = runUndo(planUndo(homedir(), lastClean.logPath));
          app.undoDone(r.restored.length, r.restored.reduce((a, b) => a + b.bytes, 0));
          return;
        }
      }
    };

    const onData = (data: string) => {
      for (const ev of parseInput(data)) {
        if (ev.kind === 'key') {
          const eff = app.key(ev.key);
          if (eff) handle(eff);
        } else if (ev.kind === 'wheel') app.wheel(ev.dir);
        else if (ev.kind === 'click') {
          const hit = lastRows[ev.y]?.hit;
          if (hit) app.click(hit);
        }
      }
      dirty = true;
    };
    inp.on('data', onData);

    startScan();
  });
}
