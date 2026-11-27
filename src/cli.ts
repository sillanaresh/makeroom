import { APP } from './app-info.js';
import { printHistory, printUndo, runPlain } from './plain.js';
import { runTui } from './ui/tui.js';

const HELP = `${APP.name} ${APP.version}
See what is filling your Mac and clear what is safe to clear.

Usage
  ${APP.name}              scan your Mac and choose what to clear
  ${APP.name} --dry-run    the same, but clearing only pretends
  ${APP.name} --demo       try it on a made-up Mac; reads and changes nothing
  ${APP.name} --plain      print a text summary and exit
  ${APP.name} --json       print the summary as JSON and exit
  ${APP.name} history      show what past cleans removed
  ${APP.name} undo         put back what the last clean moved to the Trash

Scanning only reads. Nothing is removed until you review the list and press y.
Things that come back by themselves are deleted. Everything else goes to the Trash.
Every clean is saved to ~/${APP.dataDir}/history.
`;

export async function main(argv: string[]): Promise<void> {
  // Pasted commands often carry a trailing "# comment", and zsh passes it along as words. Ignore it.
  const hash = argv.findIndex((a) => a.startsWith('#'));
  if (hash >= 0) argv = argv.slice(0, hash);
  const flags = new Set(argv.filter((a) => a.startsWith('-')));
  const words = argv.filter((a) => !a.startsWith('-'));
  const known = new Set(['--demo', '--dry-run', '--plain', '--json', '--help', '-h', '--version', '-v', '--no-color']);
  const unknown = [...flags].filter((f) => !known.has(f));
  if (unknown.length || (words.length && words[0] !== 'history' && words[0] !== 'undo' && words[0] !== 'help')) {
    process.stderr.write(`${APP.name}: I don't know ${unknown[0] ?? words[0]}.\n\n${HELP}`);
    process.exitCode = 2;
    return;
  }
  if (flags.has('--no-color')) process.env.NO_COLOR = '1';
  if (flags.has('--help') || flags.has('-h') || words[0] === 'help') {
    process.stdout.write(HELP);
    return;
  }
  if (flags.has('--version') || flags.has('-v')) {
    process.stdout.write(APP.version + '\n');
    return;
  }
  if (words[0] === 'undo') {
    printUndo(flags.has('--dry-run'));
    return;
  }
  if (words[0] === 'history') {
    printHistory();
    return;
  }

  const demo = flags.has('--demo');
  if (process.platform !== 'darwin' && !demo) {
    process.stderr.write(`${APP.name} only works on macOS for now. Try ${APP.name} --demo to see what it looks like.\n`);
    process.exitCode = 1;
    return;
  }

  const plain = flags.has('--plain') || flags.has('--json') || !process.stdout.isTTY || !process.stdin.isTTY;
  if (plain) {
    await runPlain({ demo, json: flags.has('--json') });
    return;
  }
  const message = await runTui({ demo, dryRun: flags.has('--dry-run') });
  process.stdout.write(message + '\n');
  process.exit(0);
}
