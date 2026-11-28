import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, lstatSync, readdirSync } from 'node:fs';
import { availableParallelism, homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { createInterface } from 'node:readline';

export interface MeasureProgress {
  /** Bytes measured so far (folders that are finished). */
  bytes: number;
  folders: number;
  current: string;
  rootsDone: number;
  rootsTotal: number;
  /** Top-level folders that are fully measured, with their sizes. */
  finished: { path: string; bytes: number }[];
}

export interface Measurement {
  /** Size in bytes of every measured folder of at least 64 kB, plus each folder `du` was started on and its direct subfolders, by absolute path. */
  sizes: Map<string, number>;
  /** Loose files at the top of the home folder and ~/Library. */
  looseBytes: number;
  /** Folders macOS refused to let us read. */
  unreadable: string[];
  roots: string[];
  folders: number;
}

/** Folders outside your home folder that are worth measuring. */
const SYSTEM_ROOTS = ['/Applications', '/opt/homebrew', '/usr/local', '/Library/Developer', '/Users/Shared'];

/**
 * Splits the disk into separate folders so several `du` processes can run at
 * once. ~/Library is split one level deeper because it is usually the largest.
 */
export function planRoots(home = homedir(), opts: { system?: boolean } = {}): { roots: string[]; looseBytes: number } {
  const roots: string[] = [];
  let looseBytes = 0;
  const addChildren = (dir: string, skip: Set<string>) => {
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      if (skip.has(e.name)) continue;
      const p = join(dir, e.name);
      if (e.isDirectory()) roots.push(p);
      else if (e.isFile()) {
        try {
          looseBytes += lstatSync(p).blocks * 512;
        } catch {
          // unreadable file, ignore
        }
      }
    }
  };
  addChildren(home, new Set(['Library']));
  addChildren(join(home, 'Library'), new Set());
  for (const r of opts.system === false ? [] : SYSTEM_ROOTS) {
    try {
      if (existsSync(r) && !lstatSync(r).isSymbolicLink()) roots.push(r);
    } catch {
      // ignore
    }
  }
  return { roots, looseBytes };
}

const DENIED = /^du: (.+): (Operation not permitted|Permission denied)$/;

/**
 * Folders deep down that are smaller than this still count toward the size of the
 * folder they are in, but are not kept one by one. Most folders on a Mac are tiny,
 * so this saves a lot of memory. Direct subfolders of each measured folder are always
 * kept, e.g., every app's folder in ~/Library/Caches, however small.
 */
const SMALLEST = 64 * 1024;

/**
 * Folders that are big and slow to measure in one go. They are measured in
 * pieces (their subfolders, at the same time), and their totals are added up
 * afterwards. Without this, /Applications alone (Xcode) held up the whole scan.
 */
function splitTargets(home: string): Set<string> {
  let xcodes: string[] = [];
  try {
    xcodes = readdirSync('/Applications').filter((n) => /^Xcode.*\.app$/.test(n));
  } catch {
    // no /Applications to look in
  }
  const dev = join(home, 'Library', 'Developer');
  return new Set([
    '/Applications',
    ...xcodes.flatMap((n) => [`/Applications/${n}`, `/Applications/${n}/Contents`]),
    '/opt/homebrew',
    '/Library/Developer',
    dev,
    join(dev, 'CoreSimulator'),
  ]);
}

interface Job {
  path: string;
  root: string;
}
interface Piece {
  path: string;
  root: string;
  loose: number;
  kids: string[];
}

/** Turns roots into `du` jobs, splitting the slow folders. The pieces of split folders go first, since they are the heaviest. */
function planJobs(roots: string[], split: Set<string>): { jobs: Job[]; pieces: Piece[] } {
  const heavy: Job[] = [];
  const light: Job[] = [];
  const pieces: Piece[] = [];
  const walk = (dir: string, root: string): void => {
    if (split.has(dir)) {
      try {
        const entries = readdirSync(dir, { withFileTypes: true });
        const piece: Piece = { path: dir, root, loose: 0, kids: [] };
        pieces.push(piece);
        for (const e of entries) {
          const p = join(dir, e.name);
          if (e.isDirectory()) {
            piece.kids.push(p);
            walk(p, root);
          } else {
            try {
              piece.loose += lstatSync(p).blocks * 512;
            } catch {
              // unreadable file, ignore
            }
          }
        }
        return;
      } catch {
        // can't list it: measure it whole
      }
    }
    (root === dir ? light : heavy).push({ path: dir, root });
  };
  for (const r of roots) walk(r, r);
  return { jobs: [...heavy, ...light], pieces };
}

/**
 * Measures folders with `du`, the same tool macOS uses. It counts the space
 * files really take on disk, counts hard links once, and stays on this disk
 * (-x), so simulator disks and network drives are not counted twice.
 */
export function measure(
  roots: string[],
  looseBytes: number,
  onProgress: (p: MeasureProgress) => void,
  opts: { concurrency?: number; signal?: AbortSignal; home?: string } = {},
): Promise<Measurement> {
  const sizes = new Map<string, number>();
  const unreadable: string[] = [];
  const children = new Set<ChildProcess>();
  const partial = new Map<string, number>();
  const { jobs, pieces } = planJobs(roots, splitTargets(opts.home ?? homedir()));
  const pending = new Map<string, number>(roots.map((r) => [r, 0]));
  for (const j of jobs) pending.set(j.root, (pending.get(j.root) ?? 0) + 1);
  let finished = looseBytes;
  let folders = 0;
  let current = '';
  let rootsDone = 0;
  const finishedList: { path: string; bytes: number }[] = [];
  let next = 0;
  // Enough at once to keep the disk busy, but not so many that they fight each other.
  const limit = opts.concurrency ?? Math.max(6, Math.min(12, availableParallelism()));

  const progress = () => {
    let p = finished;
    for (const v of partial.values()) p += v;
    onProgress({ bytes: p, folders, current, rootsDone, rootsTotal: roots.length, finished: finishedList });
  };

  /** When every piece of a root is measured, add up its split folders, deepest first. */
  const finishRoot = (root: string) => {
    for (const piece of pieces.filter((x) => x.root === root).reverse()) {
      sizes.set(piece.path, piece.loose + piece.kids.reduce((a, k) => a + (sizes.get(k) ?? 0), 0));
      finished += piece.loose;
      folders++;
    }
    rootsDone++;
    finishedList.push({ path: root, bytes: sizes.get(root) ?? 0 });
  };

  return new Promise((resolve, reject) => {
    let active = 0;
    let stopped = false;
    let lastEmit = 0;

    opts.signal?.addEventListener('abort', () => {
      stopped = true;
      for (const c of children) c.kill('SIGKILL');
      reject(new Error('aborted'));
    });

    // A split folder with no subfolders has no jobs; it is finished right away.
    for (const [root, n] of pending) if (n === 0) finishRoot(root);

    const startNext = () => {
      if (stopped) return;
      if (next >= jobs.length && active === 0) {
        progress();
        resolve({ sizes, looseBytes, unreadable, roots, folders });
        return;
      }
      while (active < limit && next < jobs.length) {
        const job = jobs[next++];
        const dir = job.path;
        active++;
        partial.set(dir, 0);
        const child = spawn('/usr/bin/du', ['-k', '-x', dir], { stdio: ['ignore', 'pipe', 'pipe'] });
        children.add(child);
        const out = createInterface({ input: child.stdout });
        out.on('line', (line) => {
          const tab = line.indexOf('\t');
          if (tab < 0) return;
          const kb = Number(line.slice(0, tab));
          const path = line.slice(tab + 1);
          if (!Number.isFinite(kb)) return;
          const bytes = kb * 1024;
          const top = dirname(path) === dir;
          if (bytes >= SMALLEST || top || path === dir) sizes.set(path, bytes);
          folders++;
          current = path;
          if (top) partial.set(dir, (partial.get(dir) ?? 0) + bytes);
          const now = Date.now();
          if (now - lastEmit > 60) {
            lastEmit = now;
            progress();
          }
        });
        const err = createInterface({ input: child.stderr });
        err.on('line', (line) => {
          const m = DENIED.exec(line);
          if (m) unreadable.push(m[1]);
        });
        child.on('error', () => {
          // du is part of macOS; if it cannot start, treat the folder as unreadable.
          unreadable.push(dir);
        });
        child.on('close', () => {
          children.delete(child);
          active--;
          partial.delete(dir);
          finished += sizes.get(dir) ?? 0;
          const left = (pending.get(job.root) ?? 1) - 1;
          pending.set(job.root, left);
          if (left === 0) finishRoot(job.root);
          progress();
          startNext();
        });
      }
    };
    startNext();
  });
}

/** Folders that only Full Disk Access unlocks. If one of them can be read, access was granted. */
export function hasFullDiskAccess(home = homedir()): boolean {
  for (const p of ['Library/Mail', 'Library/Safari', 'Library/Messages']) {
    const full = join(home, p);
    if (!existsSync(full)) continue;
    try {
      readdirSync(full);
      return true;
    } catch {
      return false;
    }
  }
  return true;
}
