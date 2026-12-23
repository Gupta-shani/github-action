import { type ClientInfo, isLocalClient } from './client-info.js';

const client = (over: Partial<ClientInfo>): ClientInfo => ({
  requestId: 'r',
  ip: '127.0.0.1',
  userAgent: undefined,
  forwardedFor: undefined,
  via: undefined,
  screen: undefined,
  ...over,
});

describe('isLocalClient', () => {
  it.each(['127.0.0.1', '::1', '::ffff:127.0.0.1'])('accepts %s', (ip) => {
    expect(isLocalClient(client({ ip }))).toBe(true);
  });

  it('refuses a network address', () => {
    expect(isLocalClient(client({ ip: '10.0.0.7' }))).toBe(false);
    expect(isLocalClient(client({ ip: undefined }))).toBe(false);
  });

  it('accepts a local client behind the dev proxy, which adds X-Forwarded-For', () => {
    expect(isLocalClient(client({ forwardedFor: '127.0.0.1' }))).toBe(true);
  });

  it('refuses a client the proxy resolved to another address, and a Via header', () => {
    expect(
      isLocalClient(client({ ip: '203.0.113.9', forwardedFor: '203.0.113.9' })),
    ).toBe(false);
    expect(isLocalClient(client({ via: '1.1 proxy' }))).toBe(false);
  });
});
