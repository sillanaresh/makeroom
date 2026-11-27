import { homedir } from 'node:os';
import { APP } from './app-info.js';
import { scanDemo, scanMac } from './core/pipeline.js';
import { readHistory } from './core/store.js';
import { planUndo, runUndo } from './core/undo.js';
import { VERDICTS, type Item, type Report } from './core/types.js';
import { VERDICT } from './ui/copy.js';
import * as F from './util/format.js';
import { clean, fit, padStart, truncate, truncateMiddle } from './util/text.js';
import { detectColorMode, sgr, type Style } from './ui/style.js';

function painter(enabled: boolean) {
  const mode = enabled ? detectColorMode(process.env, true) : 'none';
  return (t: string, s: Style) => {
    const code = sgr(s, mode);
    return code ? code + t + '\x1b[0m' : t;
  };
}

export async function runPlain(opts: { demo: boolean; json: boolean }): Promise<void> {
  const tty = !!process.stderr.isTTY;
  let lastLine = '';
  const status = (text: string) => {
    if (!tty || opts.json) return;
    const line = `${APP.name}: ${text}`.slice(0, (process.stderr.columns || 80) - 1);
    process.stderr.write('\r\x1b[K' + line);
    lastLine = line;
  };
  const hooks = {
    onDisk: () => status('measuring folders…'),
    onMeasure: (p: { folders: number }) => status(`measuring folders… ${F.count(p.folders)}`),
    onMeasured: () => status('checking with git and running apps…'),
    onStep: (l: string) => status(l.toLowerCase() + '…'),
  };
  const report = await (opts.demo ? scanDemo(hooks) : scanMac(hooks));
  if (lastLine) process.stderr.write('\r\x1b[K');

  if (opts.json) {
    process.stdout.write(JSON.stringify(toJson(report), null, 2) + '\n');
    return;
  }
  process.stdout.write(formatReport(report, painter(!!process.stdout.isTTY)) + '\n');
}

function toJson(r: Report) {
  return {
    tool: APP.name,
    version: APP.version,
    demo: r.demo,
    disk: r.disk,
    fullDiskAccess: r.fullDiskAccess,
    measuredBytes: r.measured,
    elapsedMs: r.elapsedMs,
    notes: r.notes,
    verdicts: Object.fromEntries(
      VERDICTS.map((v) => {
        const items = r.items.filter((i) => i.verdict === v).sort((a, b) => b.bytes - a.bytes);
        return [v, { bytes: items.reduce((a, i) => a + i.bytes, 0), items: items.map(itemJson) }];
      }),
    ),
  };
}

function itemJson(i: Item) {
  return {
    id: i.id,
    title: i.title,
    note: i.note,
    bytes: i.bytes,
    where: i.where,
    paths: i.parts.map((p) => p.path),
    why: i.why,
    back: i.back,
    action: i.action.type === 'command' ? `command: ${i.action.label}` : i.action.type,
    checks: i.checks,
    lastUsed: i.lastUsed ? new Date(i.lastUsed).toISOString() : null,
  };
}

export function formatReport(r: Report, paint: (t: string, s: Style) => string): string {
  const d = r.disk;
  const lines: string[] = [];
  const dim = (t: string) => paint(t, { fg: '#7b7b84' });
  const hi = (t: string) => paint(t, { fg: '#f4f4f6', bold: true });
  lines.push(`${hi(APP.name)}   ${dim(d.name)}${r.demo ? '   ' + paint('demo, made-up numbers', { fg: '#e8b65a' }) : ''}`);
  lines.push('');
  lines.push(`${hi(F.size(d.used))}${dim(' used of ' + F.size(d.total))}   ·   ${hi(F.size(d.free))}${dim(' free')}   ·   ${hi(F.percent(d.used, d.total))}${dim(' full')}`);
  for (const v of VERDICTS) {
    const info = VERDICT[v];
    const items = r.items.filter((i) => i.verdict === v).sort((a, b) => b.bytes - a.bytes);
    const total = items.reduce((a, i) => a + i.bytes, 0);
    lines.push('');
    lines.push(`${paint(info.sym, { fg: info.color })} ${hi(fit(info.name, 16))}${padStart(F.size(total), 10)}   ${dim(info.desc)}`);
    const show = v === 'safe' || v === 'ask' ? items.slice(0, 12) : items.slice(0, 6);
    for (const it of show) {
      lines.push(`    ${padStart(F.size(it.bytes), 9)}   ${fit(clean(it.title), 30)} ${dim(truncateMiddle(clean(it.where), 46))}`);
    }
    if (items.length > show.length) lines.push(dim(`    + ${items.length - show.length} more`));
  }
  const safe = r.items.filter((i) => i.verdict === 'safe').reduce((a, i) => a + i.bytes, 0);
  lines.push('');
  lines.push(`${paint('›', { fg: '#6fcf97' })} ${F.size(safe)} can be cleared safely. Run ${hi(APP.name)} in a terminal window to choose what to clear.`);
  if (!r.fullDiskAccess) lines.push(dim(`  ${F.plural(r.hiddenFolders.length, 'folder was', 'folders were')} hidden by macOS. Allow Full Disk Access for your terminal to see them.`));
  for (const n of r.notes) lines.push(dim('  ' + n));
  return lines.join('\n');
}

/** `makeroom undo`: puts back what the most recent clean moved to the Trash. */
export function printUndo(dryRun: boolean): void {
  const paint = painter(!!process.stdout.isTTY);
  const out = (s = '') => process.stdout.write(s + '\n');
  const green = { fg: '#6fcf97' };
  const amber = { fg: '#e8b65a' };
  const dim = { fg: '#8f8f99' };
  const plan = planUndo(homedir());
  if (!plan.entry) {
    out(`${APP.name}: there is nothing to undo. No cleans yet, or every clean was already undone.`);
    return;
  }
  const when = new Date(plan.entry.at).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' });
  out(paint(`Your last clean, ${when}`, { bold: true }));
  out();
  if (!plan.back.length && !plan.blocked.length) {
    out(`It only removed things that come back by themselves, so there is nothing to put back.`);
  }
  const r = dryRun ? { restored: plan.back, failed: [] as { title: string; reason: string }[] } : runUndo(plan);
  for (const b of r.restored) out(`  ${paint('✓', green)} ${fit(clean(b.title), 30)} ${padStart(F.size(b.bytes), 9)}   ${paint((dryRun ? 'would go back to ' : 'back in ') + b.from.replace(homedir(), '~'), dim)}`);
  for (const f of r.failed) out(`  ${paint('↷', amber)} ${fit(clean(f.title), 30)} ${paint(f.reason, dim)}`);
  for (const b of plan.blocked) out(`  ${paint('↷', amber)} ${fit(clean(b.title), 30)} ${paint(b.reason, dim)}`);
  if (plan.regrows.length) {
    out();
    out(paint(`${F.plural(plan.regrows.length, 'item was', 'items were')} deleted because ${plan.regrows.length === 1 ? 'it comes' : 'they come'} back by themselves when needed:`, dim));
    out(paint(`  ${truncate(plan.regrows.map((g) => clean(g.title)).join(', '), 100)}`, dim));
  }
  out();
  const total = r.restored.reduce((a, b) => a + b.bytes, 0);
  if (r.restored.length) out(paint(`${dryRun ? 'Would put back' : 'Put back'} ${F.plural(r.restored.length, 'item', 'items')} (${F.size(total)}).${dryRun ? ' Nothing was changed.' : ''}`, { ...green, bold: true }));
}

export function printHistory(): void {
  const all = readHistory();
  const paint = painter(!!process.stdout.isTTY);
  if (!all.length) {
    process.stdout.write(`${APP.name}: no cleans yet. Run ${APP.name} to start.\n`);
    return;
  }
  for (const e of all.slice(0, 10)) {
    process.stdout.write(`${paint(new Date(e.at).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' }), { bold: true, fg: '#f4f4f6' })}   freed ${paint(F.size(e.freed), { fg: '#6fcf97', bold: true })}${e.trashed ? `   ${F.size(e.trashed)} to the Trash` : ''}\n`);
    for (const s of e.steps) {
      const mark = s.status === 'done' ? paint('✓', { fg: '#6fcf97' }) : paint('↷', { fg: '#e8b65a' });
      process.stdout.write(`  ${mark} ${padStart(F.size(s.bytes), 9)}   ${fit(clean(s.title), 30)} ${paint(s.status === 'done' ? s.action : `left alone: ${s.message ?? ''}`, { fg: '#7b7b84' })}\n`);
    }
    process.stdout.write(paint(`  ${e.file ?? ''}\n\n`, { fg: '#4a4a52' }));
  }
}
