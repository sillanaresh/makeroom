/** What makeroom thinks about an item. */
export type Verdict = 'safe' | 'ask' | 'keep' | 'system' | 'hidden';

export const VERDICTS: Verdict[] = ['safe', 'ask', 'keep', 'system', 'hidden'];

/** How an item is removed. */
export type Action =
  | { type: 'delete' } // removed for good; only for things that come back by themselves
  | { type: 'trash' } // moved to the Trash, so it can be dragged back
  | { type: 'command'; bin: string; args: string[]; label: string; fallback?: 'delete' } // the tool's own clean command
  | { type: 'none' };

/** One piece of evidence. ok: true is a pass, false a fail, null just information. */
export interface Check {
  ok: boolean | null;
  text: string;
}

/** A plain question for "your call" items. Space selects the item, k keeps it. */
export interface Question {
  text: string;
  select: string;
  keep: string;
}

export interface Part {
  path: string;
  bytes: number;
}

export interface Item {
  id: string;
  ruleId: string;
  title: string;
  /** Short note shown next to the title, like "target, node_modules". */
  note: string;
  verdict: Verdict;
  parts: Part[];
  bytes: number;
  lastUsed?: number;
  /** One line: what it is. */
  why: string;
  /** One line: how it comes back after it is removed. */
  back: string;
  action: Action;
  checks: Check[];
  question?: Question;
  /** Biggest things inside, for the detail line. */
  inside?: { name: string; bytes: number }[];
  /** Something is running in it right now, so it is not selected by default. */
  busy?: boolean;
  /** Selected by default when the scan finishes. */
  preselect: boolean;
  /** Where the item is shown on screen, like "~/code/studio/api". */
  where: string;
  /** For build folders: the git project they belong to. */
  repo?: string;
  /** What to check again right before removal. */
  recheck?: 'git' | 'app-caches';
  /** Remove what is inside each folder, but keep the folder itself. */
  contents?: boolean;
}

export interface DiskInfo {
  name: string;
  total: number;
  free: number;
  used: number;
  /** The macOS system volumes: System, Preboot, Recovery, VM, Update. */
  macos: number;
  /** Space used on the Data volume, where your files live. */
  dataUsed: number;
  source: 'apfs' | 'statfs';
}

export interface Report {
  disk: DiskInfo;
  items: Item[];
  /** Bytes makeroom could measure on the Data volume. */
  measured: number;
  /** Folders macOS would not let makeroom read. */
  hiddenFolders: string[];
  fullDiskAccess: boolean;
  elapsedMs: number;
  folders: number;
  demo: boolean;
  notes: string[];
}

export interface CleanStep {
  item: Item;
  status: 'waiting' | 'checking' | 'running' | 'done' | 'skipped' | 'failed';
  message?: string;
  progress: number;
  /** Where each part went in the Trash, so `makeroom undo` can put it back. */
  moved?: { from: string; to: string }[];
}

export interface CleanResult {
  steps: CleanStep[];
  freeBefore: number;
  freeAfter: number;
  trashed: number;
  logPath?: string;
  dryRun: boolean;
  startedAt: number;
  endedAt: number;
}
