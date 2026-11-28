import { existsSync, lstatSync, readdirSync, realpathSync, renameSync } from 'node:fs';
import { homedir } from 'node:os';
import { rm } from 'node:fs/promises';
import { basename, dirname, join, resolve, sep } from 'node:path';
import { run } from '../util/exec.js';
import { busyIn, gitCheck, openApps, workingFolders } from './checks.js';
import { readFree, readFreeSettled } from './disk.js';
import { writeLog } from './store.js';
import type { CleanResult, CleanStep, Item, Part } from './types.js';

export interface CleanOptions {
  home: string;
  dryRun: boolean;
  keep: Set<string>;
  onUpdate: (steps: CleanStep[]) => void;
  shouldStop: () => boolean;
  /** Reads free space; the demo passes its own so it never touches the disk. */
  readFree?: () => Promise<number>;
  /** Moves a path to the Trash and says where it went. Tests pass their own, so your real Trash is never used. */
  trash?: (path: string) => Promise<string | undefined>;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * The last line of defence. Whatever the rules said, a path is only removed
 * when it is absolute, inside your home folder, at least two folders deep,
 * not a link, and reached without passing through a link.
 */
export function assertRemovable(path: string, home: string): void {
  if (resolve(path) !== path) throw new Error('not a clean absolute path');
  if (!path.startsWith(home + sep)) throw new Error('outside your home folder');
  const depth = path.slice(home.length + 1).split(sep).length;
  if (depth < 2) throw new Error('too close to the top of your home folder');
  const st = lstatSync(path);
  if (st.isSymbolicLink()) throw new Error('is a link');
  if (realpathSync(dirname(path)) !== dirname(path)) throw new Error('is reached through a link');
}

/** Checks an item again, seconds before removal. Returns what is still safe to remove. */
async function recheck(item: Item, opts: CleanOptions): Promise<{ parts: Part[]; reason?: string }> {
  if (opts.keep.has(item.id)) return { parts: [], reason: 'on your keep list' };
  let parts: Part[] = [];
  const dropped: string[] = [];
  for (const p of item.parts) {
    try {
      lstatSync(p.path);
    } catch {
      continue; // already gone
    }
    if (item.action.type === 'command') {
      parts.push(p);
      continue;
    }
    try {
      assertRemovable(p.path, opts.home);
      parts.push(p);
    } catch (e) {
      dropped.push(`${basename(p.path)} ${(e as Error).message}`);
    }
  }

  if (item.recheck === 'git' && item.repo) {
    // Look for running programs first, then ask git. Doing both at once once made makeroom see its own git as "running".
    const procs = await workingFolders();
    const verdicts = await gitCheck(item.repo, parts.map((p) => p.path));
    const busy = busyIn(item.repo, procs);
    if (busy) return { parts: [], reason: `${busy.cmd} is running in this project now` };
    parts = parts.filter((p) => verdicts.get(p.path)?.ignored && !verdicts.get(p.path)?.tracked);
    if (!parts.length) return { parts, reason: 'git no longer ignores these folders' };
  }
  if (item.recheck === 'app-caches') {
    const apps = await openApps();
    parts = parts.filter((p) => !apps.has(basename(p.path)));
  }
  if (!parts.length && item.action.type !== 'command') {
    return { parts, reason: dropped[0] ?? 'already gone' };
  }
  return { parts };
}

async function removeForGood(p: Part, contents: boolean, home: string) {
  if (!contents) {
    await rm(p.path, { recursive: true, force: true, maxRetries: 2 });
    return;
  }
  for (const name of readdirSync(p.path)) {
    const child = join(p.path, name);
    assertRemovable(child, home);
    await rm(child, { recursive: true, force: true, maxRetries: 2 });
  }
}

/**
 * Moves a path into the Trash folder with one rename. The Trash is on the same
 * disk as the home folder, so nothing is copied. Used on Macs before macOS 15,
 * which have no trash command.
 */
export function trashByRename(path: string): string {
  const dir = join(homedir(), '.Trash');
  let to = join(dir, basename(path));
  if (existsSync(to)) to = join(dir, `${basename(path)} (makeroom ${Date.now()})`);
  renameSync(path, to);
  return to;
}

/** Moves a path to the Trash and returns where it ended up, so it can be put back later. */
export async function moveToTrash(path: string): Promise<string | undefined> {
  if (existsSync('/usr/bin/trash')) {
    const r = await run('/usr/bin/trash', ['-v', path], { timeout: 120_000 });
    if (r.code === 0) return /Moved "(.*)" to "(.*)"/.exec(`${r.stdout}\n${r.stderr}`)?.[2];
  }
  try {
    return trashByRename(path);
  } catch {
    // e.g., the item is on another disk; ask Finder instead
  }
  // Last resort: ask Finder, which also allows "Put Back", and tells us where the item went. macOS may ask once for permission.
  const script = `tell application "Finder" to return POSIX path of ((delete (POSIX file ${JSON.stringify(path)} as alias)) as alias)`;
  const f = await run('/usr/bin/osascript', ['-e', script], { timeout: 120_000 });
  if (f.code !== 0) throw new Error('could not move it to the Trash');
  return f.stdout.trim().replace(/\/$/, '') || undefined;
}

async function perform(step: CleanStep, parts: Part[], opts: CleanOptions, result: CleanResult) {
  const { item } = step;
  const update = () => opts.onUpdate(result.steps);
  const total = parts.reduce((a, p) => a + p.bytes, 0) || 1;
  let done = 0;

  if (opts.dryRun) {
    const ms = 250 + Math.min(1400, (item.bytes / 1e9) * 60);
    const t0 = Date.now();
    while (Date.now() - t0 < ms) {
      step.progress = (Date.now() - t0) / ms;
      update();
      await sleep(40);
    }
    step.progress = 1;
    if (item.action.type === 'trash') result.trashed += item.bytes;
    return;
  }

  const a = item.action;
  if (a.type === 'command') {
    step.progress = 0.05;
    update();
    const r = await run(a.bin, a.args, { timeout: 15 * 60_000 });
    if (r.code !== 0) {
      if (a.fallback !== 'delete') throw new Error((r.stderr || r.stdout).trim().split('\n')[0] || `${a.label} failed`);
      for (const p of parts) {
        assertRemovable(p.path, opts.home);
        await removeForGood(p, !!item.contents, opts.home);
      }
    }
    step.progress = 1;
    return;
  }

  for (const p of parts) {
    if (opts.shouldStop()) throw new Error('stopped');
    assertRemovable(p.path, opts.home);
    if (a.type === 'trash') {
      const to = await (opts.trash ?? moveToTrash)(p.path);
      if (to) (step.moved ??= []).push({ from: p.path, to });
      result.trashed += p.bytes;
    } else if (a.type === 'delete') {
      await removeForGood(p, !!item.contents, opts.home);
    }
    done += p.bytes;
    step.progress = done / total;
    update();
  }
}

export async function cleanItems(items: Item[], opts: CleanOptions): Promise<CleanResult> {
  const steps: CleanStep[] = items.map((item) => ({ item, status: 'waiting', progress: 0 }));
  const readFreeNow = opts.readFree ?? readFree;
  const result: CleanResult = {
    steps,
    freeBefore: await readFreeNow(),
    freeAfter: 0,
    trashed: 0,
    dryRun: opts.dryRun,
    startedAt: Date.now(),
    endedAt: 0,
  };
  const update = () => opts.onUpdate(steps);
  update();

  for (const step of steps) {
    if (opts.shouldStop()) {
      step.status = 'skipped';
      step.message = 'you stopped before this one';
      continue;
    }
    step.status = 'checking';
    update();
    // The re-check only reads, so a dry run does it too and shows exactly what a real run would skip.
    const { parts, reason } = await recheck(step.item, opts);
    if (reason) {
      step.status = 'skipped';
      step.message = reason;
      update();
      continue;
    }
    step.status = 'running';
    update();
    try {
      await perform(step, parts, opts, result);
      step.status = 'done';
    } catch (e) {
      step.status = 'failed';
      step.message = (e as Error).message;
    }
    update();
  }

  result.freeAfter = opts.dryRun ? result.freeBefore : opts.readFree ? await opts.readFree() : await readFreeSettled();
  result.endedAt = Date.now();
  if (!opts.dryRun) result.logPath = writeLog(result);
  update();
  return result;
}
