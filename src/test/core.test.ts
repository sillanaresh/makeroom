import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { classify, type Lookups } from '../core/classify.js';
import { assertRemovable, cleanItems } from '../core/clean.js';
import { measure, planRoots } from '../core/scan.js';
import { planUndo, runUndo } from '../core/undo.js';
import type { DiskInfo, Report } from '../core/types.js';
import { makeHome } from './fixture.js';

const disk: DiskInfo = { name: 'Test', total: 100e9, free: 50e9, used: 50e9, macos: 10e9, dataUsed: 40e9, source: 'apfs' };

async function scan(home: string, lookups?: Lookups): Promise<Report> {
  const { roots, looseBytes } = planRoots(home, { system: false });
  const m = await measure(roots, looseBytes, () => {});
  return classify({ m, disk, home, fullDiskAccess: true, elapsedMs: 0, selfPath: '/nowhere', simulators: false, lookups });
}

describe('scan and rules', () => {
  let home: string;
  let report: Report;
  before(async () => {
    home = makeHome();
    report = await scan(home);
  });
  after(() => rmSync(home, { recursive: true, force: true }));

  it('finds ignored build folders in a git project and marks them safe', () => {
    const it = report.items.find((i) => i.id === 'build:' + join(home, 'code', 'app'));
    assert.ok(it, 'build item exists');
    assert.equal(it.verdict, 'safe');
    const names = it.parts.map((p) => p.path.split('/').pop()).sort();
    assert.deepEqual(names, ['node_modules', 'target']);
  });

  it('never counts a folder that git tracks as safe', () => {
    const safe = report.items.filter((i) => i.verdict === 'safe').flatMap((i) => i.parts.map((p) => p.path));
    assert.ok(!safe.includes(join(home, 'code', 'app', 'dist')));
    const tracked = report.items.find((i) => i.id === 'tracked:' + join(home, 'code', 'app'));
    assert.equal(tracked?.verdict, 'keep');
  });

  it('asks about build folders outside git instead of choosing', () => {
    const it = report.items.find((i) => i.id === 'nogit:' + join(home, 'code', 'loose'));
    assert.equal(it?.verdict, 'ask');
    assert.equal(it?.preselect, false);
  });

  it('finds build folders in copies of projects that AI agents made, and says which agent', () => {
    const codex = report.items.find((i) => i.id === 'build:' + join(home, '.codex', 'worktrees', 'a1b2', 'app'));
    assert.equal(codex?.verdict, 'safe');
    assert.equal(codex?.title, 'a1b2/app');
    assert.match(codex?.note ?? '', /^Codex copy · /);
    const claude = report.items.find((i) => i.id === 'build:' + join(home, 'code', 'app', '.claude', 'worktrees', 'fix-login'));
    assert.equal(claude?.verdict, 'safe');
    assert.equal(claude?.title, 'app/fix-login');
    assert.match(claude?.note ?? '', /^Claude Code copy · /);
    assert.deepEqual(claude?.parts.map((p) => basename(p.path)), ['node_modules']);
  });

  it('counts a project as in use when it cannot check for running programs', async () => {
    const unknown: Lookups = { procs: Promise.resolve(null), apps: Promise.resolve(new Map()), sims: Promise.resolve(null) };
    const r = await scan(home, unknown);
    const it = r.items.find((i) => i.id === 'build:' + join(home, 'code', 'app'));
    assert.equal(it?.busy, true);
    assert.equal(it?.preselect, false);
    assert.ok(it?.checks.some((c) => c.ok === false && c.text.includes('could not check')));
  });

  it('ignores build folders inside tool folders like ~/.nvm', () => {
    const all = report.items.flatMap((i) => (i.verdict === 'safe' || i.verdict === 'ask' ? i.parts.map((p) => p.path) : []));
    assert.ok(!all.some((p) => p.includes('/.nvm/')));
  });

  it("leaves Apple's own caches alone", () => {
    const caches = report.items.find((i) => i.id === 'rule:app-caches');
    assert.ok(caches);
    const names = caches.parts.map((p) => p.path.split('/').pop());
    assert.deepEqual(names, ['com.example.editor']);
  });

  it('suggests installers, but not other downloads, and only to the Trash', () => {
    const it = report.items.find((i) => i.id === 'rule:installers');
    assert.equal(it?.verdict, 'ask');
    assert.equal(it?.action.type, 'trash');
    assert.deepEqual(it?.parts.map((p) => p.path.split('/').pop()), ['Installer.dmg']);
  });

  it('never follows a link to a build folder', () => {
    const all = report.items.flatMap((i) => i.parts.map((p) => p.path));
    assert.ok(!all.includes(join(home, 'links', 'node_modules')));
  });

  it('counts every byte once: items add up to what was measured', () => {
    // Folders under 1 MB are left off the list, so a little can be missing, but nothing is counted twice.
    const counted = report.items.filter((i) => i.verdict !== 'system' && i.verdict !== 'hidden').reduce((a, i) => a + i.bytes, 0);
    assert.ok(counted <= report.measured && report.measured - counted < 2e6, `${counted} vs ${report.measured}`);
  });
});

describe('cleaning', () => {
  let home: string;
  let report: Report;
  const prevHome = process.env.HOME;
  before(async () => {
    home = makeHome();
    process.env.HOME = home; // the history log goes to the test home, not yours
    report = await scan(home);
  });
  after(() => {
    process.env.HOME = prevHome;
    rmSync(home, { recursive: true, force: true });
  });

  // A pretend Trash inside the test home, so tests never put anything in your real Trash.
  let n = 0;
  const trash = async (p: string) => {
    const to = join(home, '.Trash', `${basename(p)} ${++n}`);
    mkdirSync(join(home, '.Trash'), { recursive: true });
    renameSync(p, to);
    return to;
  };
  const opts = (keep = new Set<string>()) => ({ home, dryRun: false, keep, onUpdate: () => {}, shouldStop: () => false, readFree: async () => 1e9, trash });

  it('a dry run changes nothing', async () => {
    const it = report.items.find((i) => i.ruleId === 'build')!;
    const res = await cleanItems([it], { ...opts(), dryRun: true });
    assert.equal(res.steps[0].status, 'done');
    assert.ok(existsSync(join(home, 'code', 'app', 'node_modules')));
  });

  it('skips anything on the keep list, even if it was selected', async () => {
    const it = report.items.find((i) => i.ruleId === 'build')!;
    const res = await cleanItems([it], opts(new Set([it.id])));
    assert.equal(res.steps[0].status, 'skipped');
    assert.ok(existsSync(join(home, 'code', 'app', 'node_modules')));
  });

  it('skips a build folder that git started tracking after the scan', async () => {
    const app = join(home, 'code', 'app');
    execFileSync('git', ['add', '-f', 'node_modules/left-pad/index.js'], { cwd: app });
    const it = report.items.find((i) => i.ruleId === 'build')!;
    const res = await cleanItems([it], opts());
    assert.equal(res.steps[0].status, 'done');
    assert.ok(existsSync(join(app, 'node_modules')), 'tracked folder kept');
    assert.ok(!existsSync(join(app, 'target')), 'untracked folder removed');
    assert.ok(existsSync(join(app, 'dist')), 'tracked dist kept');
    assert.ok(existsSync(join(app, 'src', 'index.js')), 'source kept');
    execFileSync('git', ['rm', '-q', '--cached', 'node_modules/left-pad/index.js'], { cwd: app });
  });

  it('clears app caches but keeps the folders around them', async () => {
    const it = report.items.find((i) => i.id === 'rule:app-caches')!;
    await cleanItems([it], opts());
    assert.ok(!existsSync(join(home, 'Library', 'Caches', 'com.example.editor')));
    assert.ok(existsSync(join(home, 'Library', 'Caches', 'com.apple.Safari')));
  });

  it('clears an ignored build folder in a git project for real, without mistaking its own git for a running program', async () => {
    const it = report.items.find((i) => i.ruleId === 'build')!;
    const res = await cleanItems([it], opts());
    assert.equal(res.steps[0].status, 'done', res.steps[0].message);
    for (const p of it.parts) assert.ok(!existsSync(p.path));
  });

  it('writes a history log for a real clean', async () => {
    const it = report.items.find((i) => i.id === 'nogit:' + join(home, 'code', 'loose'))!;
    const res = await cleanItems([it], opts());
    assert.ok(res.logPath && res.logPath.startsWith(join(home, '.makeroom', 'history')));
    assert.ok(existsSync(res.logPath));
  });

  it('undo puts back what went to the Trash, and never overwrites anything', async () => {
    const dmg = join(home, 'Downloads', 'Installer.dmg');
    const it = report.items.find((i) => i.ruleId === 'installers')!;
    const res = await cleanItems([it], opts());
    assert.ok(!existsSync(dmg));
    // The finish screen asks for its own clean by file, and never gets a different one.
    assert.equal(planUndo(home, join(home, 'not-this-clean.json')).entry, null);
    const plan = planUndo(home, res.logPath);
    assert.equal(plan.back.length, 1);
    const r = runUndo(plan);
    assert.equal(r.restored.length, 1);
    assert.ok(existsSync(dmg));
    assert.ok(JSON.parse(readFileSync(plan.entry!.file!, 'utf8')).undoneAt, 'the log remembers it was undone');

    // If something new sits where the old thing was, undo leaves both alone.
    await cleanItems([it], opts());
    writeFileSync(dmg, 'new');
    const again = planUndo(home);
    assert.equal(again.back.length, 0);
    assert.ok(again.blocked.some((b) => b.reason.includes('already in its place')));
  });
});

describe('last line of defence', () => {
  let home: string;
  before(() => {
    home = makeHome();
  });
  after(() => rmSync(home, { recursive: true, force: true }));

  it('refuses the home folder, its top level, links and paths outside it', () => {
    assert.throws(() => assertRemovable(home, home));
    assert.throws(() => assertRemovable(join(home, 'code'), home));
    assert.throws(() => assertRemovable('/tmp/other/thing', home));
    assert.throws(() => assertRemovable(home + '/code/../code/app', home));
    assert.throws(() => assertRemovable(join(home, 'links', 'node_modules'), home));
    symlinkSync(join(home, 'code'), join(home, 'codelink'));
    assert.throws(() => assertRemovable(join(home, 'codelink', 'app'), home));
    assert.doesNotThrow(() => assertRemovable(join(home, 'code', 'app'), home));
  });
});
