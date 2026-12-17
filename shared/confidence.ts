export const CONFIDENCE_LABELS: Record<number, string> = {
  10: 'Documented',
  9: 'Very high',
  8: 'High',
  7: 'Good',
  6: 'Fair',
  5: 'Moderate',
  4: 'Weak',
  3: 'Poor',
  2: 'Very low',
  1: 'Unproven',
};

const CONF_RE = /\bConfidence:\s*(10|[1-9])\s*\/\s*10\b/i;

export function parseConfidenceFromNotes(notes: string | null | undefined): number | null {
  if (!notes) return null;
  const m = CONF_RE.exec(notes);
  if (!m) return null;
  const n = Number(m[1]);
  return Number.isInteger(n) && n >= 1 && n <= 10 ? n : null;
}

export function confidenceLabel(value: number): string {
  const word = CONFIDENCE_LABELS[value];
  return word ? `${value}/10 (${word})` : `${value}/10`;
}

export function confidenceTone(value: number): 'high' | 'medium' | 'low' {
  if (value >= 8) return 'high';
  if (value >= 5) return 'medium';
  return 'low';
}
