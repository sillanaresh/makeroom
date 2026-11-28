import { existsSync, lstatSync, readdirSync, statSync } from 'node:fs';
import { basename, dirname, join, relative, sep } from 'node:path';
import { pool, run, which, type RunResult } from '../util/exec.js';
import { busyIn, findRepoRoot, gitCheck, openApps, workingFolders, type Proc } from './checks.js';
import { agentWorktrees, BUILD_BY_NAME, CACHES_WITH_RULES, INSTALLER_EXT, KNOWN, PERSONAL, type BuildSpec, plainKinds } from './rules.js';
import type { Measurement } from './scan.js';
import type { Action, Check, DiskInfo, Item, Part, Report } from './types.js';

const MB = 1e6;

export interface ClassifyInput {
  m: Measurement;
  disk: DiskInfo;
  home: string;
  fullDiskAccess: boolean;
  elapsedMs: number;
  /** Where makeroom itself is running from, so it never removes itself. */
  selfPath: string;
  /** Ask Xcode about simulators (off in tests). */
  simulators?: boolean;
  /** The checks that do not need folder sizes. The scan starts them while folders are measured. */
  lookups?: Lookups;
}

/** Simulator lists from Xcode's own tool, or null when Xcode is not installed. */
interface SimLists {
  xcrun: string;
  runtimes: RunResult;
  devices: RunResult;
}

export interface Lookups {
  /** null when lsof could not answer; then every project counts as in use. */
  procs: Promise<Proc[] | null>;
  apps: Promise<Map<string, string>>;
  sims: Promise<SimLists | null>;
}

async function readSimulators(): Promise<SimLists | null> {
  const sel = await run('/usr/bin/xcode-select', ['-p'], { timeout: 5000 });
  if (sel.code !== 0 || !sel.stdout.includes('Xcode')) return null;
  const xcrun = which('xcrun');
  if (!xcrun) return null;
  const [runtimes, devices] = await Promise.all([
    run(xcrun, ['simctl', 'runtime', 'list', '-j'], { timeout: 30_000 }),
    run(xcrun, ['simctl', 'list', 'devices', 'unavailable', '-j'], { timeout: 30_000 }),
  ]);
  return { xcrun, runtimes, devices };
}

/** Starts every check that does not depend on folder sizes, so they can run while `du` measures. */
export function startLookups(simulators = true): Lookups {
  return { procs: workingFolders(), apps: openApps(), sims: simulators ? readSimulators() : Promise.resolve(null) };
}

export function tilde(home: string, p: string): string {
  if (p === home) return '~';
  return p.startsWith(home + sep) ? '~/' + p.slice(home.length + 1) : p;
}

const sum = (parts: { bytes: number }[]) => parts.reduce((a, p) => a + p.bytes, 0);

function joinAnd(words: string[]): string {
  if (words.length <= 1) return words.join('');
  return words.slice(0, -1).join(', ') + ' and ' + words[words.length - 1];
}

function mtime(p: string): number | undefined {
  try {
    return statSync(p).mtimeMs;
  } catch {
    return undefined;
  }
}

/** "~/code/studio/api" becomes "studio/api"; "~/my-app" stays "my-app". */
function projectTitle(dir: string, home: string): string {
  const rel = dir.startsWith(home + sep) ? dir.slice(home.length + 1).split(sep) : dir.split(sep).filter(Boolean);
  return rel.slice(-2).join('/');
}

/** True when the path goes through a hidden folder such as ~/.nvm, other than the folders where agents keep copies of projects. */
function inHiddenFolder(segs: string[]): boolean {
  for (let i = 0; i < segs.length; i++) {
    if (!segs[i].startsWith('.')) continue;
    const a = agentWorktrees(segs, i);
    if (!a) return true;
    i = a.end - 1;
  }
  return false;
}

/**
 * When a project folder is a copy that an AI agent made, says which agent, with a short name for the copy.
 * "~/code/app/.claude/worktrees/fix-login" becomes Claude Code and "app/fix-login".
 */
function agentCopy(dir: string, home: string): { agent: string | null; title: string } | undefined {
  if (!dir.startsWith(home + sep)) return undefined;
  const segs = dir.slice(home.length + 1).split(sep);
  for (let i = 0; i < segs.length; i++) {
    const a = segs[i].startsWith('.') ? agentWorktrees(segs, i) : undefined;
    if (!a) continue;
    const words = segs.filter((_, k) => k < i || k >= a.end);
    return { agent: a.agent, title: words.slice(-2).join('/') };
  }
  return undefined;
}

export async function classify(input: ClassifyInput, onStep: (label: string) => void = () => {}): Promise<Report> {
  const { m, disk, home } = input;
  const items: Item[] = [];
  const claimed: Part[] = [];

  // Children of every measured folder, to find "what is inside" quickly.
  const children = new Map<string, Part[]>();
  for (const [path, bytes] of m.sizes) {
    const parent = dirname(path);
    let list = children.get(parent);
    if (!list) children.set(parent, (list = []));
    list.push({ path, bytes });
  }
  const kidsOf = (dir: string) => (children.get(dir) ?? []).slice().sort((a, b) => b.bytes - a.bytes);

  const lookups = input.lookups ?? startLookups(input.simulators !== false);
  onStep('Checking which apps and tools are running');
  const [procs, apps] = await Promise.all([lookups.procs, lookups.apps]);

  onStep('Asking git about build folders');
  await findBuildFolders(input, items, claimed, procs);

  onStep('Matching known caches and downloads');
  for (const rule of KNOWN) {
    let parts: Part[] = rule.paths
      .map((p) => (p.startsWith('/') ? p : join(home, p)))
      .filter((p) => m.sizes.has(p))
      .map((p) => ({ path: p, bytes: m.sizes.get(p)! }));
    if (rule.id === 'npx-cache') {
      // npx keeps each tool in its own folder; never remove the one makeroom runs from.
      parts = kidsOf(join(home, '.npm/_npx')).filter((k) => !input.selfPath.startsWith(k.path + sep));
    }
    const bytes = sum(parts);
    if (bytes < MB) continue;
    let action: Action = rule.action;
    if (action.type === 'command' && !action.bin.startsWith('/') && !which(action.bin)) {
      if (action.fallback === 'delete') action = { type: 'delete' };
      else continue;
    }
    const checks: Check[] = [];
    if (rule.app && apps.has(rule.app)) checks.push({ ok: null, text: `${rule.appName ?? apps.get(rule.app)} is open; it makes these again when needed` });
    if (action.type === 'command') checks.push({ ok: true, text: `cleared with ${action.label}` });
    if (action.type === 'trash') checks.push({ ok: true, text: 'goes to the Trash, so you can drag it back' });
    const inside = rule.contents || rule.id === 'npx-cache'
      ? parts.flatMap((p) => (rule.contents ? kidsOf(p.path) : [p])).slice(0, 3).map((k) => ({ name: basename(k.path), bytes: k.bytes }))
      : parts.length > 1
        ? parts.map((p) => ({ name: basename(p.path), bytes: p.bytes }))
        : undefined;
    items.push({
      id: 'rule:' + rule.id,
      ruleId: rule.id,
      title: rule.title,
      note: rule.note,
      verdict: rule.verdict,
      parts,
      bytes,
      lastUsed: mtime(parts[0].path),
      why: rule.why,
      back: rule.back,
      action,
      checks,
      question: rule.question,
      inside,
      preselect: rule.verdict === 'safe',
      where: rule.id === 'npx-cache' ? '~/.npm/_npx' : tilde(home, parts[0].path),
      contents: rule.contents,
    });
    claimed.push(...parts);
  }

  // App caches: everything in ~/Library/Caches except Apple's own, the ones with
  // their own rule above, and caches of apps that are open right now.
  const cacheKids = kidsOf(join(home, 'Library/Caches')).filter((k) => {
    const n = basename(k.path);
    return !n.startsWith('com.apple.') && !CACHES_WITH_RULES.has(n);
  });
  const openCaches = cacheKids.filter((k) => apps.has(basename(k.path)));
  const cacheParts = cacheKids.filter((k) => !apps.has(basename(k.path)));
  if (sum(cacheParts) >= MB) {
    const checks: Check[] = [{ ok: true, text: "Apple's own caches are left alone" }];
    if (openCaches.length) {
      const names = openCaches.slice(0, 3).map((k) => apps.get(basename(k.path)) ?? basename(k.path));
      checks.push({ ok: null, text: `skipping ${openCaches.length} open ${openCaches.length === 1 ? 'app' : 'apps'}: ${names.join(', ')}` });
    } else checks.push({ ok: true, text: 'none of these apps is open' });
    items.push({
      id: 'rule:app-caches',
      ruleId: 'app-caches',
      title: 'App caches',
      note: `${cacheParts.length} ${cacheParts.length === 1 ? 'app' : 'apps'}`,
      verdict: 'safe',
      parts: cacheParts,
      bytes: sum(cacheParts),
      why: 'Temporary files apps keep so they open and load faster.',
      back: 'Each app makes its cache again when it needs it.',
      action: { type: 'delete' },
      checks,
      inside: cacheParts.slice(0, 3).map((k) => ({ name: basename(k.path), bytes: k.bytes })),
      preselect: true,
      where: '~/Library/Caches',
      recheck: 'app-caches',
    });
    claimed.push(...cacheParts);
  }

  // Installers left in Downloads.
  const downloads = join(home, 'Downloads');
  const installers: Part[] = [];
  let newest = 0;
  try {
    for (const e of readdirSync(downloads, { withFileTypes: true })) {
      if (!e.isFile() || !INSTALLER_EXT.test(e.name)) continue;
      const p = join(downloads, e.name);
      const st = lstatSync(p);
      installers.push({ path: p, bytes: st.blocks * 512 });
      newest = Math.max(newest, st.mtimeMs);
    }
  } catch {
    // no Downloads folder, or it is protected
  }
  if (sum(installers) >= MB) {
    installers.sort((a, b) => b.bytes - a.bytes);
    items.push({
      id: 'rule:installers',
      ruleId: 'installers',
      title: 'Installers in Downloads',
      note: `${installers.length} ${installers.length === 1 ? 'file' : 'files'}`,
      verdict: 'ask',
      parts: installers,
      bytes: sum(installers),
      lastUsed: newest || undefined,
      why: 'Disk images and installers you downloaded. Once an app is installed, you rarely need them.',
      back: "You can download them again from each app's website.",
      action: { type: 'trash' },
      checks: [{ ok: true, text: 'goes to the Trash, so you can drag it back' }],
      question: { text: 'Move these installers to the Trash?', select: 'yes, select them', keep: 'no, keep them' },
      inside: installers.slice(0, 3).map((p) => ({ name: basename(p.path), bytes: p.bytes })),
      preselect: false,
      where: '~/Downloads',
    });
    claimed.push(...installers);
  }

  onStep('Looking at Xcode simulators');
  const simBytes = findSimulators(input, items, claimed, await lookups.sims);

  onStep('Adding up the rest');
  const measured = m.looseBytes + m.roots.reduce((a, r) => a + (m.sizes.get(r) ?? 0), 0);
  addAreas(input, items, claimed, kidsOf);

  // macOS itself, and the part of the disk makeroom could not read.
  items.push({
    id: 'system:macos',
    ruleId: 'macos',
    title: 'macOS',
    note: 'the system itself',
    verdict: 'system',
    parts: [],
    bytes: disk.macos,
    why: 'macOS itself, its recovery system and memory swap space.',
    back: 'macOS manages this. Updates replace it as a whole.',
    action: { type: 'none' },
    checks: [],
    preselect: false,
    where: 'System volumes',
  });
  const hiddenNames = collapseHidden(home, m.unreadable);
  const hiddenBytes = Math.max(0, disk.dataUsed - measured - simBytes);
  items.push({
    id: 'system:hidden',
    ruleId: 'hidden',
    title: input.fullDiskAccess ? 'System data' : 'Hidden from makeroom',
    note: input.fullDiskAccess ? 'outside your home folder' : `${hiddenNames.length} protected folders`,
    verdict: 'hidden',
    parts: [],
    bytes: hiddenBytes,
    why: input.fullDiskAccess
      ? 'System files and data that apps keep outside your home folder.'
      : 'Folders macOS protects, like Photos, Messages and Mail, plus system files.',
    back: input.fullDiskAccess ? 'macOS manages this.' : 'To look inside, allow Full Disk Access. Press a to open the setting.',
    action: { type: 'none' },
    checks: [],
    inside: hiddenNames.slice(0, 3).map((n) => ({ name: n, bytes: 0 })),
    preselect: false,
    where: input.fullDiskAccess ? 'outside your home folder' : 'protected folders',
  });

  const notes: string[] = [];
  if (measured + simBytes > disk.dataUsed + 1e9) {
    notes.push('Some files share space on disk (APFS copies), so the sizes add up to a little more than the disk uses.');
  }

  return {
    disk,
    items,
    measured,
    hiddenFolders: hiddenNames,
    fullDiskAccess: input.fullDiskAccess,
    elapsedMs: input.elapsedMs,
    folders: m.folders,
    demo: false,
    notes,
  };
}

/* ---------------------------------------------------------------------- */

interface Candidate {
  path: string;
  bytes: number;
  spec: BuildSpec;
}

async function findBuildFolders(input: ClassifyInput, items: Item[], claimed: Part[], procs: Proc[] | null) {
  const { m, home } = input;
  const listing = new Map<string, Set<string>>();
  const namesIn = (dir: string) => {
    let s = listing.get(dir);
    if (!s) {
      try {
        s = new Set(readdirSync(dir));
      } catch {
        s = new Set();
      }
      listing.set(dir, s);
    }
    return s;
  };

  const raw: Candidate[] = [];
  for (const [path, bytes] of m.sizes) {
    if (bytes < MB || !path.startsWith(home + sep)) continue;
    const rel = path.slice(home.length + 1);
    if (rel.startsWith('Library' + sep)) continue;
    const segs = rel.split(sep);
    const spec = BUILD_BY_NAME.get(segs[segs.length - 1]);
    if (!spec) continue;
    // Skip anything inside a hidden folder (~/.nvm, ~/.vscode and so on): those belong to tools, not projects.
    // The exception is where AI agents keep their copies of projects, see AGENT_WORKTREES.
    if (inHiddenFolder(segs.slice(0, -1))) continue;
    const parent = dirname(path);
    if (spec.markers && !spec.markers.some((f) => namesIn(parent).has(f))) continue;
    if (spec.inside && !existsSync(join(path, spec.inside))) continue;
    try {
      if (lstatSync(path).isSymbolicLink()) continue;
    } catch {
      continue;
    }
    raw.push({ path, bytes, spec });
  }

  // Keep only the outermost build folder (node_modules inside node_modules is part of the outer one).
  raw.sort((a, b) => a.path.length - b.path.length);
  const accepted: Candidate[] = [];
  const acceptedPaths = new Set<string>();
  for (const c of raw) {
    let d = dirname(c.path);
    let nested = false;
    while (d.length > home.length) {
      if (acceptedPaths.has(d)) {
        nested = true;
        break;
      }
      d = dirname(d);
    }
    if (nested) continue;
    accepted.push(c);
    acceptedPaths.add(c.path);
  }

  const byRepo = new Map<string, Candidate[]>();
  const byFolder = new Map<string, Candidate[]>();
  for (const c of accepted) {
    const repo = findRepoRoot(dirname(c.path), home);
    if (repo && repo !== home) {
      if (!byRepo.has(repo)) byRepo.set(repo, []);
      byRepo.get(repo)!.push(c);
    } else {
      const dir = dirname(c.path);
      if (!byFolder.has(dir)) byFolder.set(dir, []);
      byFolder.get(dir)!.push(c);
    }
  }

  const repos = [...byRepo.entries()];
  const verdicts = await pool(repos, 6, ([repo, list]) => gitCheck(repo, list.map((c) => c.path)));

  repos.forEach(([repo, list], i) => {
    const v = verdicts[i];
    const safe = list.filter((c) => v.get(c.path)?.ignored && !v.get(c.path)?.tracked).sort((a, b) => b.bytes - a.bytes);
    const kept = list.filter((c) => !safe.includes(c));
    const busy = busyIn(repo, procs);
    const copy = agentCopy(repo, home);
    const title = copy ? copy.title : projectTitle(repo, home);
    const copyNote = copy ? `${copy.agent ?? 'agent'} copy · ` : '';
    if (safe.length) {
      const parts = safe.map((c) => ({ path: c.path, bytes: c.bytes }));
      const backs = [...new Set(safe.map((c) => c.spec.back))];
      const checks: Check[] = [
        { ok: true, text: 'ignored by git' },
        { ok: true, text: 'nothing tracked inside' },
        busy ? { ok: false, text: busy } : { ok: true, text: 'nothing running here' },
      ];
      if (kept.length) checks.push({ ok: null, text: `${kept.length} more left alone: git tracks files in ${kept.length === 1 ? 'it' : 'them'}` });
      items.push({
        id: 'build:' + repo,
        ruleId: 'build',
        title,
        note: copyNote + plainKinds(safe.map((c) => c.spec.name)),
        verdict: 'safe',
        parts,
        bytes: sum(parts),
        lastUsed: Math.max(...safe.map((c) => mtime(c.path) ?? 0)) || undefined,
        why: copy
          ? `Build output and installed packages in a copy of a project that ${copy.agent ?? 'an AI agent'} made for a task.`
          : 'Build output and installed packages for this project.',
        back: 'Comes back with ' + joinAnd(backs) + '.',
        action: { type: 'delete' },
        checks,
        inside: safe.slice(0, 3).map((c) => ({ name: relative(repo, c.path), bytes: c.bytes })),
        busy: !!busy,
        preselect: !busy,
        where: tilde(home, repo),
        repo,
        recheck: 'git',
      });
      claimed.push(...parts);
    }
    const keptBytes = sum(kept);
    if (keptBytes >= 10 * MB) {
      const parts = kept.map((c) => ({ path: c.path, bytes: c.bytes }));
      items.push({
        id: 'tracked:' + repo,
        ruleId: 'tracked-build',
        title,
        note: copyNote + plainKinds(kept.map((c) => c.spec.name)) + ' · tracked by git',
        verdict: 'keep',
        parts,
        bytes: keptBytes,
        why: 'Looks like build output, but git tracks files inside, so it may hold real work.',
        back: 'makeroom leaves it alone. Check it yourself if you think it is safe.',
        action: { type: 'none' },
        checks: [{ ok: false, text: 'git tracks files inside' }],
        inside: kept.slice(0, 3).map((c) => ({ name: relative(repo, c.path), bytes: c.bytes })),
        preselect: false,
        where: tilde(home, repo),
        repo,
      });
      claimed.push(...parts);
    }
  });

  // Build folders outside git: likely fine, but makeroom cannot double-check, so you decide.
  for (const [dir, list] of byFolder) {
    const parts = list.map((c) => ({ path: c.path, bytes: c.bytes })).sort((a, b) => b.bytes - a.bytes);
    const busy = busyIn(dir, procs);
    const backs = [...new Set(list.map((c) => c.spec.back))];
    items.push({
      id: 'nogit:' + dir,
      ruleId: 'build-no-git',
      title: projectTitle(dir, home),
      note: plainKinds(list.map((c) => c.spec.name)),
      verdict: 'ask',
      parts,
      bytes: sum(parts),
      lastUsed: Math.max(...list.map((c) => mtime(c.path) ?? 0)) || undefined,
      why: 'Build output, but this project is not in git, so makeroom cannot double-check it.',
      back: 'Comes back with ' + joinAnd(backs) + '.',
      action: { type: 'delete' },
      checks: [
        { ok: null, text: 'not a git project' },
        busy ? { ok: false, text: busy } : { ok: true, text: 'nothing running here' },
      ],
      question: { text: 'Remove these build folders?', select: 'yes, select them', keep: 'no, keep them' },
      inside: parts.slice(0, 3).map((p) => ({ name: relative(dir, p.path), bytes: p.bytes })),
      busy: !!busy,
      preselect: false,
      where: tilde(home, dir),
    });
    claimed.push(...parts);
  }
}

/* ---------------------------------------------------------------------- */

const PLATFORMS: Record<string, string> = {
  'com.apple.platform.iphonesimulator': 'iOS',
  'com.apple.platform.watchsimulator': 'watchOS',
  'com.apple.platform.appletvsimulator': 'tvOS',
  'com.apple.platform.xrsimulator': 'visionOS',
};

function compareVersions(a: string, b: string): number {
  const pa = a.split('.').map(Number);
  const pb = b.split('.').map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d) return d;
  }
  return 0;
}

interface Runtime {
  identifier?: string;
  version?: string;
  platformIdentifier?: string;
  sizeBytes?: number;
  lastUsedAt?: string | null;
  deletable?: boolean;
}

/** Simulator runtimes live on their own disk images, so `du` cannot see them. Xcode's own tool can. */
function findSimulators(input: ClassifyInput, items: Item[], claimed: Part[], sims: SimLists | null): number {
  if (!sims) return 0;
  const { xcrun, runtimes: r, devices: d } = sims;
  let total = 0;

  if (r.code === 0) {
    let data: Record<string, Runtime> = {};
    try {
      data = JSON.parse(r.stdout);
    } catch {
      data = {};
    }
    const runtimes = Object.values(data).filter((x) => x.identifier && x.version && x.platformIdentifier && x.sizeBytes);
    total = runtimes.reduce((a, x) => a + (x.sizeBytes ?? 0), 0);
    const byPlatform = new Map<string, Runtime[]>();
    for (const rt of runtimes) {
      const k = rt.platformIdentifier!;
      if (!byPlatform.has(k)) byPlatform.set(k, []);
      byPlatform.get(k)!.push(rt);
    }
    for (const [platform, list] of byPlatform) {
      const name = PLATFORMS[platform] ?? 'Simulator';
      const newest = list.map((x) => x.version!).sort(compareVersions).pop()!;
      const used = (x: Runtime) => (x.lastUsedAt ? Date.parse(x.lastUsedAt) : 0);
      const newestCopies = list.filter((x) => x.version === newest).sort((a, b) => used(b) - used(a));
      const keepId = newestCopies[0].identifier;
      const kept = newestCopies[0];
      items.push({
        id: 'sim:' + kept.identifier,
        ruleId: 'simulator-runtime',
        title: `${name} ${kept.version} simulator`,
        note: 'the newest one',
        verdict: 'keep',
        parts: [],
        bytes: kept.sizeBytes!,
        lastUsed: used(kept) || undefined,
        why: `The newest ${name} simulator, the one Xcode uses.`,
        back: 'makeroom always keeps the newest simulator for each platform.',
        action: { type: 'none' },
        checks: [],
        preselect: false,
        where: 'Xcode simulators',
      });
      for (const rt of list) {
        if (rt.identifier === keepId || rt.deletable === false) continue;
        const duplicate = rt.version === newest;
        items.push({
          id: 'sim:' + rt.identifier,
          ruleId: 'simulator-runtime',
          title: `${name} ${rt.version} simulator`,
          note: duplicate ? 'a second copy' : 'older version',
          verdict: duplicate ? 'safe' : 'ask',
          parts: [],
          bytes: rt.sizeBytes!,
          lastUsed: used(rt) || undefined,
          why: duplicate
            ? `You have two copies of the ${name} ${rt.version} simulator. This is the one used less.`
            : `An older ${name} simulator for Xcode. You also have ${name} ${newest}.`,
          back: 'Download it again in Xcode › Settings › Components.',
          action: { type: 'command', bin: xcrun, args: ['simctl', 'runtime', 'delete', rt.identifier!], label: 'xcrun simctl runtime delete' },
          checks: [
            { ok: true, text: `${name} ${newest} stays installed` },
            { ok: true, text: 'removed with xcrun simctl, the way Xcode does it' },
          ],
          question: duplicate ? undefined : { text: `Do you still test on ${name} ${rt.version}?`, select: 'no, select it', keep: 'yes, keep it' },
          preselect: duplicate,
          where: 'Xcode simulators',
        });
      }
    }
  }

  if (d.code === 0) {
    try {
      const data = JSON.parse(d.stdout) as { devices?: Record<string, { dataPath?: string }[]> };
      const parts: Part[] = [];
      for (const list of Object.values(data.devices ?? {})) {
        for (const dev of list) {
          if (!dev.dataPath) continue;
          const dir = dirname(dev.dataPath);
          const bytes = input.m.sizes.get(dir);
          if (bytes) parts.push({ path: dir, bytes });
        }
      }
      if (sum(parts) >= MB) {
        items.push({
          id: 'sim:unavailable',
          ruleId: 'simulator-devices',
          title: 'Old simulator devices',
          note: `${parts.length} ${parts.length === 1 ? 'device' : 'devices'}`,
          verdict: 'safe',
          parts,
          bytes: sum(parts),
          why: 'Simulators for iOS versions that are no longer installed. They cannot run anymore.',
          back: 'Xcode makes new ones when you add a simulator.',
          action: { type: 'command', bin: xcrun, args: ['simctl', 'delete', 'unavailable'], label: 'xcrun simctl delete unavailable' },
          checks: [{ ok: true, text: 'removed with xcrun simctl, the way Xcode does it' }],
          preselect: true,
          where: '~/Library/Developer/CoreSimulator',
        });
        claimed.push(...parts);
      }
    } catch {
      // ignore
    }
  }
  return total;
}

/* ---------------------------------------------------------------------- */

function addAreas(input: ClassifyInput, items: Item[], claimed: Part[], kidsOf: (dir: string) => Part[]) {
  const { m, home } = input;
  const claimedIn = (dir: string) => claimed.filter((c) => c.path === dir || c.path.startsWith(dir + sep)).reduce((a, c) => a + c.bytes, 0);
  const size = (p: string) => m.sizes.get(p) ?? 0;
  const insideOf = (dirs: string[]) =>
    dirs
      .flatMap((d) => kidsOf(d))
      .map((k) => ({ name: tilde(home, k.path), bytes: k.bytes - claimedIn(k.path) }))
      .filter((k) => k.bytes > 0)
      .sort((a, b) => b.bytes - a.bytes)
      .slice(0, 3);
  const projects = items.filter((i) => i.repo).map((i) => i.repo!);

  const add = (id: string, title: string, note: string, dirs: string[], why: string, back: string, extra = 0, where?: string) => {
    const bytes = dirs.reduce((a, d) => a + size(d) - claimedIn(d), 0) + extra;
    if (bytes < MB) return;
    items.push({
      id: 'area:' + id,
      ruleId: 'area',
      title,
      note,
      verdict: 'keep',
      parts: dirs.map((d) => ({ path: d, bytes: size(d) })),
      bytes,
      why,
      back,
      action: { type: 'none' },
      checks: [],
      inside: insideOf(dirs),
      preselect: false,
      where: where ?? (dirs.length === 1 ? tilde(home, dirs[0]) : dirs.map((d) => tilde(home, d)).slice(0, 2).join(', ')),
    });
  };

  const homeRoots = m.roots.filter((r) => dirname(r) === home);
  const libRoots = m.roots.filter((r) => dirname(r) === join(home, 'Library'));
  const toolRoots = homeRoots.filter((r) => basename(r).startsWith('.'));

  for (const r of homeRoots) {
    const name = basename(r);
    if (name.startsWith('.')) continue;
    const hasProjects = projects.some((p) => p === r || p.startsWith(r + sep));
    if (PERSONAL.has(name)) {
      add(name, name, 'your files', [r], 'Your own files. makeroom never selects these for you.', 'Press o to open it in Finder and look through it yourself.');
    } else if (hasProjects) {
      add(name, name, 'your projects', [r], 'Your projects. Their build folders are listed under Safe to clear.', 'Press o to open it in Finder.');
    } else {
      add(name, name, 'a folder in your home', [r], 'A folder in your home. makeroom never selects it for you.', 'Press o to open it in Finder.');
    }
  }
  if (toolRoots.length) {
    const top = toolRoots.slice().sort((a, b) => size(b) - size(a)).slice(0, 2).map((r) => '~/' + basename(r));
    add('tools', 'Tool folders', top.join(', ') + ' and more', toolRoots, 'Folders that developer tools keep in your home.', 'Remove a tool with its own uninstaller to remove its folder.', 0, `${top.join(', ')} and ${toolRoots.length - top.length} more`);
  }
  if (libRoots.length) {
    add('library', 'App data', 'Application Support, Containers and more', libRoots, 'Settings and data your apps need to work.', 'Removing an app is the safe way to remove its data.', m.looseBytes, '~/Library');
  }
  if (m.roots.includes('/Applications')) {
    let apps = 0;
    try {
      apps = readdirSync('/Applications').filter((n) => n.endsWith('.app')).length;
    } catch {
      apps = 0;
    }
    add('applications', 'Apps', `${apps} apps`, ['/Applications'], 'Apps in your Applications folder.', 'To remove an app, drag it to the Trash or use its uninstaller.');
  }
  const brew = ['/opt/homebrew', '/usr/local'].filter((r) => m.roots.includes(r));
  if (brew.length) add('homebrew', 'Homebrew', 'command line tools', brew, 'Programs you installed with Homebrew.', 'To remove one, run: brew uninstall <name>');
  if (m.roots.includes('/Library/Developer')) add('developer', 'Xcode support files', 'command line tools', ['/Library/Developer'], 'Files Xcode and its command line tools keep.', 'macOS and Xcode manage these.');
  if (m.roots.includes('/Users/Shared')) add('shared', 'Shared folder', 'for all users', ['/Users/Shared'], 'Files shared by everyone who uses this Mac.', 'Press o to open it in Finder.');
}

/** Turns hundreds of blocked paths into a short list people recognise. */
function collapseHidden(home: string, paths: string[]): string[] {
  const out = new Set<string>();
  for (const p of paths) {
    const t = tilde(home, p);
    const segs = t.split('/');
    const depth = segs[1] === 'Library' && (segs[2] === 'Containers' || segs[2] === 'Group Containers' || segs[2] === 'Application Support') ? 4 : 3;
    out.add(segs.slice(0, depth).join('/'));
  }
  return [...out].sort();
}
