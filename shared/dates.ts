/** Helpers for GEDCOM date phrases ("ABT 1850", "BET 1800 AND 1810", "12 MAR 1901", "Apr 1962", "2003-2010"). */

const MONTHS: Record<string, string> = {
  JAN: 'Jan', FEB: 'Feb', MAR: 'Mar', APR: 'Apr', MAY: 'May', JUN: 'Jun',
  JUL: 'Jul', AUG: 'Aug', SEP: 'Sep', OCT: 'Oct', NOV: 'Nov', DEC: 'Dec',
};

/** First plausible 4-digit year (1000-2999) found in a date phrase, else undefined. */
export function parseYear(date?: string | null): number | undefined {
  if (!date) return undefined;
  const m = /(?:^|[^\d])([12]\d{3})(?!\d)/.exec(date);
  return m ? Number(m[1]) : undefined;
}

/** "ABT 1850" -> "c. 1850", "25 AUG 1992" -> "25 Aug 1992", "BEF"/"AFT"/"BET..AND" mapped to plain English. */
export function formatGedDate(date?: string | null): string {
  if (!date) return '';
  let s = date.trim();
  s = s.replace(/\b(ABT|ABOUT|CIRCA|CA|EST|CAL)\.?\b/gi, 'c.');
  s = s.replace(/\bBEF(ORE)?\.?\b/gi, 'before');
  s = s.replace(/\bAFT(ER)?\.?\b/gi, 'after');
  s = s.replace(/\bBET(WEEN)?\.?\s+(.+?)\s+AND\s+/gi, '$2 – ');
  s = s.replace(/\bFROM\s+(.+?)\s+TO\s+/gi, '$1 – ');
  s = s.replace(/\b(JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|OCT|NOV|DEC)[A-Z]*\b/gi, (m) => MONTHS[m.slice(0, 3).toUpperCase()] ?? m);
  return s.replace(/\s+/g, ' ');
}

export const LIVING_YEARS = 100;
