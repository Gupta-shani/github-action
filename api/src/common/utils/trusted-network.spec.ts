import { describe, expect, it } from 'vitest';
import { trustedNetworks } from './trusted-network.js';

describe('trustedNetworks', () => {
  const trusted = trustedNetworks('10.0.0.0/8, 192.168.1.5, ::1/128');

  it('recognises addresses inside the configured networks', () => {
    expect(trusted('10.20.30.40')).toBe(true);
    expect(trusted('192.168.1.5')).toBe(true);
    expect(trusted('::1')).toBe(true);
  });

  it('treats everything else, and a missing address, as untrusted', () => {
    expect(trusted('11.0.0.1')).toBe(false);
    expect(trusted('192.168.1.6')).toBe(false);
    expect(trusted(undefined)).toBe(false);
    expect(trusted('not-an-ip')).toBe(false);
  });

  it('trusts nothing when no network is configured', () => {
    expect(trustedNetworks('')('127.0.0.1')).toBe(false);
  });

  it('refuses a setting it cannot read, at start-up', () => {
    expect(() => trustedNetworks('10.0.0.0/8, office')).toThrow(/office/);
  });
});
