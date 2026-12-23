import { trustedNetworks } from './trusted-network.js';

/** The dev ng-serve proxy and an nginx on the same host. */
export const DEFAULT_TRUSTED_PROXIES = '127.0.0.1,::1';

/**
 * Exactly one reverse proxy (nginx / load balancer) sits in front, and only a connection from one of the listed proxy
 * addresses (TRUSTED_PROXIES) is believed: then request.ip is the last X-Forwarded-For entry that proxy added. Anyone
 * else who reaches the port directly gets their own address, whatever X-Forwarded-For they send. nginx must SET the
 * header (proxy_set_header X-Forwarded-For $remote_addr;).
 */
export function trustProxies(
  cidrs: string,
): (address: string, hop: number) => boolean {
  const isProxy = trustedNetworks(cidrs);
  return (address, hop) => hop === 0 && isProxy(address);
}
