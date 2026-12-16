import type { GedNode, RawRecord } from '../../shared/types.js';

export interface GedRecord extends GedNode {
  xref?: string;
}

export interface GedcomDocument {
  records: GedRecord[];
  warnings: string[];
}

function decodeLegacy(bytes: Buffer, encoding: string): string {
  const normalized = encoding.toUpperCase().replace(/[^A-Z0-9-]/g, '');
  if (normalized === 'IBMPC' || normalized === 'PC' || normalized === 'CP437') {
    try {
      return new TextDecoder('ibm437').decode(bytes);
    } catch {
      return new TextDecoder('windows-1252').decode(bytes);
    }
  }
  // ANSEL has combining marks that are not directly representable by WHATWG
  // TextDecoder. Windows-1252 is the least surprising fallback for legacy GEDCOM.
  return new TextDecoder('windows-1252').decode(bytes);
}

/** Decode common GEDCOM encodings while respecting BOMs before the CHAR header. */
export function decodeGedcom(buf: Buffer): string {
  if (buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xfe) {
    return new TextDecoder('utf-16le').decode(buf.subarray(2));
  }
  if (buf.length >= 2 && buf[0] === 0xfe && buf[1] === 0xff) {
    const source = buf.subarray(2, buf.length - ((buf.length - 2) % 2));
    const bytes = Buffer.from(source);
    for (let i = 0; i + 1 < bytes.length; i += 2) {
      const first = bytes[i];
      bytes[i] = bytes[i + 1];
      bytes[i + 1] = first;
    }
    return new TextDecoder('utf-16le').decode(bytes);
  }
  if (buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) {
    return new TextDecoder('utf-8').decode(buf.subarray(3));
  }

  const header = buf.subarray(0, Math.min(buf.length, 8192)).toString('ascii');
  const declared = /(?:^|[\r\n])\s*1\s+CHAR\s+([^\r\n]+)/i.exec(header)?.[1]?.trim();
  if (declared && /^(?:ANSEL|ANSI|ASCII|IBM-PC|IBMPC|PC|CP437)$/i.test(declared)) {
    return decodeLegacy(buf, declared);
  }
  return new TextDecoder('utf-8').decode(buf);
}

function appendText(node: GedRecord, text: string, separator: string): void {
  node.value = `${node.value ?? ''}${separator}${text}`;
}

/** Parse GEDCOM levels into a record tree and fold CONT/CONC into their parent value. */
export function parseGedcom(text: string): GedcomDocument {
  const records: GedRecord[] = [];
  const warnings: string[] = [];
  const stack: Array<GedRecord | undefined> = [];
  const lines = text.replace(/^\uFEFF/, '').split(/\r\n|\n|\r/);

  for (let lineIndex = 0; lineIndex < lines.length; lineIndex += 1) {
    const line = lines[lineIndex].trimStart();
    if (!line.trim()) continue;
    const match = /^(\d+)\s+(?:(@[^@\s]+@)\s+)?([^\s]+)(?:\s+(.*))?$/.exec(line);
    if (!match) {
      warnings.push(`Skipped malformed GEDCOM line ${lineIndex + 1}`);
      continue;
    }

    const level = Number(match[1]);
    const xref = match[2]?.slice(1, -1);
    const tag = match[3].toUpperCase();
    const value = match[4];

    if (tag === 'CONC' || tag === 'CONT') {
      let parent = level > 0 ? stack[level - 1] : undefined;
      if (!parent) {
        for (let i = stack.length - 1; i >= 0 && !parent; i -= 1) parent = stack[i];
      }
      if (!parent) {
        warnings.push(`Skipped orphan ${tag} on GEDCOM line ${lineIndex + 1}`);
      } else {
        appendText(parent, value ?? '', tag === 'CONT' ? '\n' : '');
      }
      continue;
    }

    const node: GedRecord = { tag };
    if (xref) node.xref = xref;
    if (value !== undefined) node.value = value;

    if (level === 0) {
      records.push(node);
    } else {
      let parent = stack[level - 1];
      if (!parent) {
        for (let i = Math.min(level - 1, stack.length - 1); i >= 0 && !parent; i -= 1) {
          parent = stack[i];
        }
      }
      if (!parent) {
        warnings.push(`Skipped orphan level-${level} node ${tag} on GEDCOM line ${lineIndex + 1}`);
        continue;
      }
      (parent.children ??= []).push(node);
    }

    stack[level] = node;
    stack.length = level + 1;
  }

  return { records, warnings };
}

export function toRawRecord(record: GedRecord): RawRecord {
  const raw: RawRecord = { tag: record.tag };
  if (record.xref) raw.xref = record.xref;
  if (record.value !== undefined) raw.value = record.value;
  if (record.children?.length) raw.children = record.children;
  return raw;
}

export function cloneGedNode(node: GedNode): GedNode {
  return {
    tag: node.tag,
    ...(node.value !== undefined ? { value: node.value } : {}),
    ...(node.children?.length ? { children: node.children.map(cloneGedNode) } : {}),
  };
}
