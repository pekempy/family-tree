import type { RecentUpdateKind } from './types.js';

export const RECENT_DAYS = 30;
export const RECENT_WINDOW_MS = RECENT_DAYS * 24 * 60 * 60 * 1000;

export function isWithinRecentWindow(timestamp: number | undefined, now = Date.now()): boolean {
  return typeof timestamp === 'number' && timestamp > 0 && now - timestamp <= RECENT_WINDOW_MS;
}

export function primaryRecentLabel(kinds: readonly RecentUpdateKind[] | undefined): string | null {
  if (!kinds?.length) return null;
  if (kinds.includes('photo')) return 'New photo';
  if (kinds.includes('doc')) return 'New doc';
  if (kinds.includes('person')) return 'New';
  if (kinds.includes('info')) return 'Updated';
  if (kinds.includes('dna')) return 'DNA';
  return 'New';
}

export function recentKindLabel(kind: RecentUpdateKind): string {
  switch (kind) {
    case 'photo': return 'New photo';
    case 'doc': return 'New document';
    case 'person': return 'New person';
    case 'info': return 'Updated info';
    case 'dna': return 'New DNA';
  }
}

export function formatRelativeAge(timestamp: number, now = Date.now()): string {
  const diff = Math.max(0, now - timestamp);
  const mins = Math.floor(diff / 60_000);
  if (mins < 2) return 'just now';
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days === 1) return 'yesterday';
  return `${days}d ago`;
}
