import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { APP } from '../app-info.js';
import type { CleanResult } from './types.js';

export function dataDir(): string {
  return join(homedir(), APP.dataDir);
}

function writeJson(path: string, value: unknown) {
  mkdirSync(join(path, '..'), { recursive: true });
  const tmp = path + '.tmp';
  writeFileSync(tmp, JSON.stringify(value, null, 2) + '\n');
  renameSync(tmp, path);
}

/* The keep list: things you never want makeroom to suggest again. */

export function loadKeep(): Set<string> {
  try {
    const data = JSON.parse(readFileSync(join(dataDir(), 'keep.json'), 'utf8')) as { ids?: string[] };
    return new Set(data.ids ?? []);
  } catch {
    return new Set();
  }
}

export function saveKeep(ids: Set<string>): void {
  try {
    writeJson(join(dataDir(), 'keep.json'), { version: 1, ids: [...ids].sort() });
  } catch {
    // Saving the keep list is best effort; the choice still holds for this run.
  }
}

/* History: one file per clean, so you can always see what happened. */

export interface LogStep {
  title: string;
  where: string;
  bytes: number;
  action: string;
  status: string;
  message?: string;
  paths: string[];
  /** Where things went in the Trash. */
  moved?: { from: string; to: string }[];
}

export interface LogEntry {
  version: 1;
  at: number;
  freeBefore: number;
  freeAfter: number;
  freed: number;
  trashed: number;
  steps: LogStep[];
  file?: string;
  /** Set when `makeroom undo` put things back. */
  undoneAt?: number;
}

export function actionLabel(a: CleanResult['steps'][number]['item']['action']): string {
  switch (a.type) {
    case 'delete':
      return 'deleted';
    case 'trash':
      return 'moved to the Trash';
    case 'command':
      return a.label;
    default:
      return 'none';
  }
}

export function writeLog(result: CleanResult): string | undefined {
  try {
    const d = new Date(result.startedAt);
    const pad = (n: number) => String(n).padStart(2, '0');
    const name = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}.json`;
    const path = join(dataDir(), 'history', name);
    const entry: LogEntry = {
      version: 1,
      at: result.startedAt,
      freeBefore: result.freeBefore,
      freeAfter: result.freeAfter,
      freed: Math.max(0, result.freeAfter - result.freeBefore),
      trashed: result.trashed,
      steps: result.steps.map((s) => ({
        title: s.item.title,
        where: s.item.where,
        bytes: s.item.bytes,
        action: actionLabel(s.item.action),
        status: s.status,
        message: s.message,
        paths: s.item.parts.map((p) => p.path),
        moved: s.moved,
      })),
    };
    writeJson(path, entry);
    return path;
  } catch {
    return undefined;
  }
}

export function markUndone(entry: LogEntry): void {
  if (!entry.file) return;
  const { file, ...rest } = entry;
  try {
    writeJson(file, { ...rest, undoneAt: Date.now() });
  } catch {
    // The things are back either way; only the note in the log is missing.
  }
}

export function readHistory(): LogEntry[] {
  const dir = join(dataDir(), 'history');
  if (!existsSync(dir)) return [];
  const out: LogEntry[] = [];
  for (const f of readdirSync(dir)) {
    if (!f.endsWith('.json')) continue;
    try {
      const e = JSON.parse(readFileSync(join(dir, f), 'utf8')) as LogEntry;
      out.push({ ...e, file: join(dir, f) });
    } catch {
      // skip unreadable files
    }
  }
  return out.sort((a, b) => b.at - a.at);
}
