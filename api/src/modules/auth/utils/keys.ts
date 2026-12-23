import { hkdfSync } from 'node:crypto';

/**
 * One purpose, one key. Every key is derived from the configured secret with a label, so a value signed for one purpose
 * (a one-time password hash, say) can never be replayed as another (an access token).
 */
export function deriveKey(secret: string, purpose: string): Buffer {
  return Buffer.from(hkdfSync('sha256', secret, 'gis-portal', purpose, 32));
}

export const JWT_ISSUER = 'gis-portal';
export const JWT_AUDIENCE = 'gis-portal-api';
