import type { Action, Question, Verdict } from './types.js';

/* ------------------------------------------------------------------------
 * Build folders inside your projects.
 * A folder only counts when the file that proves what it is sits next to it
 * (node_modules needs a package.json, target needs a Cargo.toml, and so on),
 * and later git must confirm it is ignored and holds no tracked files.
 * ---------------------------------------------------------------------- */

export interface BuildSpec {
  name: string;
  /** Any of these files in the parent folder proves what the folder is. */
  markers?: string[];
  /** Or a file that must exist inside the folder. */
  inside?: string;
  /** How it comes back, as a short command. */
  back: string;
}

export const BUILD_SPECS: BuildSpec[] = [
  { name: 'node_modules', markers: ['package.json'], back: 'npm install' },
  { name: 'target', markers: ['Cargo.toml'], back: 'cargo build' },
  { name: '.next', markers: ['package.json'], back: 'next build' },
  { name: '.nuxt', markers: ['package.json'], back: 'nuxt build' },
  { name: '.svelte-kit', markers: ['package.json'], back: 'vite build' },
  { name: '.turbo', markers: ['package.json', 'turbo.json'], back: 'turbo run build' },
  { name: '.parcel-cache', markers: ['package.json'], back: 'the next parcel build' },
  { name: '.angular', markers: ['angular.json'], back: 'ng build' },
  { name: '.expo', markers: ['package.json'], back: 'expo start' },
  { name: 'dist', markers: ['package.json', 'pyproject.toml', 'setup.py'], back: 'the project build' },
  { name: 'build', markers: ['package.json', 'build.gradle', 'build.gradle.kts', 'CMakeLists.txt', 'pubspec.yaml', 'pyproject.toml', 'setup.py'], back: 'the project build' },
  { name: 'coverage', markers: ['package.json'], back: 'the next test run' },
  { name: '.venv', inside: 'pyvenv.cfg', back: 'uv sync' },
  { name: 'venv', inside: 'pyvenv.cfg', back: 'pip install' },
  { name: 'Pods', markers: ['Podfile'], back: 'pod install' },
  { name: '.gradle', markers: ['settings.gradle', 'settings.gradle.kts', 'build.gradle', 'build.gradle.kts'], back: 'the next Gradle build' },
  { name: '.dart_tool', markers: ['pubspec.yaml'], back: 'flutter pub get' },
  { name: '.build', markers: ['Package.swift'], back: 'swift build' },
  { name: '.zig-cache', markers: ['build.zig'], back: 'zig build' },
  { name: 'zig-out', markers: ['build.zig'], back: 'zig build' },
];

export const BUILD_BY_NAME = new Map(BUILD_SPECS.map((s) => [s.name, s]));

/** Plain names for build folders, shown in the list instead of the folder names. */
const PLAIN_KIND: Record<string, string> = {
  node_modules: 'npm packages',
  target: 'Rust build',
  '.next': 'Next.js build',
  '.nuxt': 'Nuxt build',
  '.svelte-kit': 'SvelteKit build',
  '.turbo': 'Turbo cache',
  '.parcel-cache': 'Parcel cache',
  '.angular': 'Angular cache',
  '.expo': 'Expo cache',
  dist: 'build output',
  build: 'build output',
  coverage: 'test coverage',
  '.venv': 'Python packages',
  venv: 'Python packages',
  Pods: 'iOS packages',
  '.gradle': 'Gradle cache',
  '.dart_tool': 'Dart tools',
  '.build': 'Swift build',
  '.zig-cache': 'Zig cache',
  'zig-out': 'Zig build',
};

/** "target, node_modules" becomes "Rust build, npm packages". */
export function plainKinds(names: string[]): string {
  return [...new Set(names.map((n) => PLAIN_KIND[n] ?? n))].join(', ');
}

/* ------------------------------------------------------------------------
 * Copies of projects made by AI coding agents.
 * Agents give each task its own copy of the project (a git worktree), and
 * each copy gets its own node_modules or target. Most agents keep these
 * copies in hidden folders. makeroom skips hidden folders, because those
 * belong to tools, but it looks inside these. Every build folder in them
 * gets the same checks as in any other project.
 * ---------------------------------------------------------------------- */

export const AGENT_WORKTREES: { agent: string; path: string[] }[] = [
  { agent: 'Claude Code', path: ['.claude', 'worktrees'] }, // inside each project
  { agent: 'Codex', path: ['.codex', 'worktrees'] },
  { agent: 'Cursor', path: ['.cursor', 'worktrees'] },
  { agent: 'OpenCode', path: ['.local', 'share', 'opencode', 'worktree'] },
];

/**
 * When the hidden folder at segs[i] is where an agent keeps its copies, returns the
 * agent and the index just past that folder. Any other hidden folder with a
 * `worktrees` folder inside counts too, because new agents keep appearing.
 * Conductor keeps its copies in ~/conductor, which is not hidden, so it needs no entry.
 */
export function agentWorktrees(segs: string[], i: number): { agent: string | null; end: number } | undefined {
  for (const a of AGENT_WORKTREES) {
    if (a.path.every((s, k) => segs[i + k] === s)) return { agent: a.agent, end: i + a.path.length };
  }
  if (segs[i] !== '.git' && segs[i].startsWith('.') && segs[i + 1] === 'worktrees') return { agent: null, end: i + 2 };
  return undefined;
}

/* ------------------------------------------------------------------------
 * Known folders, found by where they live.
 * ---------------------------------------------------------------------- */

export interface KnownRule {
  id: string;
  /** Relative to your home folder, unless they start with "/". */
  paths: string[];
  title: string;
  note: string;
  verdict: Verdict;
  why: string;
  back: string;
  action: Action;
  question?: Question;
  /** Clear what is inside but keep the folder itself. */
  contents?: boolean;
  /** Bundle id of the app that owns it, to say when the app is open. */
  app?: string;
  appName?: string;
}

const del: Action = { type: 'delete' };
const trash: Action = { type: 'trash' };
const none: Action = { type: 'none' };
const cmd = (bin: string, args: string[], label: string, fallback?: 'delete'): Action => ({ type: 'command', bin, args, label, fallback });

export const KNOWN: KnownRule[] = [
  // Developer download caches: safe, they download again when needed.
  {
    id: 'npm-cache', paths: ['.npm/_cacache'], title: 'npm cache', note: 'download cache', verdict: 'safe',
    why: 'Copies of packages npm downloaded before.', back: 'npm downloads them again when a project needs them.',
    action: cmd('npm', ['cache', 'clean', '--force'], 'npm cache clean --force', 'delete'),
  },
  {
    id: 'npx-cache', paths: ['.npm/_npx'], title: 'npx downloads', note: 'download cache', verdict: 'safe',
    why: 'Tools that npx downloaded to run once.', back: 'npx downloads a tool again the next time you run it.',
    action: del, contents: true,
  },
  {
    id: 'pnpm-store', paths: ['Library/pnpm/store', 'Library/Caches/pnpm'], title: 'pnpm store', note: 'download cache', verdict: 'safe',
    why: 'Packages pnpm keeps so installs are fast.', back: 'pnpm downloads them again on the next install. Your projects keep working.',
    action: del,
  },
  {
    id: 'yarn-cache', paths: ['Library/Caches/Yarn'], title: 'Yarn cache', note: 'download cache', verdict: 'safe',
    why: 'Copies of packages Yarn downloaded before.', back: 'Yarn downloads them again when a project needs them.',
    action: cmd('yarn', ['cache', 'clean'], 'yarn cache clean', 'delete'),
  },
  {
    id: 'bun-cache', paths: ['.bun/install/cache'], title: 'Bun cache', note: 'download cache', verdict: 'safe',
    why: 'Copies of packages Bun downloaded before.', back: 'Bun downloads them again when a project needs them.',
    action: del,
  },
  {
    id: 'uv-cache', paths: ['.cache/uv'], title: 'uv cache', note: 'download cache', verdict: 'safe',
    why: 'Python packages uv downloaded before.', back: 'uv downloads them again when a project needs them.',
    action: cmd('uv', ['cache', 'clean'], 'uv cache clean', 'delete'),
  },
  {
    id: 'pip-cache', paths: ['Library/Caches/pip'], title: 'pip cache', note: 'download cache', verdict: 'safe',
    why: 'Python packages pip downloaded before.', back: 'pip downloads them again when it needs them.',
    action: cmd('pip3', ['cache', 'purge'], 'pip3 cache purge', 'delete'),
  },
  {
    id: 'homebrew-cache', paths: ['Library/Caches/Homebrew'], title: 'Homebrew downloads', note: 'download cache', verdict: 'safe',
    why: 'Installers Homebrew downloaded, plus old versions it kept.', back: 'Homebrew downloads again when it needs to.',
    action: cmd('brew', ['cleanup', '-s', '--prune=all'], 'brew cleanup', 'delete'),
  },
  {
    id: 'cargo-cache', paths: ['.cargo/registry/cache', '.cargo/registry/src', '.cargo/git/checkouts'], title: 'Rust crate downloads', note: 'download cache', verdict: 'safe',
    why: 'Crates cargo downloaded for your Rust projects.', back: 'cargo downloads them again on the next build.',
    action: del,
  },
  {
    id: 'gradle-cache', paths: ['.gradle/caches'], title: 'Gradle cache', note: 'download cache', verdict: 'safe',
    why: 'Libraries Gradle downloaded for Android and Java projects.', back: 'Gradle downloads them again on the next build.',
    action: del,
  },
  {
    id: 'go-build-cache', paths: ['Library/Caches/go-build'], title: 'Go build cache', note: 'build cache', verdict: 'safe',
    why: 'Compiled pieces Go keeps to build faster.', back: 'Go makes them again on the next build.',
    action: cmd('go', ['clean', '-cache'], 'go clean -cache', 'delete'),
  },
  {
    id: 'go-mod-cache', paths: ['go/pkg/mod'], title: 'Go module downloads', note: 'download cache', verdict: 'safe',
    why: 'Modules Go downloaded for your projects.', back: 'Go downloads them again on the next build.',
    action: cmd('go', ['clean', '-modcache'], 'go clean -modcache'),
  },
  {
    id: 'cocoapods-cache', paths: ['Library/Caches/CocoaPods'], title: 'CocoaPods cache', note: 'download cache', verdict: 'safe',
    why: 'Pods CocoaPods downloaded before.', back: 'pod install downloads them again.',
    action: del,
  },

  // Xcode
  {
    id: 'xcode-derived-data', paths: ['Library/Developer/Xcode/DerivedData'], title: 'Xcode build files', note: 'builds made by Xcode', verdict: 'safe',
    why: 'Build files and search indexes Xcode makes for each project.', back: 'Xcode makes them again on the next build.',
    action: del, contents: true, app: 'com.apple.dt.Xcode', appName: 'Xcode',
  },
  {
    id: 'xcode-device-support',
    paths: ['Library/Developer/Xcode/iOS DeviceSupport', 'Library/Developer/Xcode/watchOS DeviceSupport', 'Library/Developer/Xcode/tvOS DeviceSupport', 'Library/Developer/Xcode/visionOS DeviceSupport'],
    title: 'iPhone debug files', note: 'for iPhones you plugged in', verdict: 'safe',
    why: 'Files Xcode copied from each device you connected.', back: 'Xcode copies them again the next time you connect that device.',
    action: del, contents: true,
  },
  {
    id: 'simulator-caches', paths: ['Library/Developer/CoreSimulator/Caches'], title: 'Simulator caches', note: 'simulator leftovers', verdict: 'safe',
    why: 'Temporary files the iPhone simulator keeps.', back: 'The simulator makes them again when it runs.',
    action: del, contents: true,
  },
  {
    id: 'xcode-archives', paths: ['Library/Developer/Xcode/Archives'], title: 'Xcode archives', note: 'old app builds', verdict: 'ask',
    why: 'App builds you archived for the App Store or TestFlight.', back: "These can't come back. You would need to build and archive again.",
    action: trash, question: { text: 'Do you still need old app archives?', select: 'no, select them', keep: 'yes, keep them' },
  },

  // Downloaded tools and models: your call.
  {
    id: 'playwright', paths: ['Library/Caches/ms-playwright'], title: 'Playwright browsers', note: 'test browsers', verdict: 'ask',
    why: 'Browsers Playwright downloaded for testing.', back: 'npx playwright install downloads them again.',
    action: del, question: { text: 'Do you still run Playwright tests here?', select: 'no, select them', keep: 'yes, keep them' },
  },
  {
    id: 'puppeteer', paths: ['.cache/puppeteer'], title: 'Puppeteer browsers', note: 'test browsers', verdict: 'ask',
    why: 'Chrome builds Puppeteer downloaded.', back: 'Puppeteer downloads them again on the next install.',
    action: del, question: { text: 'Do you still use Puppeteer here?', select: 'no, select them', keep: 'yes, keep them' },
  },
  {
    id: 'huggingface', paths: ['.cache/huggingface'], title: 'Hugging Face models', note: 'AI models', verdict: 'ask',
    why: 'AI models that Python tools downloaded.', back: 'They download again the next time a script needs them.',
    action: trash, question: { text: 'Do you still use these models?', select: 'no, select them', keep: 'yes, keep them' },
  },
  {
    id: 'whisper', paths: ['.cache/whisper'], title: 'Whisper models', note: 'speech models', verdict: 'ask',
    why: 'Speech-to-text models from the Python whisper package.', back: 'They download again the next time you use whisper.',
    action: trash, question: { text: 'Do you still use whisper from Python?', select: 'no, select them', keep: 'yes, keep them' },
  },
  {
    id: 'lm-studio', paths: ['.lmstudio/models', '.cache/lm-studio/models'], title: 'LM Studio models', note: 'AI models', verdict: 'ask',
    why: 'AI models you downloaded to run with LM Studio.', back: 'You can download them again inside LM Studio.',
    action: trash, question: { text: 'Do you still use these models?', select: 'no, select them', keep: 'yes, keep them' },
  },
  {
    id: 'ollama', paths: ['.ollama/models'], title: 'Ollama models', note: 'AI models', verdict: 'keep',
    why: 'AI models you pulled with Ollama.', back: 'To remove one, run: ollama rm <name>',
    action: none,
  },
  {
    id: 'docker', paths: ['Library/Containers/com.docker.docker'], title: 'Docker', note: 'images and containers', verdict: 'keep',
    why: 'Docker images, containers and volumes.', back: 'To clear unused ones, run: docker system prune',
    action: none,
  },
  {
    id: 'claude-vm', paths: ['Library/Application Support/Claude/vm_bundles'], title: 'Claude VM image', note: 'used by Claude', verdict: 'keep',
    why: 'The Claude app uses it to run code in a sandbox.', back: 'Claude downloads it again if it is missing.',
    action: none,
  },

  // Everyday clutter.
  {
    id: 'logs', paths: ['Library/Logs'], title: 'Logs', note: 'app logs', verdict: 'safe',
    why: 'Diagnostic logs that apps write.', back: 'Apps write new ones as they run.',
    action: del, contents: true,
  },
  {
    id: 'trash', paths: ['.Trash'], title: 'Trash', note: 'already deleted', verdict: 'ask',
    why: 'Files you already moved to the Trash.', back: "These can't come back once the Trash is emptied.",
    action: cmd('/usr/bin/osascript', ['-e', 'tell application "Finder" to empty trash'], 'empty the Trash'),
    question: { text: 'Empty the Trash?', select: 'yes, select it', keep: 'no, keep it' },
  },
  {
    id: 'ios-backups', paths: ['Library/Application Support/MobileSync/Backup'], title: 'iPhone backups', note: 'made on this Mac', verdict: 'ask',
    why: 'Backups of iPhones or iPads made on this Mac.', back: "These can't come back. Check that your phone backs up to iCloud first.",
    action: trash, question: { text: 'Is your iPhone backed up to iCloud?', select: 'yes, select these', keep: 'no, keep them' },
  },
];

/** Folders inside ~/Library/Caches that have their own rule, so "App caches" leaves them out. */
export const CACHES_WITH_RULES = new Set(['Homebrew', 'pip', 'Yarn', 'pnpm', 'CocoaPods', 'ms-playwright', 'go-build']);

/** Installer files that are safe to suggest from ~/Downloads. */
export const INSTALLER_EXT = /\.(dmg|pkg|mpkg)$/i;

/** Your own folders in the home folder. makeroom never selects these. */
export const PERSONAL = new Set(['Desktop', 'Documents', 'Downloads', 'Movies', 'Music', 'Pictures', 'Public']);
