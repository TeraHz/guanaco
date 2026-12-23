import {
  applyCustomHeaderPreset,
  customHeadersToEntries,
  isValidCustomHeaderName,
  isValidCustomHeaderValue,
  sanitizeCustomHeaders,
  validateCustomHeaderEntries,
} from '../customHeaders';
import { VikunjaClient } from '../../api/client';
import {
  getStoredCustomHeaders,
  setStoredCustomHeaders,
  clearStoredAuth,
} from '../biometrics';

describe('Custom HTTP Headers & Reverse Proxy Presets', () => {
  it('validates header names/values and blocks reserved or CRLF-injected headers', () => {
    expect(isValidCustomHeaderName('P-Access-Token-Id')).toBe(true);
    expect(isValidCustomHeaderName('CF-Access-Client-Secret')).toBe(true);
    expect(isValidCustomHeaderName('Authorization')).toBe(false);
    expect(isValidCustomHeaderName('Cookie')).toBe(false);
    expect(isValidCustomHeaderName('Host')).toBe(false);
    expect(isValidCustomHeaderName('Bad Header')).toBe(false);

    expect(isValidCustomHeaderValue('abc123')).toBe(true);
    expect(isValidCustomHeaderValue('abc\r\nX-Injected: 1')).toBe(false);
    expect(isValidCustomHeaderValue('bad\x07bell')).toBe(false);
    expect(isValidCustomHeaderValue('zero\u200Bwidth')).toBe(false);
    expect(isValidCustomHeaderValue('')).toBe(false);

    const validation = validateCustomHeaderEntries([
      { name: 'P-Access-Token-Id', value: 'ok' },
      { name: 'Authorization', value: 'Bearer evil' },
      { name: 'P-Access-Token', value: '' },
    ]);
    expect(validation.valid).toBe(false);
    expect(validation.errorCode).toBe('invalid_row');
    expect(validation.invalidIndices).toEqual([1, 2]);

    const sanitized = sanitizeCustomHeaders([
      { name: 'P-Access-Token-Id', value: ' id-1 ' },
      { name: 'Authorization', value: 'Bearer evil' },
      { name: 'CF-Access-Client-Id', value: 'cf-1' },
      { name: 'p-access-token-id', value: 'id-2' },
    ]);
    expect(sanitized).toEqual({
      'p-access-token-id': 'id-2',
      'CF-Access-Client-Id': 'cf-1',
    });
  });

  it('applies Pangolin and Cloudflare Access presets without duplicating existing headers', () => {
    const withPangolin = applyCustomHeaderPreset([], 'pangolin');
    expect(withPangolin.map((h) => h.name)).toEqual(['P-Access-Token-Id', 'P-Access-Token']);

    const withBoth = applyCustomHeaderPreset(withPangolin, 'cloudflare');
    expect(withBoth.map((h) => h.name)).toEqual([
      'P-Access-Token-Id',
      'P-Access-Token',
      'CF-Access-Client-Id',
      'CF-Access-Client-Secret',
    ]);

    const deduped = applyCustomHeaderPreset(withBoth, 'pangolin');
    expect(deduped).toHaveLength(4);
    expect(customHeadersToEntries({ 'X-Proxy': 'ok' })).toEqual([
      expect.objectContaining({ name: 'X-Proxy', value: 'ok' }),
    ]);
  });

  it('persists custom headers securely and clears them on clearStoredAuth()', async () => {
    await setStoredCustomHeaders({
      'P-Access-Token-Id': 'tok-id',
      'P-Access-Token': 'tok-secret',
    });
    expect(await getStoredCustomHeaders()).toEqual({
      'P-Access-Token-Id': 'tok-id',
      'P-Access-Token': 'tok-secret',
    });

    await clearStoredAuth();
    expect(await getStoredCustomHeaders()).toEqual({});
  });

  it('attaches custom headers to VikunjaClient requests without overriding Authorization', async () => {
    const prevFetch = global.fetch;
    const fetchMock = jest.fn().mockResolvedValue({
      ok: true,
      status: 200,
      headers: { get: () => 'application/json' },
      json: async () => ({ id: 1, username: 'alice' }),
    });
    global.fetch = fetchMock as any;

    try {
      const client = new VikunjaClient({
        baseUrl: 'https://vikunja.example.com',
        token: 'tk_secret',
        customHeaders: {
          'P-Access-Token-Id': 'pid-123',
          'P-Access-Token': 'psec-456',
          Authorization: 'Bearer hijack',
        },
      });
      await client.getCurrentUser();

      expect(fetchMock).toHaveBeenCalledTimes(1);
      const sentHeaders = fetchMock.mock.calls[0][1].headers;
      expect(sentHeaders['P-Access-Token-Id']).toBe('pid-123');
      expect(sentHeaders['P-Access-Token']).toBe('psec-456');
      expect(sentHeaders['Authorization']).toBe('Bearer tk_secret');
    } finally {
      global.fetch = prevFetch;
    }
  });
});
