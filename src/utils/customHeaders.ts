export interface CustomHeaderEntry {
  id?: string;
  name: string;
  value: string;
}

export type CustomHeadersMap = Record<string, string>;

export type CustomHeaderPresetId = 'pangolin' | 'cloudflare';

export interface CustomHeaderPreset {
  id: CustomHeaderPresetId;
  label: string;
  headers: CustomHeaderEntry[];
}

export const MAX_CUSTOM_HEADERS = 16;
export const MAX_HEADER_NAME_LENGTH = 128;
export const MAX_HEADER_VALUE_LENGTH = 512;
/** Keep serialized JSON safely below Android expo-secure-store's 2048-byte limit. */
export const MAX_CUSTOM_HEADERS_SERIALIZED_BYTES = 1800;

const HEADER_NAME_REGEX = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/;
/** Matches OkHttp Headers.checkValue & Fetch ByteString: printable ASCII (0x20-0x7E) and HTAB (0x09). */
const HEADER_VALUE_REGEX = /^[\t\x20-\x7E]+$/;

let nextRowIdCounter = 1;
export function createHeaderRowId(): string {
  return `hdr-row-${nextRowIdCounter++}`;
}

export const RESERVED_HEADER_NAMES = new Set([
  'authorization',
  'cookie',
  'host',
  'content-length',
  'content-type',
  'user-agent',
  'accept',
  'connection',
  'transfer-encoding',
  'upgrade',
  'origin',
  'referer',
  'proxy-authorization',
]);

export const CUSTOM_HEADER_PRESETS: CustomHeaderPreset[] = [
  {
    id: 'pangolin',
    label: 'Pangolin',
    headers: [
      { name: 'P-Access-Token-Id', value: '' },
      { name: 'P-Access-Token', value: '' },
    ],
  },
  {
    id: 'cloudflare',
    label: 'Cloudflare Access',
    headers: [
      { name: 'CF-Access-Client-Id', value: '' },
      { name: 'CF-Access-Client-Secret', value: '' },
    ],
  },
];

export function isValidCustomHeaderName(name: string): boolean {
  const trimmed = (name || '').trim();
  if (!trimmed || trimmed.length > MAX_HEADER_NAME_LENGTH) return false;
  if (!HEADER_NAME_REGEX.test(trimmed)) return false;
  if (RESERVED_HEADER_NAMES.has(trimmed.toLowerCase())) return false;
  return true;
}

export function isValidCustomHeaderValue(value: string): boolean {
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > MAX_HEADER_VALUE_LENGTH) return false;
  if (!HEADER_VALUE_REGEX.test(trimmed)) return false;
  return true;
}

export interface CustomHeaderValidationResult {
  valid: boolean;
  sanitized: CustomHeadersMap;
  invalidIndices: number[];
  errorCode?: 'invalid_row' | 'too_large';
}

/**
 * Strict UI validation for user-entered custom header rows.
 * Blank rows (both name & value empty) are ignored; half-filled, reserved, malformed,
 * non-ASCII, or oversized payloads are flagged instead of silently dropped.
 */
export function validateCustomHeaderEntries(
  entries: CustomHeaderEntry[]
): CustomHeaderValidationResult {
  const invalidIndices: number[] = [];
  const validEntries: CustomHeaderEntry[] = [];

  for (let i = 0; i < (entries || []).length; i++) {
    const entry = entries[i];
    const name = (entry?.name || '').trim();
    const value = (entry?.value || '').trim();
    if (!name && !value) {
      continue;
    }
    if (!isValidCustomHeaderName(name) || !isValidCustomHeaderValue(value)) {
      invalidIndices.push(i);
      continue;
    }
    validEntries.push({ name, value });
  }

  if (invalidIndices.length > 0) {
    return {
      valid: false,
      sanitized: sanitizeCustomHeaders(validEntries),
      invalidIndices,
      errorCode: 'invalid_row',
    };
  }

  const sanitized = sanitizeCustomHeaders(validEntries);
  const serializedLen = JSON.stringify(sanitized).length;
  if (serializedLen > MAX_CUSTOM_HEADERS_SERIALIZED_BYTES) {
    return {
      valid: false,
      sanitized,
      invalidIndices: [],
      errorCode: 'too_large',
    };
  }

  return { valid: true, sanitized, invalidIndices: [] };
}

/**
 * Validates and normalizes custom HTTP headers (from either an entry array or key/value map).
 * Drops empty rows, rejects reserved/malformed header names and non-ASCII/control characters,
 * enforces size caps, and deduplicates case-insensitively (last value wins).
 */
export function sanitizeCustomHeaders(
  input?: CustomHeadersMap | CustomHeaderEntry[] | null
): CustomHeadersMap {
  if (!input) return {};

  const entries: CustomHeaderEntry[] = Array.isArray(input)
    ? input
    : typeof input === 'object'
    ? Object.entries(input).map(([name, value]) => ({
        name,
        value: typeof value === 'string' ? value : '',
      }))
    : [];

  const result: CustomHeadersMap = {};
  const lowerToCanonical = new Map<string, string>();

  for (const entry of entries) {
    if (!entry || typeof entry.name !== 'string' || typeof entry.value !== 'string') continue;
    const name = entry.name.trim();
    const value = entry.value.trim();
    if (!isValidCustomHeaderName(name) || !isValidCustomHeaderValue(value)) {
      continue;
    }

    const lower = name.toLowerCase();
    const prevKey = lowerToCanonical.get(lower);
    if (prevKey && prevKey !== name) {
      delete result[prevKey];
    } else if (!prevKey && Object.keys(result).length >= MAX_CUSTOM_HEADERS) {
      break;
    }

    lowerToCanonical.set(lower, name);
    result[name] = value;
  }

  return result;
}

export function customHeadersToEntries(headers?: CustomHeadersMap | null): CustomHeaderEntry[] {
  const sanitized = sanitizeCustomHeaders(headers);
  return Object.entries(sanitized).map(([name, value]) => ({
    id: createHeaderRowId(),
    name,
    value,
  }));
}

export function applyCustomHeaderPreset(
  current: CustomHeaderEntry[],
  presetId: CustomHeaderPresetId
): CustomHeaderEntry[] {
  const preset = CUSTOM_HEADER_PRESETS.find((p) => p.id === presetId);
  if (!preset) return current;

  const existingLower = new Set(
    current.map((e) => (e.name || '').trim().toLowerCase()).filter(Boolean)
  );
  const next = current.filter((e) => (e.name || '').trim() || (e.value || '').trim());
  for (const h of preset.headers) {
    if (!existingLower.has(h.name.toLowerCase()) && next.length < MAX_CUSTOM_HEADERS) {
      next.push({ id: createHeaderRowId(), name: h.name, value: '' });
      existingLower.add(h.name.toLowerCase());
    }
  }
  return next;
}
