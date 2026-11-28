import { homedir } from 'node:os';
import { APP } from '../app-info.js';
import type { MeasureProgress } from '../core/scan.js';
import type { LogEntry } from '../core/store.js';
import { VERDICTS, type CleanResult, type DiskInfo, type Item, type Report, type Verdict } from '../core/types.js';
import * as F from '../util/format.js';
import { clean, fit, padEnd, padStart, truncate, truncateMiddle, wrap } from '../util/text.js';
import { COPY, KINDS, VERDICT, kindOf, type Kind } from './copy.js';
import { fitRow, pad, row, rowWidth, S, spread, withBg, type Row, type Seg } from './screen.js';
import { C, ST } from './style.js';
import { bigText, keys, lineBar, meter, meterStarts, spin } from './widgets.js';
import { Grid, shade, treemap } from './map.js';
import type { Style } from './style.js';

export interface Key {
  name: string;
  ch?: string;
  ctrl?: boolean;
  shift?: boolean;
}

export type Effect =
  | { type: 'quit' }
  | { type: 'clean' }
  | { type: 'stop' }
  | { type: 'reveal'; path: string }
  | { type: 'fda' }
  | { type: 'rescan' }
  | { type: 'saveKeep' }
  | { type: 'undo' };

type Screen = 'scan' | 'home' | 'explore' | 'map' | 'review' | 'clean' | 'help' | 'error';
type Phase = 'disk' | 'measure' | 'checks' | 'done';

const MIN_COLS = 80;
const MIN_ROWS = 24;
const HOME = homedir();
const tildeOf = (p: string) => (p.startsWith(HOME + '/') ? '~/' + p.slice(HOME.length + 1) : p);

export class App {
  screen: Screen = 'scan';
  private before: Screen = 'explore';
  /** Where Esc on the review screen goes back to. */
  private reviewFrom: Screen = 'home';
  /** The map: which box is current, where Esc goes back to, and the items drawn last time. */
  private mapCursor = 0;
  private mapFrom: Screen = 'home';
  private mapList: Item[] = [];
  /** True once the last clean was undone from the finish screen. */
  undone = false;
  disk: DiskInfo | null = null;
  report: Report | null = null;
  phase: Phase = 'disk';
  progress: MeasureProgress | null = null;
  stepLabel = '';
  scanStart = Date.now();
  measureDone = 0;
  biggest: { path: string; bytes: number }[] = [];
  group: Verdict = 'safe';
  cursor: Record<Verdict, number> = { safe: 0, ask: 0, keep: 0, system: 0, hidden: 0 };
  scroll: Record<Verdict, number> = { safe: 0, ask: 0, keep: 0, system: 0, hidden: 0 };
  selected = new Set<string>();
  keep: Set<string>;
  message: { text: string; tone: 'info' | 'ok' | 'warn'; at: number } | null = null;
  cleanState: { result: CleanResult | null; steps: CleanResult['steps']; stopping: boolean; startedAt: number } | null = null;
  error = '';
  revealAt = 0;
  private lists = new Map<Verdict, Item[]>();

  constructor(public opts: { demo: boolean; dryRun: boolean; keep: Set<string>; history: LogEntry[] }) {
    this.keep = opts.keep;
  }

  /* ------------------------------------------------------------ data */

  setReport(r: Report, now = Date.now()) {
    this.report = r;
    this.phase = 'done';
    this.selected = new Set(r.items.filter((i) => i.preselect && !this.keep.has(i.id)).map((i) => i.id));
    this.cursor = { safe: 0, ask: 0, keep: 0, system: 0, hidden: 0 };
    this.scroll = { safe: 0, ask: 0, keep: 0, system: 0, hidden: 0 };
    this.group = 'safe';
    this.screen = 'home';
    this.revealAt = now;
    this.refresh();
  }

  /** Something under Keep because you said so still remembers where it came from. */
  verdictOf(it: Item): Verdict {
    if (this.keep.has(it.id) && it.verdict !== 'system' && it.verdict !== 'hidden') return 'keep';
    return it.verdict;
  }

  refresh() {
    this.lists.clear();
    if (!this.report) return;
    for (const v of VERDICTS) this.lists.set(v, []);
    for (const it of this.report.items) this.lists.get(this.verdictOf(it))!.push(it);
    for (const list of this.lists.values()) list.sort((a, b) => b.bytes - a.bytes);
    for (const v of VERDICTS) this.cursor[v] = Math.min(this.cursor[v], Math.max(0, this.list(v).length - 1));
  }

  list(v: Verdict): Item[] {
    return this.lists.get(v) ?? [];
  }

  total(v: Verdict): number {
    return this.list(v).reduce((a, i) => a + i.bytes, 0);
  }

  selectable(it: Item): boolean {
    const v = this.verdictOf(it);
    return (v === 'safe' || v === 'ask') && it.action.type !== 'none';
  }

  chosen(): Item[] {
    if (!this.report) return [];
    return this.report.items.filter((i) => this.selected.has(i.id) && this.selectable(i)).sort((a, b) => b.bytes - a.bytes);
  }

  current(): Item | undefined {
    return this.list(this.group)[this.cursor[this.group]];
  }

  say(text: string, tone: 'info' | 'ok' | 'warn' = 'info') {
    this.message = { text, tone, at: Date.now() };
  }

  /** True while something on screen moves, so the runner keeps drawing. */
  animating(now: number): boolean {
    if (this.screen === 'scan') return true;
    if (this.screen === 'clean' && !this.cleanState?.result) return true;
    if (now - this.revealAt < 900) return true;
    if (this.message && now - this.message.at < 6000) return true;
    return false;
  }

  /* ------------------------------------------------------------ input */

  key(k: Key): Effect | void {
    if (k.ctrl && k.ch === 'c') return this.screen === 'clean' && !this.cleanState?.result ? this.stop() : { type: 'quit' };
    switch (this.screen) {
      case 'scan':
      case 'error':
        if (k.ch === 'q' || k.name === 'escape') return { type: 'quit' };
        if (this.screen === 'error' && k.ch === 'r') return { type: 'rescan' };
        return;
      case 'help':
        this.screen = this.before;
        return;
      case 'review':
        return this.reviewKey(k);
      case 'clean':
        return this.cleanKey(k);
      case 'home':
        return this.homeKey(k);
      case 'map':
        return this.mapKey(k);
      case 'explore':
        return this.exploreKey(k);
    }
  }

  private homeKey(k: Key): Effect | void {
    this.message = null;
    if (k.name === 'enter') {
      if (!this.chosen().length) this.screen = 'explore';
      else {
        this.reviewFrom = 'home';
        this.screen = 'review';
      }
    } else if (k.ch === 'e' || k.name === 'right' || k.name === 'down' || k.name === 'tab') this.screen = 'explore';
    else if (k.ch === 'm') this.openMap('home');
    else if (k.ch === 'r') return { type: 'rescan' };
    else if (k.ch === '?' || k.ch === 'h') {
      this.before = 'home';
      this.screen = 'help';
    } else if (k.ch === 'q' || k.name === 'escape') return { type: 'quit' };
  }

  private stop(): Effect | void {
    if (!this.cleanState || this.cleanState.stopping) return;
    this.cleanState.stopping = true;
    return { type: 'stop' };
  }

  private exploreKey(k: Key): Effect | void {
    const list = this.list(this.group);
    const it = this.current();
    const ch = k.ch;
    if (k.name !== 'unknown') this.message = this.message && Date.now() - this.message.at < 400 ? this.message : null;
    if (k.name === 'up') this.cursor[this.group] = Math.max(0, this.cursor[this.group] - 1);
    else if (k.name === 'down') this.cursor[this.group] = Math.min(list.length - 1, this.cursor[this.group] + 1);
    else if (k.name === 'pageup') this.cursor[this.group] = Math.max(0, this.cursor[this.group] - 10);
    else if (k.name === 'pagedown') this.cursor[this.group] = Math.min(list.length - 1, this.cursor[this.group] + 10);
    else if (k.name === 'home') this.cursor[this.group] = 0;
    else if (k.name === 'end') this.cursor[this.group] = Math.max(0, list.length - 1);
    else if (k.name === 'right' || (k.name === 'tab' && !k.shift)) this.moveGroup(1);
    else if (k.name === 'left' || (k.name === 'tab' && k.shift)) this.moveGroup(-1);
    else if (ch && ch >= '1' && ch <= '5') this.group = VERDICTS[Number(ch) - 1];
    else if (k.name === 'space') this.toggle(it);
    else if (ch === 'a') {
      if (this.group === 'hidden') return { type: 'fda' };
      const pick = list.filter((i) => this.selectable(i));
      if (!pick.length) this.say(COPY.notSelectable[this.group === 'keep' ? 'keep' : 'system']);
      else {
        const all = pick.every((i) => this.selected.has(i.id));
        for (const i of pick) all ? this.selected.delete(i.id) : this.selected.add(i.id);
        this.say(all ? `Unselected everything in ${VERDICT[this.group].name}.` : `Selected all ${pick.length} items in ${VERDICT[this.group].name}.`);
      }
    } else if (ch === 'k' && it) {
      const v = this.verdictOf(it);
      if (v === 'system' || v === 'hidden') this.say(COPY.notSelectable[v]);
      else if (this.keep.has(it.id)) this.say('Already on your keep list. Press u to take it off.');
      else if (v === 'keep') this.say(COPY.notSelectable.keep);
      else {
        this.keep.add(it.id);
        this.selected.delete(it.id);
        this.say(COPY.keepAdded(it.title), 'ok');
        this.refresh();
        return { type: 'saveKeep' };
      }
    } else if (ch === 'u' && it) {
      if (!this.keep.has(it.id)) this.say('This one is not on your keep list.');
      else {
        this.keep.delete(it.id);
        this.say(COPY.keepRemoved(it.title), 'ok');
        this.refresh();
        this.group = this.verdictOf(it);
        this.cursor[this.group] = Math.max(0, this.list(this.group).indexOf(it));
        return { type: 'saveKeep' };
      }
    } else if (ch === 'o' && it) {
      const path = it.parts[0]?.path;
      if (this.opts.demo || !path) this.say(this.opts.demo ? 'This is the demo, so there is nothing to show in Finder.' : 'This one has no folder to show.');
      else return { type: 'reveal', path };
    } else if (k.name === 'enter') {
      if (!this.chosen().length) this.say(COPY.noSelection, 'warn');
      else {
        this.reviewFrom = 'explore';
        this.screen = 'review';
        this.message = null; // tips from the main screen don't belong here
      }
    } else if (ch === 'r') return { type: 'rescan' };
    else if (ch === '?' || ch === 'h') {
      this.before = 'explore';
      this.screen = 'help';
    } else if (ch === 'm') this.openMap('explore');
    else if (k.name === 'escape') this.screen = 'home';
    else if (ch === 'q') return { type: 'quit' };
  }

  private openMap(from: Screen) {
    this.mapFrom = from;
    this.screen = 'map';
    this.message = null;
    // Start on the biggest thing you can actually clear.
    const sorted = [...(this.report?.items ?? [])].filter((i) => i.bytes > 0).sort((a, b) => b.bytes - a.bytes);
    this.mapCursor = Math.max(0, sorted.findIndex((i) => this.selectable(i)));
  }

  private mapKey(k: Key): Effect | void {
    const list = this.mapList;
    if (k.name !== 'unknown') this.message = this.message && Date.now() - this.message.at < 400 ? this.message : null;
    if (k.name === 'left' || k.name === 'up') this.mapCursor = Math.max(0, this.mapCursor - 1);
    else if (k.name === 'right' || k.name === 'down' || k.name === 'tab') this.mapCursor = Math.min(Math.max(0, list.length - 1), this.mapCursor + 1);
    else if (k.name === 'home') this.mapCursor = 0;
    else if (k.name === 'space') this.toggle(list[this.mapCursor]);
    else if (k.name === 'enter') {
      if (!this.chosen().length) this.say(COPY.noSelection, 'warn');
      else {
        this.reviewFrom = 'map';
        this.screen = 'review';
      }
    } else if (k.ch === 'm' || k.name === 'escape') this.screen = this.mapFrom;
    else if (k.ch === '?' || k.ch === 'h') {
      this.before = 'map';
      this.screen = 'help';
    } else if (k.ch === 'q') return { type: 'quit' };
  }

  /** Called after the runner put things back from the Trash. */
  undoDone(count: number, bytes: number) {
    this.undone = true;
    if (count) this.say(COPY.undone(F.plural(count, 'item', 'items'), F.size(bytes)), 'ok');
    else this.say(COPY.undoNone, 'warn');
  }

  private canUndo(): boolean {
    const res = this.cleanState?.result;
    // Undo needs the saved record of where things went, so without it there is nothing to offer.
    return !!res && !res.dryRun && !this.opts.demo && res.trashed > 0 && !!res.logPath && !this.undone;
  }

  private moveGroup(d: number) {
    const i = VERDICTS.indexOf(this.group);
    this.group = VERDICTS[(i + d + VERDICTS.length) % VERDICTS.length];
  }

  private toggle(it: Item | undefined) {
    if (!it) return;
    if (this.keep.has(it.id)) return this.say(COPY.kept);
    if (!this.selectable(it)) {
      const v = this.verdictOf(it);
      return this.say(v === 'keep' || v === 'system' || v === 'hidden' ? COPY.notSelectable[v] : COPY.notSelectable.none);
    }
    if (this.selected.has(it.id)) this.selected.delete(it.id);
    else {
      this.selected.add(it.id);
      const busy = it.checks.find((c) => c.ok === false);
      if (busy) this.say(COPY.busy(busy.text), 'warn');
    }
  }

  private reviewKey(k: Key): Effect | void {
    if (k.ch === 'y') {
      this.screen = 'clean';
      this.undone = false;
      this.cleanState = { result: null, steps: [], stopping: false, startedAt: Date.now() };
      return { type: 'clean' };
    }
    if (k.name === 'escape' || k.ch === 'n' || k.name === 'backspace' || k.name === 'left') this.screen = this.reviewFrom;
    else if (k.ch === 'q') return { type: 'quit' };
    else if (k.ch === '?') {
      this.before = 'review';
      this.screen = 'help';
    }
  }

  private cleanKey(k: Key): Effect | void {
    const done = !!this.cleanState?.result;
    if (!done) {
      if (k.ch === 'q' || k.name === 'escape') return this.stop();
      return;
    }
    if (k.ch === 'u' && this.canUndo()) return { type: 'undo' };
    if (k.name === 'enter' || k.ch === 'r') return { type: 'rescan' };
    if (k.ch === 'q' || k.name === 'escape') return { type: 'quit' };
  }

  click(hit: string) {
    if (this.screen !== 'explore') return;
    const [kind, value] = hit.split(':');
    if (kind === 'group') this.group = value as Verdict;
    else if (kind === 'item') {
      const i = Number(value);
      if (this.cursor[this.group] === i) this.toggle(this.list(this.group)[i]);
      else this.cursor[this.group] = i;
    }
  }

  wheel(d: number) {
    if (this.screen === 'explore') this.exploreKey({ name: d > 0 ? 'down' : 'up' });
  }

  /* ------------------------------------------------------------ drawing */

  render(cols: number, rows: number, now = Date.now()): Row[] {
    if (cols < MIN_COLS || rows < MIN_ROWS) return this.tooSmall(cols, rows);
    return this.renderScreen(cols - 1, rows, now);
  }

  private renderScreen(W: number, rows: number, now: number): Row[] {
    switch (this.screen) {
      case 'scan':
        return this.renderScan(W, rows, now);
      case 'home':
        return this.renderHome(W, rows, now);
      case 'explore':
        return this.renderExplore(W, rows, now);
      case 'map':
        return this.renderMap(W, rows, now);
      case 'review':
        return this.renderReview(W, rows, now);
      case 'clean':
        return this.renderClean(W, rows, now);
      case 'help':
        return this.renderHelp(W, rows);
      case 'error':
        return this.renderError(W, rows);
    }
  }

  private tooSmall(cols: number, rows: number): Row[] {
    const out: Row[] = [];
    const mid = Math.max(0, Math.floor(rows / 2) - 1);
    for (let y = 0; y < rows; y++) out.push(row([]));
    const lines = [
      [S('Make the window a little bigger', ST.hi)],
      [S(`${APP.name} needs ${MIN_COLS} × ${MIN_ROWS}. This one is ${cols} × ${rows}.`, ST.dim)],
    ];
    lines.forEach((l, i) => {
      const w = rowWidth(l);
      if (mid + i < rows) out[mid + i] = row([pad(Math.max(0, Math.floor((cols - w) / 2))), ...l]);
    });
    return out;
  }

  /** The title line: the name on the left, what is happening on the right. */
  private titleRow(W: number, right: Seg[]): Row {
    const name = this.disk?.name ?? 'Macintosh HD';
    return row([pad(2), ...spread([S(APP.name, ST.bold), pad(3), S(clean(name), ST.dim)], right, W - 4)]);
  }

  private meterRows(W: number, parts: { bytes: number; color: string }[], opts: { reveal?: number; sweep?: number } = {}): Row[] {
    const total = this.disk?.total ?? 1;
    return meter(parts, total, W - 4, opts).map((l) => row([pad(2), ...l]));
  }

  private messageRow(W: number, now: number): Row {
    const m = this.message;
    if (!m || now - m.at > 6000) return row([]);
    const color = m.tone === 'ok' ? C.safe : m.tone === 'warn' ? C.ask : C.text;
    return row([pad(2), S('› ', { fg: color }), S(truncate(m.text, W - 6), { fg: color })]);
  }

  private footer(W: number, left: Seg[], right: Seg[] = []): Row {
    return row([pad(2), ...spread(left, right, W - 4)]);
  }

  private frame(rows: number, top: Row[], body: Row[], bottom: Row[]): Row[] {
    const out: Row[] = [...top];
    const space = rows - top.length - bottom.length;
    for (let i = 0; i < space; i++) out.push(body[i] ?? row([]));
    out.push(...bottom);
    return out.slice(0, rows);
  }

  /* ---------- scan */

  private renderScan(W: number, rows: number, now: number): Row[] {
    const p = this.progress;
    const right: Seg[] = this.phase === 'done'
      ? [S('done', ST.dim)]
      : [S(spin(now) + ' ', ST.dim), S(this.phase === 'checks' ? 'checking' : this.phase === 'disk' ? 'reading the disk' : 'measuring  ', ST.dim), S(this.phase === 'measure' && p ? truncateMiddle(clean(tildeOf(p.current)), 56) : '', ST.faint)];
    const measured = p?.bytes ?? 0;
    const d = this.disk;
    const cellsW = W - 4;
    const head = d ? Math.round((Math.min(measured, d.used) / d.total) * cellsW) : 0;
    const span = Math.max(1, cellsW - head);
    const sweep = this.phase === 'measure' ? head + Math.floor(now / 28) % span : undefined;
    const top: Row[] = [
      this.titleRow(W, right),
      row([]),
      ...this.bigLine(W, rows, measured, C.hi, this.phase === 'done' ? COPY.scan.done : COPY.scan.head, d ? [S(COPY.scan.of(F.size(d.used), clean(d.name)), ST.dim)] : [S('Reading the disk…', ST.dim)]),
      row([]),
      ...this.meterRows(W, [{ bytes: Math.min(measured, d?.used ?? 0), color: C.measuring }], { sweep }),
      row([]),
    ];

    const pct = d && d.dataUsed ? Math.min(99, Math.floor((measured / d.dataUsed) * 100)) : 0;
    const order: Phase[] = ['disk', 'measure', 'checks', 'done'];
    const at = order.indexOf(this.phase);
    const step = (i: number, label: string, detail: string): Row => {
      const done = at > i;
      const running = at === i;
      const icon = done ? S('✓', ST.safe) : running ? S(spin(now), ST.hi) : S('○', ST.faint);
      return row([icon, pad(2), S(padEnd(label, 33), done ? ST.text : running ? ST.bold : ST.faint), S(detail, ST.dim)]);
    };
    const elapsed = (this.measureDone || now) - this.scanStart;
    const left: Row[] = [
      row([S('steps', ST.dim)]),
      row([]),
      step(0, COPY.steps.disk, d ? `${F.size(d.total)} · ${F.size(d.free)} free` : ''),
      step(1, COPY.steps.measure, at > 1 ? `${F.count(p?.folders ?? 0)} folders in ${F.duration(elapsed)}` : at === 1 ? `${pct}% · ${F.count(p?.folders ?? 0)} folders` : ''),
      step(2, COPY.steps.checks, at === 2 ? truncate(this.stepLabel.toLowerCase(), 27) : ''),
      step(3, COPY.steps.sort, ''),
      row([]),
      row([]),
      row([S('while you wait', ST.dim)]),
      row([]),
      ...COPY.scanNote.map((l) => row([S(l, ST.faint)])),
    ];
    const big = this.biggest.slice(0, 10);
    const max = big[0]?.bytes ?? 1;
    const right2: Row[] = [row([S('largest folders so far', ST.dim)]), row([])];
    for (const b of big) right2.push(row([S(fit(clean(tildeOf(b.path)), 28), ST.text), S(padStart(F.size(b.bytes), 9), ST.text), pad(2), ...lineBar(b.bytes / max, 10, C.measuring)]));
    if (!big.length) right2.push(row([S('…', ST.faint)]));

    const body: Row[] = [];
    const wide = W >= 100;
    if (wide) {
      const lw = 64;
      for (let i = 0; i < Math.max(left.length, right2.length); i++) body.push(row([pad(2), ...fitRow(left[i] ?? [], lw), pad(2), ...(right2[i] ?? [])]));
    } else {
      for (const l of left) body.push(row([pad(2), ...l]));
      body.push(row([]));
      for (const r of right2) body.push(row([pad(2), ...r]));
    }
    const bottom = [row([]), this.footer(W, [S(COPY.scanFooter, ST.dim)], keys([['q', 'quit']]))];
    return this.frame(rows, top, body, bottom);
  }

  /* ---------- explore */

  private headerRight(): Seg[] {
    const r = this.report;
    if (!r) return [];
    if (this.opts.demo) return [S('demo · nothing here is real', ST.ask)];
    if (this.opts.dryRun) return [S('dry run · nothing will be removed', ST.ask)];
    return [S(`${F.count(r.folders)} folders in ${F.duration(r.elapsedMs)}`, ST.dim)];
  }

  /**
   * The meter on the main screen tells one story: what you can't touch, what
   * you could clear, and the free space. What is selected sits right next to
   * the free space, in bright green, so you can see it join the free space.
   */
  private exploreParts(): { parts: { bytes: number; color: string }[]; toFree: number } {
    const chosen = this.chosen();
    const sel = new Map<Verdict, number>();
    for (const it of chosen) sel.set(this.verdictOf(it), (sel.get(this.verdictOf(it)) ?? 0) + it.bytes);
    const order: Verdict[] = ['system', 'keep', 'hidden', 'ask', 'safe'];
    const parts = order.map((v) => ({ bytes: Math.max(0, this.total(v) - (sel.get(v) ?? 0)), color: v === 'safe' ? C.safeDim : VERDICT[v].color }));
    const toFree = chosen.reduce((a, i) => a + i.bytes, 0);
    parts.push({ bytes: toFree, color: C.safe });
    return { parts, toFree };
  }

  /** The headline: free space now, and after clearing what is selected. */
  private heroRow(W: number, toFree: number): Row {
    const d = this.disk;
    if (!d) return row([pad(2), S('Reading the disk…', ST.dim)]);
    const left: Seg[] = [S(F.size(d.free), { fg: C.hi, bold: true }), S(` free of ${F.size(d.total)}`, ST.dim)];
    const right: Seg[] = toFree > 0
      ? [S(COPY.afterClearing, ST.dim), S(`${F.size(d.free + toFree)} free`, { fg: C.safe, bold: true })]
      : [S(COPY.selectHint, ST.faint)];
    return row([pad(2), ...spread(left, right, W - 4)]);
  }

  /** A big number with a sentence beside it. Small windows get it on one line. */
  private bigLine(W: number, rows: number, bytes: number, color: string, head: string, sub: Seg[]): Row[] {
    const [num, unit] = F.size(bytes).split(' ');
    const strong = { fg: color, bold: true };
    if (rows < 30 || W < 90) return [row([pad(2), S(F.size(bytes), strong), S(' ' + head, ST.hi)]), row([pad(2), ...sub])];
    const big = bigText(num);
    return [
      row([pad(2), S(big[0], strong)]),
      row([pad(2), S(big[1], strong), pad(2), S(unit, strong), S(' ' + head, ST.hi)]),
      row([pad(2), S(big[2], strong), pad(2), ...sub]),
    ];
  }

  /** How much of what the last clean deleted has grown back since. Caches refill; that is expected. */
  private cameBack(): { bytes: number; since: number } | null {
    const last = this.opts.history[0];
    if (!last || !this.report) return null;
    const paths = new Set(last.steps.filter((s) => s.status === 'done' && s.action !== 'moved to the Trash').flatMap((s) => s.paths));
    let bytes = 0;
    for (const it of this.report.items) for (const p of it.parts) if (paths.has(p.path)) bytes += p.bytes;
    return bytes > 50e6 ? { bytes, since: last.at } : null;
  }

  /** The fill color of an item's box on the map: bright when selected to clear, quiet otherwise. */
  private mapFill(it: Item): string {
    const v = this.verdictOf(it);
    if (this.selected.has(it.id)) return v === 'ask' ? '#6a5320' : '#2a6247';
    return { safe: '#1f3f31', ask: '#4a3b1d', keep: '#24344a', system: '#2d2d35', hidden: '#30294a' }[v];
  }

  /**
   * The map: the whole disk as boxes, each sized by the space it takes and
   * colored by its group. Things too small to read share one box. Free space
   * is a box too. Move with the arrows, select with space.
   */
  private renderMap(W: number, rows: number, now: number): Row[] {
    const d = this.disk!;
    const r = this.report!;
    const legend: Seg[] = [];
    ([[C.safe, 'to clear'], [C.safeDim, 'safe'], [C.ask, 'your call'], [C.keep, 'keep'], [C.system, 'macOS'], [C.hidden, 'hidden']] as [string, string][]).forEach(([c, t], i) => {
      if (i) legend.push(pad(2));
      legend.push(S('■ ', { fg: c }), S(t, ST.dim));
    });
    const top: Row[] = [this.titleRow(W, W >= 100 ? legend : [S(COPY.map.title, ST.dim)]), row([])];
    const MW = W - 4;
    const MH = Math.max(4, rows - top.length - 5);
    const all = [...r.items].filter((i) => i.bytes > 0).sort((a, b) => b.bytes - a.bytes);
    const total = all.reduce((a, i) => a + i.bytes, 0) + d.free;
    const minBytes = (total * 12) / (MW * MH);
    const big = all.filter((i) => i.bytes >= minBytes).slice(0, 90);
    const small = all.slice(big.length);
    const values = [...big.map((i) => i.bytes), small.reduce((a, i) => a + i.bytes, 0), d.free];
    this.mapList = big;
    this.mapCursor = Math.max(0, Math.min(this.mapCursor, big.length - 1));

    const grid = new Grid(MW, MH);
    for (const b of treemap(values, MW, MH)) {
      const isSmall = b.index === big.length;
      const isFree = b.index === big.length + 1;
      const it = big[b.index];
      const isCur = !!it && b.index === this.mapCursor;
      let fill = isFree ? '#1c1d24' : isSmall ? '#26262d' : shade(this.mapFill(it), b.index % 2 ? 0.04 : -0.04);
      if (isCur) fill = shade(fill, 0.24);
      // A one-cell gutter on the right and bottom keeps neighbours apart.
      const gw = b.w > 2 ? b.w - 1 : b.w;
      const gh = b.h > 2 ? b.h - 1 : b.h;
      grid.fill(b.x, b.y, gw, gh, { bg: fill });
      if (gw < 7) continue; // too narrow to read; the line under the map names the current box
      const title = isFree ? COPY.map.free : isSmall ? COPY.map.small(small.length) : clean(it.title);
      const size = F.size(values[b.index]);
      const tst = isFree ? ST.dim : { fg: isCur ? '#ffffff' : '#e8e8ec', bold: isCur };
      const sst = isFree ? ST.faint : { fg: isCur ? '#ececf0' : '#a9a9b3' };
      const t = truncate(title, gw - 2);
      grid.text(b.x + 1, b.y, t, tst, gw - 2);
      if (gh >= 2 && size.length <= gw - 2) grid.text(b.x + 1, b.y + 1, size, sst, gw - 2);
      else if (t.length + size.length + 2 <= gw - 2) grid.text(b.x + 2 + t.length, b.y, size, sst, size.length);
    }
    const body = grid.rows().map((line) => row([pad(2), ...line]));

    const it = big[this.mapCursor];
    const info: Seg[] = [];
    if (it) {
      const v = this.verdictOf(it);
      info.push(S('› ', ST.bold), S(clean(it.title), { fg: C.hi, bold: true }), S(`  ${F.size(it.bytes)}`, ST.hi), S(`   ${VERDICT[v].name}`, { fg: VERDICT[v].color }));
      if (this.selected.has(it.id)) info.push(S(' · selected', ST.dim));
      if (it.why) info.push(S(`   ${clean(it.why)}`, ST.dim));
    }
    const chosen = this.chosen();
    const sel = chosen.length
      ? [S('enter', { fg: C.safe, bold: true }), S(' review ', ST.dim), S(`${F.plural(chosen.length, 'item', 'items')} · ${F.size(chosen.reduce((a, i) => a + i.bytes, 0))}`, ST.hi)]
      : [S(COPY.ctaNone, ST.faint)];
    const bottom = [row([pad(2), ...fitRow(info, W - 4)]), this.messageRow(W, now), row([]), this.footer(W, keys([['←→', 'move'], ['space', 'select'], ['esc', 'back'], ['?', 'help']]), sel)];
    return this.frame(rows, top, body, bottom);
  }

  /** Two bars on the finish screen: the disk before clearing, and after. */
  private beforeAfter(W: number, freed: number): Row[] {
    const d = this.disk!;
    const labelW = 8;
    const sizeW = 20;
    const w = Math.max(10, W - 4 - labelW - sizeW - 2);
    const bar = (used: number) => meter([{ bytes: used, color: C.measuring }], d.total, w, { height: 1 })[0];
    const used = d.total - d.free;
    return [
      row([pad(2), S(padEnd('before', labelW), ST.dim), ...bar(used), pad(2), S(padStart(`${F.size(d.free)} free`, sizeW), ST.dim)]),
      row([pad(2), S(padEnd('after', labelW), ST.dim), ...bar(Math.max(0, used - freed)), pad(2), S(padStart(`${F.size(d.free + freed)} free`, sizeW), { fg: C.safe, bold: true })]),
    ];
  }

  /** Items grouped by kind, biggest first. */
  private byKind(items: Item[]): { kind: Kind; list: Item[]; bytes: number }[] {
    const m = new Map<Kind, Item[]>();
    for (const it of items) {
      const k = kindOf(it.ruleId);
      m.set(k, [...(m.get(k) ?? []), it]);
    }
    return [...m.entries()]
      .map(([kind, list]) => ({ kind, list: list.sort((a, b) => b.bytes - a.bytes), bytes: list.reduce((a, i) => a + i.bytes, 0) }))
      .sort((a, b) => b.bytes - a.bytes);
  }

  /**
   * The answer screen, shown right after the scan: how much can be cleared
   * safely, what it is in a few plain lines, what is left for you, and one key.
   * Everything else is one key away (e).
   */
  private renderHome(W: number, rows: number, now: number): Row[] {
    const d = this.disk!;
    const H = COPY.home;
    const chosen = this.chosen();
    const toFree = chosen.reduce((a, i) => a + i.bytes, 0);
    const reveal = Math.min(1, (now - this.revealAt) / 700);
    const compact = rows < 30;
    const CW = W - 4;
    const dry = this.opts.dryRun || this.opts.demo;
    const allSafe = chosen.every((i) => this.verdictOf(i) === 'safe');
    const trashBytes = chosen.filter((i) => i.action.type === 'trash').reduce((a, i) => a + i.bytes, 0);

    const top: Row[] = [this.titleRow(W, this.headerRight()), row([])];
    if (toFree > 0) top.push(...this.bigLine(W, rows, toFree, C.safe, allSafe ? H.safeHead : H.mixedHead, [S(H.from(F.size(d.free), F.size(d.free + toFree)), ST.dim)]));
    else top.push(row([pad(2), S(H.noneHead, { fg: C.hi, bold: true })]), row([pad(2), S(H.noneSub, ST.dim)]));
    const { parts } = this.exploreParts();
    top.push(...(compact ? [] : [row([])]), ...this.diskMeter(W, parts, toFree, reveal, compact ? 1 : 2), row([]));

    const body: Row[] = [];
    const kinds = this.byKind(chosen);
    // How much room is left decides how much detail each kind gets.
    const spare = rows - top.length - 3 - (kinds.length + 2) - 5;
    const detailed = spare >= kinds.length + 4;
    if (kinds.length) {
      body.push(row([pad(2), ...spread([S(H.what, ST.dim)], [S(trashBytes ? H.someTrash(F.size(trashBytes)) : H.allBack, ST.dim)], CW)]));
      const nameW = Math.min(32, Math.max(...kinds.map((k) => KINDS[k.kind].length)) + 2);
      const barW = Math.max(8, Math.min(28, Math.round(CW * 0.18)));
      const exW = CW - 2 - nameW - 9 - 2 - barW - 3;
      const max = kinds[0].bytes || 1;
      for (const k of kinds) {
        const names = k.list.slice(0, 3).map((i) => clean(i.title));
        const more = k.list.length - names.length;
        const ex = names.join(', ') + (more > 0 ? ` and ${more} more` : '');
        body.push(row([pad(2), S('● ', { fg: C.safe }), S(fit(KINDS[k.kind], nameW), ST.text), S(padStart(F.size(k.bytes), 9), ST.hi), pad(2), ...lineBar(k.bytes / max, barW, C.safe), ...(detailed || exW < 18 ? [] : [pad(3), S(truncate(ex, exW), ST.dim)])]));
        if (detailed) {
          // A second line with the biggest items and their sizes.
          const parts: Seg[] = [];
          let w = 4;
          let shownN = 0;
          for (const it of k.list) {
            const t = `${clean(it.title)} ${F.size(it.bytes)}`;
            if (w + t.length + 8 > CW - 12) break;
            if (shownN) parts.push(S('  ·  ', ST.faint));
            parts.push(S(clean(it.title) + ' ', ST.dim), S(F.size(it.bytes), ST.faint));
            w += t.length + 5;
            shownN++;
          }
          if (k.list.length > shownN) parts.push(S(`${shownN ? '  ·  ' : ''}${k.list.length - shownN} more`, ST.faint));
          body.push(row([pad(6), ...parts]));
        }
      }
      const back = this.cameBack();
      if (back) body.push(row([pad(2), S('↻ ', { fg: C.safe }), S(truncate(COPY.cameBack(F.size(back.bytes), F.shortDate(back.since)), CW - 2), ST.dim)]));
      body.push(row([]));
    }

    const left: Seg[][] = [];
    const ask = this.list('ask').filter((i) => !this.selected.has(i.id));
    const askBytes = ask.reduce((a, i) => a + i.bytes, 0);
    if (askBytes > 0) left.push([S('◐ ', { fg: C.ask }), S(H.yourCall(F.size(askBytes), ask.slice(0, 2).map((i) => `${clean(i.title)} (${F.size(i.bytes)})`).join(' and ')), ST.text)]);
    const busy = this.list('safe').filter((i) => i.busy && !this.selected.has(i.id));
    if (busy.length) left.push([S('○ ', ST.dim), S(`${F.plural(busy.length, 'project', 'projects')} ${busy.length === 1 ? 'is' : 'are'} in use right now, so ${busy.length === 1 ? 'it was' : 'they were'} left out.`, ST.text)]);
    const hidden = this.total('hidden');
    if (hidden > 0) left.push([S('◇ ', { fg: C.hidden }), S(this.report?.fullDiskAccess ? H.hiddenFda(F.size(hidden)) : H.hidden(F.size(hidden)), ST.dim)]);
    if (left.length) {
      body.push(row([pad(2), S(H.left, ST.dim)]));
      // Long lines wrap onto a second line instead of being cut off.
      for (const [sym, text] of left) {
        wrap(text.t, CW - 2).slice(0, 2).forEach((l, i) => body.push(row([pad(2), i ? pad(2) : sym, S(l, text.s)])));
      }
    }

    const green = { fg: C.safe, bold: true };
    const cta: Seg[] = toFree > 0 ? [S('enter', green), S(dry ? H.ctaDry(F.size(toFree)) : H.cta(F.size(toFree)), ST.text), pad(4)] : [];
    const footLeft = [...cta, ...keys([['e', 'see everything'], ['m', 'map'], ['?', 'help'], ['q', 'quit']])];
    const bottom = [this.messageRow(W, now), row([]), this.footer(W, footLeft, W >= 110 ? [S(H.promise, ST.faint)] : [])];
    // On tall windows, give the sections more air instead of leaving it all at the bottom.
    const free = rows - top.length - body.length - bottom.length;
    if (free > 6) {
      const gap = Math.min(2, Math.floor(free / 6));
      const air = () => Array.from({ length: gap }, () => row([]));
      top.splice(2, 0, ...air());
      top.splice(top.length - 1, 0, ...air());
      const at = body.findIndex((r) => r.length === 0);
      if (at > 0) body.splice(at, 0, ...air());
    }
    return this.frame(rows, top, body, bottom);
  }

  /** The meter plus one line of labels: used, what you would clear (the last part), and free. */
  private diskMeter(W: number, parts: { bytes: number; color: string }[], toFree: number, reveal = 1, height = 2): Row[] {
    const d = this.disk;
    if (!d) return [];
    const w = W - 4;
    const total = parts.reduce((a, p) => a + p.bytes, 0) + d.free;
    const out = meter(parts, total, w, { reveal, height }).map((l) => row([pad(2), ...l]));
    if (reveal < 1) return [...out, row([])];
    const { starts } = meterStarts(parts, total, w);
    const want: { x: number; text: string; style: Style }[] = [];
    const clearAt = starts[parts.length - 1];
    if (toFree > 0 && clearAt !== null) {
      const text = `${F.size(toFree)} to clear`;
      want.push({ x: Math.max(0, Math.min(clearAt, w - text.length)), text, style: { fg: C.safe, bold: true } });
    }
    const freeText = `${F.size(d.free)} free`;
    want.push({ x: Math.max(0, w - freeText.length), text: freeText, style: ST.dim });
    want.push({ x: 0, text: `${F.size(d.total - d.free)} used`, style: ST.dim });
    const placed: typeof want = [];
    for (const l of want) {
      if (placed.every((p) => l.x + l.text.length + 2 <= p.x || p.x + p.text.length + 2 <= l.x)) placed.push(l);
    }
    placed.sort((a, b) => a.x - b.x);
    const segs: Seg[] = [pad(2)];
    let x = 0;
    for (const l of placed) {
      segs.push(pad(l.x - x), S(l.text, l.style));
      x = l.x + l.text.length;
    }
    return [...out, row(segs)];
  }

  private renderExplore(W: number, rows: number, now: number): Row[] {
    const reveal = Math.min(1, (now - this.revealAt) / 700);
    const { parts, toFree } = this.exploreParts();
    const compact = rows < 30;
    const top: Row[] = [this.titleRow(W, this.headerRight()), row([]), this.heroRow(W, toFree), ...(compact ? [] : [row([])]), ...this.diskMeter(W, parts, toFree, reveal, compact ? 1 : 2), row([])];
    const wide = W >= 100;
    const bottomN = 3;
    const bodyH = rows - top.length - bottomN;
    let body: Row[];
    if (wide) {
      const LW = W >= 160 ? 36 : 30;
      const RW = W - 4 - LW - 3;
      const left = this.leftPane(bodyH);
      const right = this.rightPane(RW, bodyH);
      body = [];
      for (let i = 0; i < bodyH; i++) {
        const l = left[i] ?? row([]);
        const r = right[i] ?? row([]);
        const line = row([pad(2), ...fitRow(l, LW), pad(3), ...r]);
        line.hit = r.hit ?? l.hit;
        body.push(line);
      }
    } else {
      const RW = W - 4;
      const tabs = this.tabsRow();
      const right = this.rightPane(RW, bodyH - 2);
      body = [row([pad(2), ...tabs]), row([]), ...right.map((r) => {
        const line = row([pad(2), ...r]);
        line.hit = r.hit;
        return line;
      })];
    }
    const chosen = this.chosen();
    const chosenBytes = chosen.reduce((a, i) => a + i.bytes, 0);
    const sel = chosen.length
      ? [S('enter', { fg: C.safe, bold: true }), S(' review ', ST.dim), S(`${F.plural(chosen.length, 'item', 'items')} · ${F.size(chosenBytes)}`, ST.hi)]
      : [S(COPY.ctaNone, ST.faint)];
    const hints: [string, string][] = wide
      ? [['↑↓', 'move'], ['←→', 'group'], ['space', 'select'], ['k', 'keep'], ['m', 'map'], ['esc', 'back'], ['?', 'help'], ['q', 'quit']]
      : [['↑↓←→', 'move'], ['space', 'select'], ['esc', 'back']];
    const bottom = [this.messageRow(W, now), row([]), this.footer(W, keys(hints), sel)];
    return this.frame(rows, top, body, bottom);
  }

  private leftPane(height = 0): Row[] {
    const out: Row[] = [row([S('groups', ST.dim)]), row([])];
    for (const v of VERDICTS) {
      const on = v === this.group;
      const info = VERDICT[v];
      out.push(row([S(on ? '›' : ' ', ST.bold), pad(1), S(info.sym, { fg: info.color }), pad(1), S(padEnd(info.name, 15), on ? ST.bold : ST.text), S(padStart(F.size(this.total(v)), 9), on ? ST.hi : ST.dim)], `group:${v}`));
    }
    if (this.keep.size) {
      out.push(row([]), row([]), row([S('keep list', ST.dim)]));
      out.push(row([S(F.plural(this.keep.size, 'item', 'items'), ST.text), S(', shown under Keep', ST.dim)]));
    }
    const last = this.opts.history[0];
    if (last) {
      out.push(row([]), row([S('last clean', ST.dim)]));
      out.push(row([S(F.shortDate(last.at), ST.text), S(` · freed ${F.size(last.freed)}`, ST.dim)]));
    }
    // At the bottom: what happens when you clear, because trust is the point.
    const how = COPY.howClearing.map((t, i) => (i ? row([S('✓ ', ST.safe), S(t, ST.dim)]) : row([S(t, ST.dim)])));
    if (height && out.length + how.length + 3 <= height) {
      while (out.length < height - how.length - 1) out.push(row([]));
      out.push(...how);
    }
    return out;
  }

  private tabsRow(): Seg[] {
    const out: Seg[] = [];
    VERDICTS.forEach((v, i) => {
      const on = v === this.group;
      const info = VERDICT[v];
      if (i) out.push(pad(2));
      out.push(S(info.sym, { fg: info.color }), pad(1), S(info.short, on ? { fg: C.hi, bold: true, underline: true } : ST.dim), pad(1), S(F.gbNumber(this.total(v)), on ? ST.hi : ST.dim));
    });
    return out;
  }

  private mark(it: Item): Seg {
    if (this.keep.has(it.id)) return S('◆', ST.keep);
    if (!this.selectable(it)) return S('·', ST.faint);
    return this.selected.has(it.id) ? S('■', { fg: VERDICT[this.verdictOf(it)].color }) : S('□', ST.faint);
  }

  private rightPane(RW: number, height: number): Row[] {
    const v = this.group;
    const info = VERDICT[v];
    const list = this.list(v);
    const total = this.total(v);
    const diskTotal = this.disk?.total ?? 1;
    const out: Row[] = [
      row(spread([S(info.name, { fg: info.color, bold: true })], [S(F.size(total), ST.hi), S(`   ${F.percent(total, diskTotal)} of disk`, ST.dim)], RW)),
      row([S(truncate(this.groupDesc(v), RW), ST.dim)]),
      row([]),
    ];
    if (!list.length) {
      out.push(row([S(info.empty, ST.faint)]));
      return out;
    }

    const cur = Math.min(this.cursor[v], list.length - 1);
    // With room, the details sit in a panel under the list, so the rows never jump as you move.
    const panel = height >= 22;
    const PANEL_H = 9; // a blank line, a rule, and up to 7 lines of details
    const detail = this.detail(list[cur], RW, panel);
    const inline = panel ? 0 : detail.length;
    const avail = height - out.length - 1 - (panel ? PANEL_H : 0);
    let topIdx = Math.min(this.scroll[v], cur);
    const linesFrom = (from: number) => cur - from + 1 + inline;
    while (topIdx < cur && linesFrom(topIdx) > avail - 1) topIdx++;
    this.scroll[v] = topIdx;

    const above = topIdx;
    const selHere = list.filter((it) => this.selected.has(it.id)).length;
    {
      const c = this.listCols(RW);
      const leftText = `${F.plural(list.length, 'item', 'items')}${selHere ? ` · ${selHere} selected` : ''}${above ? `   ↑ ${above} above` : ''}`;
      const after = (c.barW ? c.barW + 2 : 0) + 2 + c.noteW + 2 + c.ageW;
      const label = after >= 11 ? 'last used' : 'used';
      out.push(row([S(fit(leftText, 4 + c.titleW), ST.dim), S(padStart('size', c.sizeW), ST.dim), pad(after - label.length), S(label, ST.dim)]));
    }

    const max = list[0].bytes || 1;
    let used = 0;
    let i = topIdx;
    for (; i < list.length; i++) {
      const it = list[i];
      const need = 1 + (i === cur ? inline : 0);
      if (used + need > avail - (i < list.length - 1 ? 1 : 0) && i > cur) break;
      out.push(this.itemRow(it, i === cur, RW, max, i));
      if (i === cur && !panel) out.push(...detail);
      used += need;
    }
    if (i < list.length) out.push(row([S(`  ↓ ${list.length - i} more`, ST.faint)]));
    if (panel) {
      while (out.length < height - PANEL_H) out.push(row([]));
      out.push(row([]), row([S('─'.repeat(RW), { fg: C.track })]), ...detail.slice(0, PANEL_H - 2));
    }
    return out;
  }

  private groupDesc(v: Verdict): string {
    if (v === 'hidden' && this.report?.fullDiskAccess) return 'System files and data apps keep outside your home folder.';
    return VERDICT[v].desc;
  }

  /** Column widths for the list. Extra width goes to the bars first, then to the names. */
  private listCols(RW: number) {
    // Order: name, size, bar, kind, last used. The size sits right next to the name,
    // and the bar takes the spare width, so wide windows fill up with something useful.
    const sizeW = 9;
    const ageW = 5;
    let noteW = RW >= 120 ? Math.min(30, Math.round(RW * 0.2)) : RW >= 72 ? 22 : RW >= 60 ? 14 : 0;
    const fixed = () => 4 + sizeW + 2 + noteW + 2 + ageW + 1;
    if (RW < 60) return { sizeW, ageW, noteW, barW: 0, titleW: RW - fixed() };
    const titleW = Math.min(34, RW - fixed() - 12);
    let barW = RW - fixed() - titleW - 2;
    if (barW > 56) {
      noteW += barW - 56;
      barW = 56;
    }
    return { sizeW, ageW, noteW, barW, titleW };
  }

  private itemRow(it: Item, isCur: boolean, RW: number, max: number, index: number): Row {
    const v = this.verdictOf(it);
    const color = VERDICT[v].color;
    const { noteW, barW, sizeW, ageW, titleW } = this.listCols(RW);
    const kept = this.keep.has(it.id);
    const segs: Seg[] = [
      S(isCur ? '›' : ' ', ST.bold),
      pad(1),
      this.mark(it),
      pad(1),
      S(fit(clean(it.title), titleW), isCur ? ST.bold : kept ? ST.dim : ST.text),
      S(padStart(F.size(it.bytes), sizeW), isCur ? { fg: C.hi, bold: true } : ST.text),
    ];
    if (barW) segs.push(pad(2), ...lineBar(it.bytes / max, barW, kept ? C.keep : color));
    segs.push(pad(2), S(fit(it.busy ? COPY.busyNote : clean(it.note), noteW), it.busy ? { fg: C.ask } : ST.faint));
    segs.push(pad(2), S(padStart(F.ageShort(it.lastUsed), ageW), ST.dim));
    const r = isCur ? withBg(fitRow(segs, RW), C.selBg) : segs;
    return row(r, `item:${index}`);
  }

  private detail(it: Item | undefined, RW: number, panel = false): Row[] {
    if (!it) return [];
    const v = this.verdictOf(it);
    const n = panel ? 0 : 4;
    const W2 = RW - n;
    const out: Row[] = [];
    const ind = pad(n);
    const showWhere = v !== 'hidden' && v !== 'system';
    if (panel) {
      const size = F.size(it.bytes);
      const title = truncate(clean(it.title), Math.max(10, W2 - size.length - 4));
      const whereW = W2 - title.length - size.length - 6;
      const left: Seg[] = [S(title, { fg: C.hi, bold: true })];
      if (showWhere && whereW > 8) left.push(pad(3), S(truncateMiddle(clean(it.where), whereW), ST.faint));
      out.push(row(spread(left, [S(size, ST.hi)], W2)));
    } else if (showWhere) out.push(row([ind, S(truncateMiddle(clean(it.where), W2), ST.faint)]));
    for (const l of wrap(`${it.why} ${it.back}`, W2).slice(0, 2)) out.push(row([ind, S(l, panel ? ST.text : ST.dim)]));
    if (it.inside?.length && v !== 'hidden') {
      const parts = it.inside.map((x) => `${clean(x.name)} ${F.size(x.bytes)}`).join('  ·  ');
      out.push(row([ind, S('inside  ', ST.faint), S(truncate(parts, W2 - 8), ST.dim)]));
    } else if (v === 'hidden' && it.inside?.length) {
      out.push(row([ind, S('like  ', ST.faint), S(truncate(it.inside.map((x) => x.name).join('  ·  '), W2 - 6), ST.dim)]));
    }
    if (it.checks.length) {
      let line: Seg[] = [ind];
      let w = n;
      for (const c of it.checks) {
        const icon = c.ok === true ? S('✓ ', ST.safe) : c.ok === false ? S('✗ ', ST.bad) : S('• ', ST.dim);
        const text = S(clean(c.text), c.ok === false ? ST.text : ST.dim);
        const cw = 2 + c.text.length + 3;
        if (w + cw > RW && line.length > 1) {
          out.push(row(line));
          line = [ind];
          w = n;
        }
        line.push(icon, text, pad(3));
        w += cw;
      }
      if (line.length > 1) out.push(row(line));
    }
    const kept = this.keep.has(it.id);
    if (kept) out.push(row([ind, S('◆ ', ST.keep), S('on your keep list   ', ST.dim), S('u', ST.hi), S(' take it off', ST.dim)]));
    else if (v === 'ask' && it.question && !this.selected.has(it.id)) {
      const q = it.question;
      out.push(row([ind, S(q.text, ST.hi), pad(3), S('space', ST.hi), S(' ' + q.select, ST.dim), pad(3), S('k', ST.hi), S(' ' + q.keep, ST.dim)]));
    } else if (v === 'hidden' && this.report && !this.report.fullDiskAccess) {
      out.push(row([ind, S('a', ST.hi), S(' open the Full Disk Access setting, then ', ST.dim), S('r', ST.hi), S(' to scan again', ST.dim)]));
    } else if (v === 'keep' && it.parts[0] && !this.opts.demo) {
      out.push(row([ind, S('o', ST.hi), S(' show in Finder', ST.dim)]));
    }
    return out;
  }

  /* ---------- review */

  private renderReview(W: number, rows: number, now: number): Row[] {
    const chosen = this.chosen();
    const bytes = chosen.reduce((a, i) => a + i.bytes, 0);
    const d = this.disk!;
    const right = this.opts.dryRun || this.opts.demo ? [S('dry run · nothing will be removed', ST.ask)] : [S('review', ST.dim)];
    const top: Row[] = [
      this.titleRow(W, right),
      row([]),
      this.heroRow(W, bytes),
      ...(rows < 30 ? [] : [row([])]),
      ...this.diskMeter(W, [{ bytes: Math.max(0, d.used - bytes), color: C.measuring }, { bytes, color: C.safe }], bytes, 1, rows < 30 ? 1 : 2),
      row([]),
    ];
    const CW = W - 4;
    const body: Row[] = [];
    const head = this.opts.dryRun || this.opts.demo
      ? `Show what clearing ${F.plural(chosen.length, 'item', 'items')} would do? Nothing will be removed.`
      : `Clear ${F.plural(chosen.length, 'item', 'items')} and free about ${F.size(bytes)}?`;
    body.push(row([pad(2), S(head, ST.bold)]), row([]));

    const groups: [keyof typeof COPY.sections, Item[]][] = [
      ['delete', chosen.filter((i) => i.action.type === 'delete')],
      ['command', chosen.filter((i) => i.action.type === 'command')],
      ['trash', chosen.filter((i) => i.action.type === 'trash')],
    ];
    const avail = rows - top.length - 3 - body.length - 4;
    const shown = groups.filter(([, list]) => list.length);
    // Every section always shows its header; items share the lines that are left.
    const room = avail - shown.length * 2 + 1;
    const quota = shown.map(([, list]) => list.length);
    while (quota.reduce((a, q) => a + q, 0) + quota.filter((q, i) => q < shown[i][1].length).length > room) {
      const big = quota.indexOf(Math.max(...quota));
      if (quota[big] <= 1) break;
      quota[big]--;
    }
    shown.forEach(([kind, list], gi) => {
      if (gi) body.push(row([]));
      const howW = CW >= 100 ? Math.min(44, CW - 100 + 30) : CW >= 88 ? 24 : 0;
      const noteW = CW >= 140 ? 30 : CW >= 88 ? 25 : 0;
      const titleW = Math.min(48, CW - 2 - 1 - 2 - 1 - noteW - 9 - (howW ? howW + 3 : 0));
      const sizeEnd = 2 + 1 + 2 + titleW + 1 + noteW + 9;
      body.push(row([pad(2), ...spread([S(COPY.sections[kind], ST.dim)], [S(F.size(list.reduce((a, i) => a + i.bytes, 0)), ST.dim)], sizeEnd - 2)]));
      for (const it of list.slice(0, quota[gi])) {
        const how = it.action.type === 'command' ? it.action.label : '';
        const segs = [pad(2), S('■', { fg: VERDICT[this.verdictOf(it)].color }), pad(2), S(fit(clean(it.title), titleW), ST.text), pad(1), S(fit(it.busy ? COPY.busyNote : clean(it.note), noteW), it.busy ? { fg: C.ask } : ST.faint), S(padStart(F.size(it.bytes), 9), ST.text)];
        if (howW) segs.push(pad(3), S(truncate(how, howW), ST.dim));
        body.push(row(segs));
      }
      const rest = list.slice(quota[gi]);
      if (rest.length) body.push(row([pad(5), S(`+ ${rest.length} more · ${F.size(rest.reduce((a, i) => a + i.bytes, 0))}`, ST.faint)]));
    });
    body.push(row([]));
    for (const l of COPY.reviewNote) body.push(row([pad(2), S(truncate(l, CW), ST.dim)]));

    const go = this.opts.dryRun || this.opts.demo ? 'start the dry run' : 'clear now';
    const bottom = [this.messageRow(W, now), row([]), this.footer(W, keys([['y', go], ['esc', 'go back']]), [S(F.size(bytes), { fg: C.safe, bold: true }), S(' selected', ST.dim)])];
    return this.frame(rows, top, body, bottom);
  }

  /* ---------- clean */

  private freedSoFar(): number {
    const st = this.cleanState;
    if (!st) return 0;
    if (st.result) return st.result.dryRun ? 0 : Math.max(0, st.result.freeAfter - st.result.freeBefore);
    return st.steps.reduce((a, s) => a + (s.item.action.type === 'trash' || this.opts.dryRun || this.opts.demo ? 0 : s.item.bytes * (s.status === 'done' ? 1 : s.status === 'running' ? s.progress : 0)), 0);
  }

  private plannedSoFar(): number {
    const st = this.cleanState;
    if (!st) return 0;
    return st.steps.reduce((a, s) => a + (s.item.action.type === 'trash' ? 0 : s.item.bytes * (s.status === 'done' ? 1 : s.status === 'running' ? s.progress : 0)), 0);
  }

  private renderClean(W: number, rows: number, now: number): Row[] {
    const st = this.cleanState!;
    const res = st.result;
    const dry = this.opts.dryRun || this.opts.demo;
    const freed = this.freedSoFar();
    const visualFreed = dry ? this.plannedSoFar() : freed;
    const d = this.disk!;
    const right: Seg[] = res ? [S(dry ? 'dry run finished' : 'done', ST.dim)] : st.stopping ? [S('stopping after this item', ST.ask)] : [S(spin(now) + ' ', ST.dim), S(dry ? 'dry run' : 'clearing', ST.dim)];
    const doneSoFar = st.steps.filter((s) => s.status === 'done').length;
    const shown = dry ? visualFreed : freed;
    const head = res ? (dry ? COPY.clean.doneDry : COPY.clean.done) : dry ? COPY.clean.runningDry : COPY.clean.running;
    const sub: Seg[] = res
      ? [S(dry ? COPY.clean.afterDry : COPY.clean.after(F.size(d.free + freed), F.size(d.free)), ST.dim)]
      : [S(COPY.clean.progress(doneSoFar, st.steps.length), ST.dim)];
    const top: Row[] = [
      this.titleRow(W, right),
      row([]),
      ...this.bigLine(W, rows, shown, C.safe, head, sub),
      row([]),
      ...(res ? this.beforeAfter(W, dry ? visualFreed : freed) : this.meterRows(W, [{ bytes: Math.max(0, d.used - freed - (dry ? visualFreed : 0)), color: C.measuring }, { bytes: visualFreed, color: C.safe }])),
      row([]),
    ];
    const CW = W - 4;
    const steps = st.steps;
    const body: Row[] = [];
    const doneN = steps.filter((s) => s.status === 'done').length;
    const title = res
      ? dry ? 'Dry run finished. Nothing was removed.' : `Done in ${F.duration(res.endedAt - res.startedAt)}.`
      : `${dry ? 'Pretending to clear' : 'Clearing'} ${F.plural(steps.length, 'item', 'items')} · ${doneN} done`;
    body.push(row([pad(2), S(title, ST.bold)]), row([]));

    const summary: Row[] = [];
    if (res) {
      const trashed = res.trashed;
      const skipped = steps.filter((s) => s.status === 'skipped' || s.status === 'failed');
      summary.push(row([]));
      if (dry) {
        const would = steps.filter((s) => s.status === 'done').reduce((a, s) => a + s.item.bytes, 0);
        summary.push(row([pad(2), S('Would free about ', ST.text), S(F.size(would), { fg: C.safe, bold: true }), S('. Run without --dry-run to clear for real.', ST.dim)]));
      } else {
        summary.push(row([pad(2), S('The freed space was measured on the disk, not added up from file sizes.', ST.dim)]));
      }
      if (trashed > 0) summary.push(row([pad(2), S(F.size(trashed), ST.ask), S(dry ? ' would go to the Trash.' : ' is in the Trash. Empty it to free that space too, or drag things back.', ST.dim)]));
      if (skipped.length) summary.push(row([pad(2), S(`${skipped.length} left alone`, ST.ask), S(` · ${truncate(clean(skipped[0].item.title) + ': ' + (skipped[0].message ?? ''), CW - 20)}`, ST.dim)]));
      if (res.logPath) summary.push(row([pad(2), S('Saved to ', ST.dim), S(tildeOf(res.logPath), ST.text)]));
      if (this.canUndo()) summary.push(row([pad(2), S(COPY.undoHint, ST.text)]));
    }

    const avail = rows - top.length - 3 - body.length - summary.length;
    const running = steps.findIndex((s) => s.status === 'running' || s.status === 'checking');
    const start = Math.max(0, Math.min(steps.length - avail, running - Math.floor(avail / 2)));
    const titleW = CW >= 100 ? 30 : 22;
    const statusW = Math.max(10, CW - (2 + 1 + 2 + titleW + 9 + 3 + 12 + 3));
    for (const s of steps.slice(start, start + Math.max(1, avail))) {
      const isRun = s.status === 'running' || s.status === 'checking';
      const icon = s.status === 'done' ? S('✓', ST.safe) : isRun ? S(spin(now), ST.hi) : s.status === 'skipped' ? S('↷', ST.ask) : s.status === 'failed' ? S('✗', ST.bad) : S('·', ST.faint);
      const a = s.item.action;
      const status =
        s.status === 'waiting' ? '' :
        s.status === 'checking' ? 'checking again…' :
        s.status === 'running' ? (a.type === 'command' ? `running ${a.label}…` : a.type === 'trash' ? 'moving to the Trash…' : 'removing…') :
        s.status === 'done' ? (dry ? 'would be cleared' : a.type === 'trash' ? 'in the Trash' : a.type === 'command' ? 'cleared' : 'removed') :
        s.status === 'skipped' ? `left alone: ${s.message ?? ''}` :
        `could not finish: ${s.message ?? ''}`;
      const tone = s.status === 'skipped' ? ST.ask : s.status === 'failed' ? ST.bad : isRun ? ST.hi : ST.dim;
      body.push(row([pad(2), icon, pad(2), S(fit(clean(s.item.title), titleW), s.status === 'waiting' ? ST.faint : ST.text), S(padStart(F.size(s.item.bytes), 9), s.status === 'waiting' ? ST.faint : ST.text), pad(3), ...lineBar(s.status === 'done' ? 1 : s.status === 'skipped' || s.status === 'failed' ? 0 : s.progress, 12, a.type === 'trash' ? C.ask : C.safe), pad(3), S(truncate(clean(status), statusW), tone)]));
    }
    body.push(...summary);

    const bottom = res
      ? [this.messageRow(W, now), row([]), this.footer(W, keys([['enter', 'scan again'], ...(this.canUndo() ? ([['u', 'undo']] as [string, string][]) : []), ['q', 'quit']]))]
      : [row([]), row([]), this.footer(W, [S('Each item is checked again right before it is removed.', ST.dim)], keys([['q', 'stop after this item']]))];
    return this.frame(rows, top, body, bottom);
  }

  /* ---------- help and errors */

  private renderHelp(W: number, rows: number): Row[] {
    const CW = W - 4;
    const out: Row[] = [this.titleRow(W, [S('help', ST.dim)]), row([])];
    // Two columns of keys, so everything fits on a standard 80×24 window.
    const keyList = COPY.help.keys;
    const half = Math.ceil(keyList.length / 2);
    const colW = Math.floor(CW / 2);
    for (let i = 0; i < half; i++) {
      const cell = (p?: [string, string]) => (p ? [S(padEnd(p[0], 7), ST.hi), S(fit(p[1], colW - 8), ST.text)] : []);
      out.push(row([pad(2), ...cell(keyList[i]), pad(1), ...cell(keyList[i + half])]));
    }
    out.push(row([]), row([pad(2), S('how makeroom decides', ST.dim)]));
    for (const [v, text] of COPY.help.verdicts) {
      const info = VERDICT[v];
      const lines = wrap(text, CW - 18);
      lines.forEach((l, i) => out.push(row([pad(2), ...(i ? [pad(18)] : [S(info.sym, { fg: info.color }), pad(1), S(padEnd(info.name, 16), ST.text)]), S(l, ST.dim)])));
    }
    out.push(row([]), row([pad(2), S('what happens when you clear', ST.dim)]));
    for (const l of COPY.help.clearing) for (const w of wrap(l, CW)) out.push(row([pad(2), S(w, ST.text)]));
    while (out.length < rows - 1) out.push(row([]));
    out.length = rows - 1;
    out.push(this.footer(W, [S('Press any key to go back.', ST.dim)]));
    return out;
  }

  private renderError(W: number, rows: number): Row[] {
    const out: Row[] = [this.titleRow(W, [S('stopped', ST.bad)]), row([]), row([pad(2), S('Something went wrong, so makeroom stopped. Nothing was changed.', ST.bold)]), row([])];
    for (const l of wrap(this.error, W - 6).slice(0, 6)) out.push(row([pad(2), S(l, ST.dim)]));
    while (out.length < rows - 1) out.push(row([]));
    out.length = rows - 1;
    out.push(this.footer(W, keys([['r', 'try again'], ['q', 'quit']])));
    return out;
  }
}
