/**
 * A check on a real Mac, for GitHub's Mac machines and for one-off checks.
 *
 *   node dist/dev/smoke.js
 *
 * 1. Scans the real disk. Scanning only reads.
 * 2. Creates one dummy installer file in ~/Downloads, clears it the way a real
 *    clean does (it goes to the Trash), and puts it back with undo.
 * 3. Moves the same dummy file to the Trash with the method for older Macs,
 *    then moves it back.
 * 4. Deletes the dummy file and the history entry the test made.
 *
 * It touches nothing else. It exits with an error if any step fails.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { cleanItems, trashByRename } from '../core/clean.js';
import { scanMac } from '../core/pipeline.js';
import type { Item } from '../core/types.js';
import { planUndo, runUndo } from '../core/undo.js';
import { size } from '../util/format.js';

const fail = (why: string): never => {
  console.error(`FAIL: ${why}`);
  process.exit(1);
};
const ok = (what: string) => console.log(`ok  ${what}`);

const home = homedir();

// 1. A real scan.
const t0 = Date.now();
const report = await scanMac({ onDisk: () => {}, onMeasure: () => {}, onMeasured: () => {}, onStep: () => {} });
const seconds = ((Date.now() - t0) / 1000).toFixed(1);
if (!report.disk.total || !report.items.length || !report.measured) fail('the scan found nothing');
const safe = report.items.filter((i) => i.verdict === 'safe').reduce((a, i) => a + i.bytes, 0);
ok(`scanned ${report.folders.toLocaleString()} folders in ${seconds} s: ${size(report.disk.total)} disk, ${size(report.disk.free)} free, ${size(safe)} safe to clear, ${report.items.length} items`);

// 2. Clear a dummy file for real, then undo.
const downloads = join(home, 'Downloads');
mkdirSync(downloads, { recursive: true });
const dummy = join(downloads, `makeroom-check-${Date.now()}.dmg`);
writeFileSync(dummy, 'makeroom check file\n'.repeat(1000));
const item = {
  id: 'check:' + dummy,
  ruleId: 'installers',
  title: 'makeroom check file',
  note: 'test',
  verdict: 'ask',
  parts: [{ path: dummy, bytes: 20_000 }],
  bytes: 20_000,
  why: '',
  back: '',
  action: { type: 'trash' },
  checks: [],
  preselect: false,
  where: dummy,
} as unknown as Item;
const res = await cleanItems([item], { home, dryRun: false, keep: new Set(), onUpdate: () => {}, shouldStop: () => false });
if (res.steps[0].status !== 'done') fail(`clearing the dummy file: ${res.steps[0].status} ${res.steps[0].message ?? ''}`);
if (existsSync(dummy)) fail('the dummy file is still in Downloads');
const to = res.steps[0].moved?.[0]?.to;
if (!to || !existsSync(to)) fail('makeroom did not record where the dummy file went in the Trash');
ok(`moved the dummy file to the Trash (${String(to).replace(home, '~')})`);
const plan = planUndo(home);
if (plan.back.length !== 1 || plan.back[0].from !== dummy) fail('undo did not find the dummy file');
const undone = runUndo(plan);
if (undone.restored.length !== 1 || !existsSync(dummy)) fail('undo did not put the dummy file back');
ok('undo put the dummy file back in Downloads');
if (res.logPath) rmSync(res.logPath, { force: true });

// 3. The method for Macs without the trash command.
const to2 = trashByRename(dummy);
if (existsSync(dummy) || !existsSync(to2)) fail('moving to the Trash by rename did not work');
renameSync(to2, dummy);
if (!existsSync(dummy)) fail('moving back from the Trash did not work');
ok('the older-Mac way to the Trash works, and back');

// 4. Clean up.
rmSync(dummy, { force: true });
ok(`all checks passed on macOS ${execFileSync('/usr/bin/sw_vers', ['-productVersion']).toString().trim()} (${process.arch})`);
