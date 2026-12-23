import fastify from 'fastify';
import { describe, expect, it } from 'vitest';
import { DEFAULT_TRUSTED_PROXIES, trustProxies } from './trust-proxy.js';

describe('trustProxies', () => {
  async function clientIp(
    headers: Record<string, string>,
    remoteAddress = '10.0.0.5',
    proxies = '10.0.0.0/24',
  ) {
    const app = fastify({ trustProxy: trustProxies(proxies) });
    app.get('/', (request) => request.ip);
    const response = await app.inject({ url: '/', headers, remoteAddress });
    return response.body;
  }

  it('takes the address the proxy appended, ignoring entries the client added before it', async () => {
    expect(
      await clientIp({ 'x-forwarded-for': '198.51.100.9, 203.0.113.7' }),
    ).toBe('203.0.113.7');
  });

  it('uses the connecting address when there is no X-Forwarded-For', async () => {
    expect(await clientIp({})).toBe('10.0.0.5');
  });

  it('ignores X-Forwarded-For from an address that is not a listed proxy', async () => {
    expect(
      await clientIp({ 'x-forwarded-for': '203.0.113.7' }, '192.0.2.44'),
    ).toBe('192.0.2.44');
  });

  it('by default believes only a proxy on this host', async () => {
    const forwarded = { 'x-forwarded-for': '203.0.113.7' };
    expect(
      await clientIp(forwarded, '127.0.0.1', DEFAULT_TRUSTED_PROXIES),
    ).toBe('203.0.113.7');
    expect(
      await clientIp(forwarded, '172.18.0.3', DEFAULT_TRUSTED_PROXIES),
    ).toBe('172.18.0.3');
  });
});
