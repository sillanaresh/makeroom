import { statfsSync } from 'node:fs';
import { run, plistToJson } from '../util/exec.js';
import type { DiskInfo } from './types.js';

interface ApfsVolume {
  Name?: string;
  Roles?: string[];
  CapacityInUse?: number;
}
interface ApfsContainer {
  ContainerReference?: string;
  CapacityCeiling?: number;
  CapacityFree?: number;
  Volumes?: ApfsVolume[];
}

async function diskutilJson(args: string[]): Promise<Record<string, unknown>> {
  const r = await run('/usr/sbin/diskutil', args, { timeout: 15_000 });
  if (r.code !== 0) throw new Error(r.stderr.trim() || 'diskutil failed');
  return (await plistToJson(r.stdout)) as Record<string, unknown>;
}

/**
 * Reads the startup disk the way macOS sees it. On APFS, the "disk" is a
 * container shared by several volumes; total and free come from the
 * container, and the volumes tell apart macOS itself from your data.
 */
export async function readDisk(): Promise<DiskInfo> {
  try {
    const [info, list] = await Promise.all([diskutilJson(['info', '-plist', '/']), diskutilJson(['apfs', 'list', '-plist'])]);
    const ref = String(info.APFSContainerReference ?? '');
    const containers = (list.Containers ?? []) as ApfsContainer[];
    const c = containers.find((x) => x.ContainerReference === ref);
    if (!c || !c.CapacityCeiling) throw new Error('no container');
    let macos = 0;
    let dataUsed = 0;
    for (const v of c.Volumes ?? []) {
      const roles = v.Roles ?? [];
      if (roles.includes('Data')) dataUsed += v.CapacityInUse ?? 0;
      else macos += v.CapacityInUse ?? 0;
    }
    const total = c.CapacityCeiling;
    const free = c.CapacityFree ?? 0;
    return {
      name: String(info.VolumeName ?? 'Macintosh HD'),
      total,
      free,
      used: total - free,
      macos,
      dataUsed,
      source: 'apfs',
    };
  } catch {
    const s = statfsSync('/');
    const total = s.blocks * s.bsize;
    const free = s.bavail * s.bsize;
    return { name: 'Macintosh HD', total, free, used: total - free, macos: 0, dataUsed: total - free, source: 'statfs' };
  }
}

/** Free space right now, from the disk itself. */
export async function readFree(): Promise<number> {
  try {
    const info = await diskutilJson(['info', '-plist', '/']);
    const free = Number(info.APFSContainerFree ?? info.FreeSpace ?? 0);
    if (free > 0) return free;
  } catch {
    // fall through
  }
  const s = statfsSync('/');
  return s.bavail * s.bsize;
}

/**
 * APFS frees space a moment after files are removed. This waits until the
 * free space stops changing, so the "freed" number is real, not a guess.
 */
export async function readFreeSettled(maxWaitMs = 6000): Promise<number> {
  let last = await readFree();
  const start = Date.now();
  while (Date.now() - start < maxWaitMs) {
    await new Promise((r) => setTimeout(r, 700));
    const now = await readFree();
    if (Math.abs(now - last) < 5e6) return now;
    last = now;
  }
  return last;
}
