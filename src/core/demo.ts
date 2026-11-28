import { plainKinds } from './rules.js';
import type { Action, Check, Item, Report, Verdict } from './types.js';

/**
 * A made-up Mac for `--demo`: it reads nothing and removes nothing.
 * The numbers are close to a real developer Mac, so the screens look real.
 */

const GB = 1e9;
const HOME = '/Users/you';
const DAY = 86_400_000;
const now = Date.now();

let n = 0;
/** A realistic rule id for a made-up item, so the demo groups things the way a real scan does. */
function ruleFor(title: string): string {
  if (/simulator/i.test(title)) return 'simulator-runtime';
  if (/xcode|iphone debug/i.test(title)) return 'xcode-derived-data';
  if (/^app caches/i.test(title)) return 'app-caches';
  if (/^logs/i.test(title)) return 'logs';
  if (/models/i.test(title)) return 'lm-studio';
  if (/installers|trash|backups/i.test(title)) return 'installers';
  if (/cache|store|downloads|browsers/i.test(title)) return 'npm-cache';
  return 'demo';
}

function item(v: Verdict, title: string, note: string, gb: number, rest: Partial<Item> = {}): Item {
  n++;
  return {
    id: `demo:${n}`,
    ruleId: ruleFor(title),
    title,
    note,
    verdict: v,
    parts: [{ path: `${HOME}/demo/${n}`, bytes: gb * GB }],
    bytes: gb * GB,
    why: '',
    back: '',
    action: { type: 'none' },
    checks: [],
    preselect: v === 'safe',
    where: '~',
    ...rest,
  };
}

const okGit: Check[] = [
  { ok: true, text: 'ignored by git' },
  { ok: true, text: 'nothing tracked inside' },
  { ok: true, text: 'nothing running here' },
];

function project(path: string, folders: [string, number][], daysAgo: number, busy?: string): Item {
  const title = path.split('/').slice(-2).join('/');
  const total = folders.reduce((a, f) => a + f[1], 0);
  const backs = [...new Set(folders.map(([f]) => (f === 'target' ? 'cargo build' : f === '.next' ? 'next build' : f === 'dist' ? 'the project build' : 'npm install')))];
  return item('safe', title, plainKinds(folders.map((f) => f[0])), total, {
    ruleId: 'build',
    why: 'Build output and installed packages for this project.',
    back: 'Comes back with ' + (backs.length > 1 ? backs.slice(0, -1).join(', ') + ' and ' + backs[backs.length - 1] : backs[0]) + '.',
    action: { type: 'delete' },
    checks: busy ? [okGit[0], okGit[1], { ok: false, text: `${busy} is running in this project` }] : okGit,
    inside: folders.map(([f, gb]) => ({ name: f, bytes: gb * GB })),
    lastUsed: now - daysAgo * DAY,
    busy: !!busy,
    preselect: !busy,
    where: '~/' + path,
  });
}

const cmd = (label: string): Action => ({ type: 'command', bin: 'true', args: [], label });

export function demoReport(): Report {
  n = 0;
  const items: Item[] = [
    project('code/studio/desktop', [['target', 20.4], ['node_modules', 1.3]], 41),
    project('Documents/playground/rust-test', [['target', 16.0], ['node_modules', 1.3]], 152),
    project('code/studio/mobile', [['target', 13.3], ['node_modules', 1.2]], 23),
    project('code/studio/api', [['target', 13.0], ['node_modules', 1.3]], 0, 'cargo'),
    project('code/studio-v1/web', [['target', 12.6], ['node_modules', 1.3]], 95),
    project('code/studio/docs', [['target', 7.9], ['node_modules', 1.3]], 58),
    project('code/notes/web', [['node_modules', 2.3], ['dist', 0.8]], 12),
    project('code/blog/site', [['node_modules', 1.6], ['.next', 0.8]], 33),
    project('code/makeroom/main', [['node_modules', 1.8]], 2),
    project('code/scanner/cli', [['node_modules', 1.6]], 70),
    project('code/portfolio/site', [['.next', 1.3]], 61),
    project('code/games/puzzle', [['node_modules', 0.8]], 120),
    item('safe', 'iOS 27.2 simulator', 'a second copy', 8.3, {
      why: 'You have two copies of the iOS 27.2 simulator. This is the one used less.',
      back: 'Download it again in Xcode › Settings › Components.',
      action: cmd('xcrun simctl runtime delete'),
      checks: [{ ok: true, text: 'iOS 27.2 stays installed' }, { ok: true, text: 'removed with xcrun simctl, the way Xcode does it' }],
      where: 'Xcode simulators',
    }),
    item('safe', 'App caches', '143 apps', 9.6, {
      why: 'Temporary files apps keep so they open and load faster.',
      back: 'Each app makes its cache again when it needs it.',
      action: { type: 'delete' },
      checks: [{ ok: true, text: "Apple's own caches are left alone" }, { ok: null, text: 'skipping 3 open apps: Arc, Claude, Slack' }],
      inside: [{ name: 'com.spotify.client', bytes: 2.1 * GB }, { name: 'Google', bytes: 1.8 * GB }, { name: 'com.microsoft.VSCode', bytes: 0.9 * GB }],
      where: '~/Library/Caches',
    }),
    item('safe', 'Old simulator devices', '14 devices', 7.5, {
      why: 'Simulators for iOS versions that are no longer installed. They cannot run anymore.',
      back: 'Xcode makes new ones when you add a simulator.',
      action: cmd('xcrun simctl delete unavailable'),
      checks: [{ ok: true, text: 'removed with xcrun simctl, the way Xcode does it' }],
      where: '~/Library/Developer/CoreSimulator',
    }),
    item('safe', 'npm cache', 'download cache', 7.3, {
      why: 'Copies of packages npm downloaded before.',
      back: 'npm downloads them again when a project needs them.',
      action: cmd('npm cache clean --force'),
      checks: [{ ok: true, text: 'cleared with npm cache clean --force' }],
      lastUsed: now,
      where: '~/.npm/_cacache',
    }),
    item('safe', 'Xcode build files', 'builds made by Xcode', 5.2, {
      why: 'Build files and search indexes Xcode makes for each project.',
      back: 'Xcode makes them again on the next build.',
      action: { type: 'delete' },
      checks: [{ ok: null, text: 'Xcode is open; it makes these again when needed' }],
      lastUsed: now - 3 * DAY,
      where: '~/Library/Developer/Xcode/DerivedData',
    }),
    item('safe', 'uv cache', 'download cache', 4.6, {
      why: 'Python packages uv downloaded before.',
      back: 'uv downloads them again when a project needs them.',
      action: cmd('uv cache clean'),
      checks: [{ ok: true, text: 'cleared with uv cache clean' }],
      where: '~/.cache/uv',
    }),
    item('safe', 'pnpm store', 'download cache', 3.9, {
      why: 'Packages pnpm keeps so installs are fast.',
      back: 'pnpm downloads them again on the next install. Your projects keep working.',
      action: { type: 'delete' },
      where: '~/Library/pnpm/store',
    }),
    item('safe', 'Rust crate downloads', 'download cache', 2.2, {
      why: 'Crates cargo downloaded for your Rust projects.',
      back: 'cargo downloads them again on the next build.',
      action: { type: 'delete' },
      where: '~/.cargo/registry',
    }),
    item('safe', 'Homebrew downloads', 'download cache', 2.1, {
      why: 'Installers Homebrew downloaded, plus old versions it kept.',
      back: 'Homebrew downloads again when it needs to.',
      action: cmd('brew cleanup'),
      checks: [{ ok: true, text: 'cleared with brew cleanup' }],
      where: '~/Library/Caches/Homebrew',
    }),
    item('safe', 'Logs', 'app logs', 0.9, {
      why: 'Diagnostic logs that apps write.',
      back: 'Apps write new ones as they run.',
      action: { type: 'delete' },
      where: '~/Library/Logs',
    }),

    item('ask', 'LM Studio models', 'AI models', 20.0, {
      why: 'AI models you downloaded to run with LM Studio.',
      back: 'You can download them again inside LM Studio.',
      action: { type: 'trash' },
      checks: [{ ok: true, text: 'goes to the Trash, so you can drag it back' }],
      question: { text: 'Do you still use these models?', select: 'no, select them', keep: 'yes, keep them' },
      lastUsed: now - 5 * DAY,
      where: '~/.lmstudio/models',
    }),
    item('ask', 'iOS 26.5 simulator', 'older version', 8.5, {
      why: 'An older iOS simulator for Xcode. You also have iOS 27.2.',
      back: 'Download it again in Xcode › Settings › Components.',
      action: cmd('xcrun simctl runtime delete'),
      checks: [{ ok: true, text: 'iOS 27.2 stays installed' }, { ok: true, text: 'removed with xcrun simctl, the way Xcode does it' }],
      question: { text: 'Do you still test on iOS 26.5?', select: 'no, select it', keep: 'yes, keep it' },
      lastUsed: now - 2 * DAY,
      where: 'Xcode simulators',
    }),
    item('ask', 'Installers in Downloads', '9 files', 6.2, {
      why: 'Disk images and installers you downloaded. Once an app is installed, you rarely need them.',
      back: "You can download them again from each app's website.",
      action: { type: 'trash' },
      checks: [{ ok: true, text: 'goes to the Trash, so you can drag it back' }],
      question: { text: 'Move these installers to the Trash?', select: 'yes, select them', keep: 'no, keep them' },
      inside: [{ name: 'Xcode_26.dmg', bytes: 3.1 * GB }, { name: 'Docker.dmg', bytes: 0.9 * GB }, { name: 'Figma.dmg', bytes: 0.4 * GB }],
      lastUsed: now - 64 * DAY,
      where: '~/Downloads',
    }),
    item('ask', 'Playwright browsers', 'test browsers', 1.9, {
      why: 'Browsers Playwright downloaded for testing.',
      back: 'npx playwright install downloads them again.',
      action: { type: 'delete' },
      question: { text: 'Do you still run Playwright tests here?', select: 'no, select them', keep: 'yes, keep them' },
      lastUsed: now - 210 * DAY,
      where: '~/Library/Caches/ms-playwright',
    }),
    item('ask', 'Whisper models', 'speech models', 1.5, {
      why: 'Speech-to-text models from the Python whisper package.',
      back: 'They download again the next time you use whisper.',
      action: { type: 'trash' },
      checks: [{ ok: true, text: 'goes to the Trash, so you can drag it back' }],
      question: { text: 'Do you still use whisper from Python?', select: 'no, select them', keep: 'yes, keep them' },
      lastUsed: now - 240 * DAY,
      where: '~/.cache/whisper',
    }),

    item('keep', 'Apps', '112 apps', 24.7, { why: 'Apps in your Applications folder.', back: 'To remove an app, drag it to the Trash or use its uninstaller.', where: '/Applications', inside: [{ name: 'Xcode.app', bytes: 12.1 * GB }, { name: 'GarageBand.app', bytes: 2.9 * GB }, { name: 'iMovie.app', bytes: 2.7 * GB }] }),
    item('keep', 'code', 'your projects', 22.1, { why: 'Your projects. Their build folders are listed under Safe to clear.', back: 'Press o to open it in Finder.', where: '~/code' }),
    item('keep', 'App data', 'Application Support, Containers and more', 15.5, { why: 'Settings and data your apps need to work.', back: 'Removing an app is the safe way to remove its data.', where: '~/Library' }),
    item('keep', 'Movies', 'your files', 14.2, { why: 'Your own files. makeroom never selects these for you.', back: 'Press o to open it in Finder and look through it yourself.', where: '~/Movies' }),
    item('keep', 'Tool folders', '~/.rustup, ~/.cargo and more', 12.3, { why: 'Folders that developer tools keep in your home.', back: 'Remove a tool with its own uninstaller to remove its folder.', where: '~/.rustup, ~/.cargo' }),
    item('keep', 'Claude VM image', 'used by Claude', 10.9, { why: 'The Claude app uses it to run code in a sandbox.', back: 'Claude downloads it again if it is missing.', where: '~/Library/Application Support/Claude/vm_bundles' }),
    item('keep', 'Documents', 'your files', 9.8, { why: 'Your own files. makeroom never selects these for you.', back: 'Press o to open it in Finder and look through it yourself.', where: '~/Documents' }),
    item('keep', 'Docker', 'images and containers', 7.9, { why: 'Docker images, containers and volumes.', back: 'To clear unused ones, run: docker system prune', where: '~/Library/Containers/com.docker.docker' }),
    item('keep', 'Homebrew', 'command line tools', 6.8, { why: 'Programs you installed with Homebrew.', back: 'To remove one, run: brew uninstall <name>', where: '/opt/homebrew' }),
    item('keep', 'Xcode support files', 'command line tools', 3.4, { why: 'Files Xcode and its command line tools keep.', back: 'macOS and Xcode manage these.', where: '/Library/Developer' }),
    item('keep', 'Downloads', 'your files', 3.0, { why: 'Your own files. makeroom never selects these for you.', back: 'Press o to open it in Finder and look through it yourself.', where: '~/Downloads' }),
    item('keep', 'Pictures', 'your files', 1.1, { why: 'Your own files. makeroom never selects these for you.', back: 'Press o to open it in Finder and look through it yourself.', where: '~/Pictures' }),
    item('keep', 'Desktop', 'your files', 0.6, { why: 'Your own files. makeroom never selects these for you.', back: 'Press o to open it in Finder and look through it yourself.', where: '~/Desktop' }),
    item('keep', 'notes/web', 'build · tracked by git', 0.4, {
      why: 'Looks like build output, but git tracks files inside, so it may hold real work.',
      back: 'makeroom leaves it alone. Check it yourself if you think it is safe.',
      checks: [{ ok: false, text: 'git tracks files inside' }],
      where: '~/code/notes/web',
    }),

    item('system', 'macOS', 'the system itself', 42.6, { why: 'macOS itself, its recovery system and memory swap space.', back: 'macOS manages this. Updates replace it as a whole.', where: 'System volumes' }),
    item('hidden', 'Hidden from makeroom', '37 protected folders', 48.4, {
      why: 'Folders macOS protects, like Photos, Messages and Mail, plus system files.',
      back: 'To look inside, allow Full Disk Access. Press a to open the setting.',
      inside: [{ name: '~/Library/Mail', bytes: 0 }, { name: '~/Library/Messages', bytes: 0 }, { name: '~/Pictures/Photos Library.photoslibrary', bytes: 0 }],
      where: 'protected folders',
    }),
  ];
  for (const it of items) if (it.verdict !== 'safe') it.preselect = false;
  return {
    disk: { name: 'Macintosh HD', total: 494.4 * GB, free: 79.1 * GB, used: 415.3 * GB, macos: 42.6 * GB, dataUsed: 372.7 * GB, source: 'apfs' },
    items,
    measured: 324.3 * GB,
    hiddenFolders: Array.from({ length: 37 }, (_, i) => `~/Library/Protected ${i + 1}`),
    fullDiskAccess: false,
    elapsedMs: 47_000,
    folders: 312_551,
    demo: true,
    notes: [],
  };
}

/** Folders shown streaming past during the demo scan. */
export const DEMO_PATHS = [
  '~/code/studio/desktop/src-tauri/target/debug/deps',
  '~/.lmstudio/models/lmstudio-community',
  '~/Library/Caches/com.spotify.client',
  '~/Documents/playground/rust-test/node_modules/.pnpm',
  '~/Library/Developer/Xcode/DerivedData',
  '~/Library/Application Support/Claude/vm_bundles',
  '~/code/notes/web/packages/desktop',
  '~/.npm/_cacache/content-v2/sha512',
  '~/Movies/iMovie Library.imovielibrary',
  '/Applications/Xcode.app/Contents/Developer/Platforms',
];
