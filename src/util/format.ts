// Sizes use decimal units (1 GB = 1,000,000,000 bytes), the same as Finder
// and System Settings, so the numbers match what people see elsewhere.

export function size(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 KB';
  if (bytes >= 1e12) return (bytes / 1e12).toFixed(1) + ' TB';
  if (bytes >= 1e9) return (bytes / 1e9).toFixed(1) + ' GB';
  if (bytes >= 1e6) return (bytes / 1e6 < 10 ? (bytes / 1e6).toFixed(1) : Math.round(bytes / 1e6).toString()) + ' MB';
  return Math.max(1, Math.round(bytes / 1e3)) + ' KB';
}

/** Just the number in GB, for compact columns: "153.5". */
export function gbNumber(bytes: number): string {
  return (Math.max(0, bytes) / 1e9).toFixed(1);
}

const DAY = 86_400_000;

/** Short age for a column: "today", "3d", "5mo", "2y". */
export function ageShort(when: number | undefined, now = Date.now()): string {
  if (!when) return '';
  const days = Math.floor((now - when) / DAY);
  if (days < 1) return 'today';
  if (days < 60) return `${days}d`;
  const months = Math.floor(days / 30.44);
  if (months < 24) return `${months}mo`;
  return `${Math.floor(days / 365.25)}y`;
}

/** Long age for sentences: "today", "3 days ago", "5 months ago". */
export function ageLong(when: number | undefined, now = Date.now()): string {
  if (!when) return '';
  const days = Math.floor((now - when) / DAY);
  if (days < 1) return 'today';
  if (days === 1) return 'yesterday';
  if (days < 60) return `${days} days ago`;
  const months = Math.floor(days / 30.44);
  if (months < 24) return `${months} months ago`;
  return `${Math.floor(days / 365.25)} years ago`;
}

export function duration(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  const r = s % 60;
  return r ? `${m}m ${r}s` : `${m}m`;
}

export function count(n: number): string {
  return Math.round(n).toLocaleString('en-US');
}

export function plural(n: number, one: string, many: string): string {
  return `${count(n)} ${n === 1 ? one : many}`;
}

export function percent(part: number, whole: number): string {
  if (whole <= 0) return '0%';
  const p = (part / whole) * 100;
  return (p > 0 && p < 1 ? '<1' : Math.round(p).toString()) + '%';
}

export function shortDate(when: number): string {
  return new Date(when).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}
