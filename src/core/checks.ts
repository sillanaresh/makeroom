import { existsSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import { run, which } from '../util/exec.js';

/** Walks up from `dir` to the folder that holds `.git` (a folder, or a file for worktrees). */
export function findRepoRoot(dir: string, stopAt: string): string | null {
  let d = dir;
  while (d.length >= stopAt.length) {
    if (existsSync(join(d, '.git'))) return d;
    const up = dirname(d);
    if (up === d) break;
    d = up;
  }
  return null;
}

export interface GitVerdict {
  ignored: boolean;
  tracked: boolean;
}

/**
 * Asks git about several folders in one project at once:
 * is each folder ignored, and does git track any file inside it?
 * A folder is only treated as rebuildable when it is ignored and holds no tracked files.
 */
export async function gitCheck(repo: string, folders: string[]): Promise<Map<string, GitVerdict>> {
  const out = new Map<string, GitVerdict>();
  for (const f of folders) out.set(f, { ignored: false, tracked: true });
  const git = which('git');
  if (!git || folders.length === 0) return out;
  const rel = folders.map((f) => relative(repo, f));

  const ign = await run(git, ['-C', repo, 'check-ignore', '--stdin', '-z'], {
    input: rel.map((r) => r + '/').join('\0') + '\0',
    timeout: 20_000,
  });
  // Exit code 1 means "nothing is ignored", which is a valid answer.
  if (ign.code !== 0 && ign.code !== 1) return out;
  const ignored = new Set(ign.stdout.split('\0').filter(Boolean).map((p) => p.replace(/\/$/, '')));

  const ls = await run(git, ['-C', repo, 'ls-files', '-z', '--', ...rel], { timeout: 20_000 });
  if (ls.code !== 0) return out;
  const tracked = ls.stdout.split('\0').filter(Boolean);

  folders.forEach((f, i) => {
    const r = rel[i];
    const isTracked = tracked.some((t) => t === r || t.startsWith(r + '/'));
    out.set(f, { ignored: ignored.has(r), tracked: isTracked });
  });
  return out;
}

export interface Proc {
  pid: number;
  cmd: string;
  cwd: string;
}

/** Programs that sit in a folder without using it; a shell open in a project is not "running" anything. */
const IDLE = new Set(['zsh', '-zsh', 'bash', '-bash', 'sh', 'fish', 'login', 'tmux', 'screen', 'npm', 'npx', 'less', 'man']);

/**
 * Every process and the folder it is working in, from `lsof`.
 * Returns null when lsof could not answer, so callers can treat "unknown" as busy.
 */
export async function workingFolders(): Promise<Proc[] | null> {
  const r = await run('/usr/sbin/lsof', ['-a', '-d', 'cwd', '-R', '-FpcRn'], { timeout: 10_000 });
  if (r.timedOut || r.code === null || (r.code !== 0 && !r.stdout)) return null;
  const procs: Proc[] = [];
  let pid = 0;
  let ppid = 0;
  let cmd = '';
  for (const line of r.stdout.split('\n')) {
    const tag = line[0];
    const val = line.slice(1);
    if (tag === 'p') pid = Number(val);
    else if (tag === 'R') ppid = Number(val);
    else if (tag === 'c') cmd = val;
    else if (tag === 'n' && val.startsWith('/')) {
      // Skip makeroom itself, whatever started it, and anything makeroom started (like its own git checks).
      if (pid === process.pid || pid === process.ppid || ppid === process.pid || IDLE.has(cmd)) continue;
      procs.push({ pid, cmd, cwd: val });
    }
  }
  return procs;
}

/**
 * Why `folder` is in use, or undefined when nothing runs in it.
 * When lsof could not answer, nobody knows, and that counts as in use.
 */
export function busyIn(folder: string, procs: Proc[] | null): string | undefined {
  if (!procs) return 'makeroom could not check for running programs';
  const p = procs.find((x) => x.cwd === folder || x.cwd.startsWith(folder + sep));
  return p ? `${p.cmd} is running in this project` : undefined;
}

/** Open apps, by bundle id (like com.apple.Safari) to their name. */
export async function openApps(): Promise<Map<string, string>> {
  const r = await run('/usr/bin/lsappinfo', ['list'], { timeout: 10_000 });
  const apps = new Map<string, string>();
  // Each app starts with a line like:  12) "Safari" ASN:0x0-0x2d02d:
  for (const block of r.stdout.split(/\n(?=\s*\d+\) ")/)) {
    const name = /\d+\) "([^"]+)"/.exec(block)?.[1];
    const id = /bundleID="([^"]+)"/.exec(block)?.[1];
    if (id) apps.set(id, name ?? id);
  }
  return apps;
}
