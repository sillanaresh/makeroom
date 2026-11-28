import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { demoReport } from '../core/demo.js';
import { App } from '../ui/app.js';
import { parseInput } from '../ui/input.js';
import { rowWidth } from '../ui/screen.js';
import { size } from '../util/format.js';
import { truncate, truncateMiddle, width } from '../util/text.js';

describe('text', () => {
  it('measures wide characters as two columns', () => {
    assert.equal(width('abc'), 3);
    assert.equal(width('日本'), 4);
    assert.equal(width('●◐○'), 3);
  });
  it('cuts text to a width with an ellipsis', () => {
    assert.equal(truncate('hello world', 8), 'hello w…');
    assert.equal(width(truncateMiddle('~/code/studio/api/target', 20)), 20);
  });
  it('formats sizes like Finder', () => {
    assert.equal(size(153.5e9), '153.5 GB');
    assert.equal(size(812e6), '812 MB');
    assert.equal(size(0), '0 KB');
  });
});

describe('input', () => {
  it('reads arrows, keys, ctrl-c and mouse clicks', () => {
    const ev = parseInput('\x1b[A\x1b[Bk \r\x03\x1b[<0;10;5M\x1b[<65;1;1M');
    const names = ev.map((e) => (e.kind === 'key' ? e.key.name : e.kind));
    assert.deepEqual(names, ['up', 'down', 'char', 'space', 'enter', 'c', 'click', 'wheel']);
    const click = ev[6];
    assert.ok(click.kind === 'click' && click.x === 9 && click.y === 4);
  });
});

function app() {
  const a = new App({ demo: true, dryRun: false, keep: new Set(), history: [] });
  const r = demoReport();
  a.disk = r.disk;
  a.setReport(r, 0);
  a.screen = 'explore';
  return a;
}

describe('app', () => {
  it('selects safe items by default, but not busy ones or ones that need an answer', () => {
    const a = app();
    const chosen = a.chosen();
    assert.ok(chosen.length > 0);
    assert.ok(chosen.every((i) => i.verdict === 'safe' && !i.busy));
  });

  it('moves an item to Keep and back', () => {
    const a = app();
    a.group = 'ask';
    const item = a.current()!;
    a.key({ name: 'char', ch: 'k' });
    assert.equal(a.verdictOf(item), 'keep');
    assert.ok(!a.chosen().includes(item));
    a.group = 'keep';
    a.cursor.keep = a.list('keep').indexOf(item);
    a.key({ name: 'char', ch: 'u' });
    assert.equal(a.verdictOf(item), 'ask');
  });

  it('never lets you select something under Keep, macOS or Hidden', () => {
    const a = app();
    for (const g of ['keep', 'system', 'hidden'] as const) {
      a.group = g;
      const before = a.chosen().length;
      a.key({ name: 'space', ch: ' ' });
      assert.equal(a.chosen().length, before);
    }
  });

  it('asks you to select something before review', () => {
    const a = app();
    a.selected.clear();
    a.key({ name: 'enter' });
    assert.equal(a.screen, 'explore');
    assert.ok(a.message);
  });

  it('needs y on the review screen before anything is cleared', () => {
    const a = app();
    a.key({ name: 'enter' });
    assert.equal(a.screen, 'review');
    assert.equal(a.key({ name: 'enter' }), undefined);
    assert.deepEqual(a.key({ name: 'char', ch: 'y' }), { type: 'clean' });
  });

  it('offers undo after every real clean, not only the first one', () => {
    const a = new App({ demo: false, dryRun: false, keep: new Set(), history: [] });
    const r = demoReport();
    a.disk = r.disk;
    const cleanOnce = () => {
      a.setReport(r, 0);
      a.key({ name: 'enter' });
      assert.deepEqual(a.key({ name: 'char', ch: 'y' }), { type: 'clean' });
      a.cleanState!.result = { steps: [], freeBefore: 0, freeAfter: 1e9, trashed: 1e6, dryRun: false, startedAt: 0, endedAt: 1, logPath: '/history/clean.json' };
    };
    cleanOnce();
    assert.deepEqual(a.key({ name: 'char', ch: 'u' }), { type: 'undo' });
    a.undoDone(1, 1e6);
    assert.equal(a.key({ name: 'char', ch: 'u' }), undefined, 'one undo per clean');
    cleanOnce();
    assert.deepEqual(a.key({ name: 'char', ch: 'u' }), { type: 'undo' });
    // Without a saved record of where things went, there is nothing to undo.
    a.cleanState!.result!.logPath = undefined;
    assert.equal(a.key({ name: 'char', ch: 'u' }), undefined);
  });

  it('opens on the answer screen, with everything one key away', () => {
    const a = new App({ demo: true, dryRun: false, keep: new Set(), history: [] });
    const r = demoReport();
    a.disk = r.disk;
    a.setReport(r, 0);
    assert.equal(a.screen, 'home');
    a.key({ name: 'char', ch: 'e' });
    assert.equal(a.screen, 'explore');
    a.key({ name: 'escape' });
    assert.equal(a.screen, 'home');
    a.key({ name: 'enter' });
    assert.equal(a.screen, 'review');
    a.key({ name: 'escape' });
    assert.equal(a.screen, 'home');
    a.key({ name: 'char', ch: 'm' });
    assert.equal(a.screen, 'map');
    a.key({ name: 'escape' });
    assert.equal(a.screen, 'home');
  });

  it('draws the map so every box fits and selection works from it', () => {
    const a = app();
    a.key({ name: 'char', ch: 'm' });
    const out = a.render(120, 36, 10_000);
    assert.equal(out.length, 36);
    for (const r of out) assert.ok(rowWidth(r) <= 120);
    // Walk the boxes from the biggest; the first one that can be selected toggles.
    const before = a.chosen().length;
    for (let i = 0; i < 30 && a.chosen().length === before; i++) {
      a.key({ name: 'space', ch: ' ' });
      if (a.chosen().length === before) a.key({ name: 'right' });
    }
    assert.notEqual(a.chosen().length, before);
  });

  it('draws every screen inside the window at common sizes', () => {
    for (const [cols, rows] of [[80, 24], [100, 30], [120, 36], [200, 60]]) {
      const a = app();
      a.cleanState = { result: null, steps: a.chosen().map((item, i) => ({ item, progress: 0.5, status: i % 3 === 0 ? 'done' : i % 3 === 1 ? 'skipped' : 'running', message: 'cargo started running in this project' })), stopping: false, startedAt: 0 };
      for (const screen of ['home', 'explore', 'map', 'review', 'help', 'clean', 'scan'] as const) {
        a.screen = screen;
        for (const g of ['safe', 'ask', 'keep', 'system', 'hidden'] as const) {
          a.group = g;
          const out = a.render(cols, rows, 10_000);
          assert.equal(out.length, rows, `${screen} ${cols}x${rows} has ${out.length} rows`);
          for (const r of out) assert.ok(rowWidth(r) <= cols, `${screen}/${g} at ${cols}x${rows}: a line is ${rowWidth(r)} wide`);
        }
      }
    }
  });
});
