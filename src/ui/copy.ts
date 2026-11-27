import type { Verdict } from '../core/types.js';
import { C } from './style.js';

/**
 * Every verdict's name, symbol, color and one-line meaning.
 * The words are kept short and plain on purpose: anyone should understand
 * them without knowing what a cache or a build folder is.
 */
export const VERDICT: Record<Verdict, { name: string; short: string; sym: string; color: string; tag: string; desc: string; empty: string }> = {
  safe: {
    name: 'Safe to clear',
    short: 'Safe',
    sym: '●',
    color: C.safe,
    tag: 'comes back by itself',
    desc: 'These come back by themselves when needed, so they are selected for you.',
    empty: 'Nothing to clear here.',
  },
  ask: {
    name: 'Your call',
    short: 'Your call',
    sym: '◐',
    color: C.ask,
    tag: 'you decide',
    desc: "These won't come back by themselves. Select only what you no longer need.",
    empty: 'Nothing here needs your answer.',
  },
  keep: {
    name: 'Keep',
    short: 'Keep',
    sym: '○',
    color: C.keep,
    tag: 'never selected',
    desc: 'Your files, your apps, and anything in use. makeroom never clears these.',
    empty: 'Nothing here yet.',
  },
  system: {
    name: 'macOS',
    short: 'macOS',
    sym: '◌',
    color: C.system,
    tag: 'the system',
    desc: 'macOS itself. Only macOS can manage this space.',
    empty: '',
  },
  hidden: {
    name: 'Hidden',
    short: 'Hidden',
    sym: '◇',
    color: C.hidden,
    tag: 'needs access',
    desc: "macOS doesn't let makeroom look inside this, like Photos, Mail and Messages.",
    empty: '',
  },
};

/** Plain names for the kinds of things makeroom clears, used on the answer screen. */
export const KINDS = {
  xcode: 'Xcode and simulators',
  build: 'Build folders in your projects',
  caches: 'Download caches',
  apps: 'App caches and logs',
  models: 'AI models',
  other: 'Installers and the Trash',
} as const;
export type Kind = keyof typeof KINDS;

export function kindOf(ruleId: string): Kind {
  if (ruleId.startsWith('simulator-') || ruleId.startsWith('xcode-')) return 'xcode';
  if (ruleId === 'build' || ruleId === 'build-no-git') return 'build';
  if (ruleId === 'app-caches' || ruleId === 'logs') return 'apps';
  if (ruleId === 'huggingface' || ruleId === 'whisper' || ruleId === 'lm-studio') return 'models';
  if (ruleId === 'installers' || ruleId === 'trash' || ruleId === 'ios-backups') return 'other';
  return 'caches';
}

export const COPY = {
  home: {
    safeHead: 'can be cleared safely',
    mixedHead: 'selected to clear',
    from: (now: string, after: string) => `Your Mac goes from ${now} free to ${after} free.`,
    noneHead: 'Nothing needs clearing right now.',
    noneSub: 'Nothing safe to clear is big enough to matter. Press e to see everything.',
    what: 'what it is',
    allBack: 'all of it comes back by itself when needed',
    someTrash: (size: string) => `${size} of it goes to the Trash, so you can put it back`,
    left: 'not included',
    yourCall: (size: string, examples: string) => `${size} more is your call, like ${examples}. Press e to look.`,
    hidden: (size: string) => `${size} is hidden by macOS, like Mail and Messages.`,
    hiddenFda: (size: string) => `${size} is used by macOS and apps outside your home folder.`,
    cta: (size: string) => ` review and clear ${size}`,
    ctaDry: (size: string) => ` review ${size}`,
    promise: 'nothing is removed until you confirm',
  },
  map: {
    title: 'map of your disk',
    small: (n: number) => `${n} smaller things`,
    free: 'free',
  },
  cameBack: (size: string, date: string) => `${size} of this came back since your last clean on ${date}. That is normal: caches fill up again as you work.`,
  undoHint: 'Changed your mind? Press u to put back what went to the Trash.',
  undone: (what: string, size: string) => `Put back ${what} (${size}). Everything is where it was.`,
  undoNone: 'Nothing could be put back. Run makeroom undo in your terminal to see why.',
  scan: {
    head: 'measured so far',
    done: 'measured',
    of: (used: string, name: string) => `of ${used} used on ${name}`,
  },
  clean: {
    running: 'freed so far',
    runningDry: 'would be freed so far',
    done: 'freed',
    doneDry: 'would be freed',
    after: (now: string, before: string) => `Your Mac now has ${now} free, up from ${before}.`,
    afterDry: 'This was a dry run, so nothing was removed.',
    progress: (done: number, total: number) => `${done} of ${total} done`,
  },
  scanFooter: 'Nothing is changed while scanning.',
  scanNote: [
    'makeroom only reads while it scans. It measures every',
    'folder, then looks for build folders in your projects,',
    'download caches, old simulators and installers.',
    '',
    'Each build folder is checked with git. Anything that an',
    'open app or a running program uses is left alone.',
  ],
  steps: {
    disk: 'Read the disk',
    measure: 'Measure every folder',
    checks: 'Check with git and running apps',
    sort: 'Sort everything into groups',
  },
  noSelection: 'Select something first: move to an item and press space.',
  busyNote: 'in use right now',
  howClearing: ['when you clear', 'each item is checked again', 'what comes back is deleted', 'the rest goes to the Trash', 'every step is saved'],
  afterClearing: 'after clearing  ',
  selectHint: 'select something to see how much you get back',
  ctaNone: 'select something to clear',
  keepAdded: (t: string) => `${t} is on your keep list. makeroom won't suggest it again.`,
  keepRemoved: (t: string) => `${t} is off your keep list.`,
  notSelectable: {
    keep: 'makeroom never selects things under Keep.',
    system: 'macOS manages this part of the disk.',
    hidden: 'makeroom cannot see inside this. Press a to allow Full Disk Access.',
    none: 'There is nothing makeroom can do with this one.',
  },
  kept: 'This is on your keep list. Press u to take it off first.',
  busy: (why: string) => `Selected, but heads up: ${why}. makeroom checks again before removing anything.`,
  reviewNote: [
    'Right before removing anything, makeroom checks each item again: git, running programs and open apps.',
    'Anything that changed is skipped. Every step is saved to ~/.makeroom/history.',
  ],
  sections: {
    delete: 'removed for good · they come back by themselves',
    command: "cleared with each tool's own command",
    trash: 'moved to the Trash · you can drag them back',
  },
  help: {
    keys: [
      ['↑ ↓', 'move'],
      ['← →', 'switch groups (or 1 to 5)'],
      ['space', 'select or unselect'],
      ['a', 'select the whole group'],
      ['k', 'keep forever'],
      ['u', 'take off the keep list'],
      ['o', 'show in Finder'],
      ['enter', 'review what you selected'],
      ['e', 'see everything'],
      ['m', 'map of your disk'],
      ['esc', 'go back'],
      ['r', 'scan again'],
      ['q', 'quit'],
    ] as [string, string][],
    verdicts: [
      ['safe', 'Comes back by itself. Build folders also need git to agree.'],
      ['ask', "Won't come back by itself. Never selected for you."],
      ['keep', 'Yours or in use, or on your keep list. Never selected.'],
      ['system', 'macOS itself, its recovery system and swap space.'],
      ['hidden', 'What macOS hides from makeroom, like Photos and Mail.'],
    ] as [Verdict, string][],
    clearing: [
      'Each item is checked again right before it is removed.',
      'What comes back by itself is deleted. Tools clear their own caches.',
      'Everything else goes to the Trash. Every clean is saved in ~/.makeroom.',
      'Changed your mind? makeroom undo puts back what went to the Trash.',
    ],
  },
};
