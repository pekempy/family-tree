import type { PersonDetail, PersonRef, GraphPerson } from '@shared/types';
import { formatGedDate } from '@shared/dates';

export function lifeSpan(b?: number, d?: number, deceased = false): string {
  if (b == null && d == null) return '';
  if (b == null) return `${d}`;
  if (d == null) return `${b} – ${deceased ? '' : 'present'}`;
  return `${b} – ${d}`;
}

export function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return '?';
  return parts.length === 1
    ? parts[0]!.slice(0, 2).toLocaleUpperCase()
    : `${parts[0]![0]}${parts[parts.length - 1]![0]}`.toLocaleUpperCase();
}

export function sexTint(sex: string): string {
  if (sex === 'M') return 'bg-male/15 text-male';
  if (sex === 'F') return 'bg-female/15 text-female';
  return 'bg-surface-2 text-ink-2';
}

export function fullName(detail: PersonDetail | PersonRef | GraphPerson): string {
  if ('given' in detail) {
    return [detail.prefix, detail.given, detail.nickname ? `“${detail.nickname}”` : undefined, detail.surname, detail.suffix]
      .filter(Boolean).join(' ').trim();
  }
  return 'name' in detail ? detail.name : detail.n;
}

export function fmtDate(date?: string | null): string {
  return formatGedDate(date);
}

export function humanSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '—';
  if (bytes < 1024) return `${bytes} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value.toFixed(value >= 10 ? 0 : 1)} ${units[unit]}`;
}

export function timeAgo(ms: number): string {
  const delta = Math.max(0, Date.now() - ms);
  const minute = 60_000;
  if (delta < minute) return 'just now';
  const units: [number, string][] = [[86_400_000, 'day'], [3_600_000, 'hour'], [minute, 'minute']];
  for (const [size, label] of units) {
    const count = Math.floor(delta / size);
    if (count >= 1) return `${count} ${label}${count === 1 ? '' : 's'} ago`;
  }
  return 'just now';
}
