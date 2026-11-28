import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

const MB = 1024 * 1024;

export function file(path: string, bytes = 1024) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, Buffer.alloc(bytes, 7));
}

function git(cwd: string, ...args: string[]) {
  execFileSync('git', ['-c', 'user.email=test@example.com', '-c', 'user.name=test', ...args], { cwd, stdio: 'ignore' });
}

/**
 * A pretend home folder with every case the rules must get right:
 * - app:     a git project with ignored node_modules and target (safe), and a dist folder git tracks (protected)
 * - agents:  copies of app made by Codex (~/.codex/worktrees) and Claude Code (app/.claude/worktrees), each with node_modules (safe)
 * - loose:   a project outside git (your call)
 * - .nvm:    a tool folder with node_modules inside (must be ignored completely)
 * - Library: an app cache (safe) and an Apple cache (left alone)
 * - Downloads: an installer (your call) and a document (yours)
 * - linked:  a symlink to a build folder (never followed)
 */
export function makeHome(): string {
  const home = realpathSync(mkdtempSync(join(tmpdir(), 'makeroom-test-')));
  const app = join(home, 'code', 'app');
  file(join(app, 'package.json'), 20);
  file(join(app, 'Cargo.toml'), 20);
  file(join(app, 'src', 'index.js'), 100);
  file(join(app, '.gitignore'), 0);
  writeFileSync(join(app, '.gitignore'), 'node_modules/\ntarget\n');
  file(join(app, 'node_modules', 'left-pad', 'index.js'), 3 * MB);
  file(join(app, 'target', 'debug', 'app'), 4 * MB);
  file(join(app, 'dist', 'bundle.js'), 11 * MB);
  git(app, 'init', '-q');
  git(app, 'add', '.');
  git(app, 'commit', '-q', '-m', 'init');
  // Copies of app that AI agents made for tasks: git worktrees in hidden folders, each with its own node_modules.
  const codex = join(home, '.codex', 'worktrees', 'a1b2', 'app');
  git(app, 'worktree', 'add', '-q', codex);
  file(join(codex, 'node_modules', 'left-pad', 'index.js'), 3 * MB);
  const claude = join(app, '.claude', 'worktrees', 'fix-login');
  git(app, 'worktree', 'add', '-q', claude);
  file(join(claude, 'node_modules', 'left-pad', 'index.js'), 3 * MB);

  const loose = join(home, 'code', 'loose');
  file(join(loose, 'package.json'), 20);
  file(join(loose, 'node_modules', 'x', 'index.js'), 2 * MB);

  file(join(home, '.nvm', 'versions', 'node', 'v20', 'package.json'), 20);
  file(join(home, '.nvm', 'versions', 'node', 'v20', 'node_modules', 'npm', 'index.js'), 2 * MB);

  file(join(home, 'Library', 'Caches', 'com.example.editor', 'blob'), 2 * MB);
  file(join(home, 'Library', 'Caches', 'com.apple.Safari', 'blob'), 2 * MB);

  file(join(home, 'Downloads', 'Installer.dmg'), 2 * MB);
  file(join(home, 'Downloads', 'Notes.pdf'), 2 * MB);

  mkdirSync(join(home, 'links'), { recursive: true });
  symlinkSync(join(app, 'node_modules'), join(home, 'links', 'node_modules'));
  return home;
}
