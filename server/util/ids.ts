import { customAlphabet } from 'nanoid';

const base = customAlphabet('0123456789abcdefghijklmnopqrstuvwxyz', 12);
const tokenAlphabet = customAlphabet('23456789abcdefghjkmnpqrstuvwxyz', 28);

/** Opaque row id, e.g. "p_k3j9x0a1b2c4". */
export const newId = (prefix: string): string => `${prefix}_${base()}`;
/** Share token: 28 chars over a 31-symbol alphabet (~138 bits), safe to put in URLs. */
export const newShareToken = (): string => tokenAlphabet();
