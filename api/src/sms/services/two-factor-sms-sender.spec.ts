import { afterEach, describe, expect, it, vi } from 'vitest';
import { TwoFactorSmsSender } from './two-factor-sms-sender.js';

const KEY = 'secret-api-key';
const sender = new TwoFactorSmsSender(
  'https://2factor.in/API/V1',
  KEY,
  'Password OTP',
);

const reply = (status: number, body: unknown) =>
  vi.fn(async () => new Response(JSON.stringify(body), { status }));

describe('TwoFactorSmsSender', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('posts the OTP with the template and returns the provider reference', async () => {
    const fetchMock = reply(200, { Status: 'Success', Details: 'session-123' });
    vi.stubGlobal('fetch', fetchMock);
    expect(await sender.sendOtp('9000000002', '123456')).toBe('session-123');
    const [url, options] = fetchMock.mock.calls[0] as unknown as [
      string,
      RequestInit,
    ];
    expect(url).toBe(
      `https://2factor.in/API/V1/${KEY}/SMS/9000000002/123456/Password%20OTP`,
    );
    expect(options.method).toBe('POST');
  });

  it('fails with the provider reason, without the API key', async () => {
    vi.stubGlobal(
      'fetch',
      reply(200, { Status: 'Error', Details: 'Invalid template' }),
    );
    const error = await sender
      .sendOtp('9000000002', '123456')
      .catch((e: Error) => e);
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toContain('Invalid template');
    expect((error as Error).message).not.toContain(KEY);
  });

  it('fails when the gateway answers with an error status or no JSON', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('Bad Gateway', { status: 502 })),
    );
    await expect(sender.sendOtp('9000000002', '123456')).rejects.toThrow(
      /HTTP 502/,
    );
  });
});
