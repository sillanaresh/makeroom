import { lstatSync, mkdirSync, renameSync } from 'node:fs';
import { dirname, join, resolve, sep } from 'node:path';
import { markUndone, readHistory, type LogEntry } from './store.js';

/** What undoing the most recent clean would do. Built by reading only. */
export interface UndoPlan {
  entry: LogEntry | null;
  /** Things in the Trash that can go back where they were. */
  back: { title: string; from: string; to: string; bytes: number }[];
  /** Things that can't go back, and why. */
  blocked: { title: string; from: string; reason: string }[];
  /** Things that were deleted because they come back by themselves. */
  regrows: { title: string; bytes: number }[];
}

const exists = (p: string) => {
  try {
    lstatSync(p);
    return true;
  } catch {
    return false;
  }
};

/**
 * Plans undoing the most recent clean that was not undone yet, or the clean saved in `file`.
 * The finish screen passes its own file, so it can never undo an older clean by mistake.
 */
export function planUndo(home: string, file?: string): UndoPlan {
  const entry = readHistory().find((e) => !e.undoneAt && (!file || e.file === file)) ?? null;
  const plan: UndoPlan = { entry, back: [], blocked: [], regrows: [] };
  if (!entry) return plan;
  const trash = join(home, '.Trash') + sep;
  for (const s of entry.steps) {
    if (s.status !== 'done') continue;
    if (!s.moved?.length) {
      if (s.action === 'moved to the Trash') plan.blocked.push({ title: s.title, from: s.paths[0] ?? '', reason: 'makeroom did not record where it went. Look for it in the Trash.' });
      else plan.regrows.push({ title: s.title, bytes: s.bytes });
      continue;
    }
    const share = s.bytes / s.moved.length;
    for (const m of s.moved) {
      // The same care as removing: only clean paths, only back into your home folder, only out of your Trash.
      if (resolve(m.from) !== m.from || !m.from.startsWith(home + sep) || !m.to.startsWith(trash)) plan.blocked.push({ title: s.title, from: m.from, reason: 'the saved paths look wrong, so makeroom leaves it alone' });
      else if (!exists(m.to)) plan.blocked.push({ title: s.title, from: m.from, reason: 'it is not in the Trash anymore' });
      else if (exists(m.from)) plan.blocked.push({ title: s.title, from: m.from, reason: 'something new is already in its place' });
      else plan.back.push({ title: s.title, from: m.from, to: m.to, bytes: share });
    }
  }
  return plan;
}

/** Puts back everything the plan says can go back. Never overwrites anything. */
export function runUndo(plan: UndoPlan): { restored: UndoPlan['back']; failed: { title: string; reason: string }[] } {
  const restored: UndoPlan['back'] = [];
  const failed: { title: string; reason: string }[] = [];
  for (const b of plan.back) {
    try {
      if (exists(b.from)) throw new Error('something new is already in its place');
      mkdirSync(dirname(b.from), { recursive: true });
      renameSync(b.to, b.from);
      restored.push(b);
    } catch (e) {
      failed.push({ title: b.title, reason: (e as Error).message });
    }
  }
  if (plan.entry && restored.length) markUndone(plan.entry);
  return { restored, failed };
}
