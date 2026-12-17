import { gunzipSync } from 'node:zlib';
import type { DnaVendor } from '../../shared/types.js';

export class InvalidDnaFormatError extends Error {
  constructor(message: string) { super(message); }
}

export interface ParsedSnp {
  rsid: string;
  chrom: string;
  pos: number;
  genotype: string; // '' for no-call, otherwise 1-2 chars in [ACGTID]
}

export interface ParsedDnaMeta {
  vendor: DnaVendor;
  build: string;
  totalRows: number;
}

const VALID_ALLELES = /^[ACGTID]{1,2}$/;
const AUTOSOMES = new Set(Array.from({ length: 22 }, (_, i) => String(i + 1)));

export function isAutosome(chrom: string): boolean {
  return AUTOSOMES.has(chrom);
}

export const CHROM_ORDER = [
  '1', '2', '3', '4', '5', '6', '7', '8', '9', '10', '11',
  '12', '13', '14', '15', '16', '17', '18', '19', '20', '21', '22',
  'X', 'Y', 'PAR', 'MT',
];

export function normalizeChrom(raw: string): string {
  const c = raw.trim().replace(/^chr/i, '').toUpperCase();
  if (c === '23') return 'X';
  if (c === '24') return 'Y';
  if (c === '25' || c === 'XY') return 'PAR';
  if (c === '26' || c === 'M' || c === 'MT' || c === 'MTDNA') return 'MT';
  return c;
}

function normalizeGenotype(a: string, b?: string): string {
  const raw = (b !== undefined ? a + b : a).trim().toUpperCase().replace(/[^A-Z0-9?-]/g, '');
  if (!raw || raw === '0' || raw === '00' || raw === '-' || raw === '--' || raw === '?' || raw === '??' || raw === 'NC' || raw === 'NN' || raw === 'N') {
    return '';
  }
  const cleaned = raw.replace(/[0?-]/g, '');
  if (!cleaned || !VALID_ALLELES.test(cleaned)) return '';
  return cleaned;
}

function stripQuotes(s: string): string {
  const t = s.trim();
  if (t.length >= 2 && t.charCodeAt(0) === 34 && t.charCodeAt(t.length - 1) === 34) {
    return t.slice(1, -1).trim();
  }
  return t;
}

export function decodeDnaBuffer(input: Buffer): string {
  if (input.length >= 2 && input[0] === 0x1f && input[1] === 0x8b) {
    try {
      return gunzipSync(input).toString('utf8');
    } catch {
      throw new InvalidDnaFormatError('Gzipped DNA file could not be decompressed.');
    }
  }
  if (input.length >= 4 && input[0] === 0x50 && input[1] === 0x4b && input[2] === 0x03 && input[3] === 0x04) {
    throw new InvalidDnaFormatError('ZIP archives are not supported directly — please extract the .txt or .csv DNA file first.');
  }
  return input.toString('utf8');
}

/**
 * Streams through AncestryDNA (.txt), 23andMe (.txt), MyHeritage (.csv), or FTDNA (.csv) raw exports.
 */
export function parseDnaText(text: string, onSnp: (snp: ParsedSnp) => void): ParsedDnaMeta {
  let vendor: DnaVendor = 'unknown';
  let build = 'GRCh37';
  let totalRows = 0;
  let sawDelimiter: '\t' | ',' | null = null;
  let sawFiveCols = false;

  const len = text.length;
  let start = 0;
  let headerLinesChecked = 0;

  while (start < len) {
    let end = text.indexOf('\n', start);
    if (end === -1) end = len;
    const lineEnd = end > start && text.charCodeAt(end - 1) === 13 ? end - 1 : end;
    const rawLine = text.slice(start, lineEnd);
    start = end + 1;

    if (!rawLine || rawLine.length < 3) continue;
    const firstChar = rawLine.charCodeAt(0);

    if (firstChar === 35 /* # */) {
      if (headerLinesChecked < 40) {
        headerLinesChecked++;
        const lower = rawLine.toLowerCase();
        if (lower.includes('ancestrydna')) vendor = 'ancestry';
        else if (lower.includes('23andme')) vendor = '23andme';
        else if (lower.includes('myheritage')) vendor = 'myheritage';
        else if (lower.includes('familytreedna') || lower.includes('ftdna')) vendor = 'ftdna';
        if (lower.includes('grch38') || lower.includes('build 38') || lower.includes('hg38')) build = 'GRCh38';
        else if (lower.includes('grch37') || lower.includes('build 37') || lower.includes('hg19')) build = 'GRCh37';
      }
      continue;
    }

    // Skip column header line
    if (totalRows === 0) {
      const lower = rawLine.toLowerCase();
      if (lower.startsWith('rsid') || lower.startsWith('"rsid')) {
        if (lower.includes('allele1') && lower.includes('allele2') && vendor === 'unknown') vendor = 'ancestry';
        else if (lower.includes('result') && rawLine.includes(',') && vendor === 'unknown') vendor = 'myheritage';
        else if (lower.includes('genotype') && vendor === 'unknown') vendor = '23andme';
        continue;
      }
    }

    if (sawDelimiter === null) {
      sawDelimiter = rawLine.includes('\t') ? '\t' : rawLine.includes(',') ? ',' : '\t';
    }

    const parts = rawLine.split(sawDelimiter);
    if (parts.length < 4) continue;

    const rsid = stripQuotes(parts[0]);
    if (!rsid || rsid.toLowerCase() === 'rsid') continue;

    const chrom = normalizeChrom(stripQuotes(parts[1]));
    const pos = Number.parseInt(stripQuotes(parts[2]), 10);
    if (!chrom || !Number.isFinite(pos) || pos < 0) continue;

    let genotype: string;
    if (parts.length >= 5) {
      sawFiveCols = true;
      genotype = normalizeGenotype(stripQuotes(parts[3]), stripQuotes(parts[4]));
    } else {
      genotype = normalizeGenotype(stripQuotes(parts[3]));
    }

    totalRows++;
    onSnp({ rsid, chrom, pos, genotype });
  }

  if (totalRows === 0) {
    throw new InvalidDnaFormatError('No valid SNP records found. Upload an AncestryDNA (.txt), 23andMe (.txt), MyHeritage (.csv), or FTDNA (.csv) raw DNA file.');
  }

  if (vendor === 'unknown') {
    if (sawFiveCols) vendor = 'ancestry';
    else if (sawDelimiter === ',') vendor = 'myheritage';
    else vendor = '23andme';
  }

  return { vendor, build, totalRows };
}
