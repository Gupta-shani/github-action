import { BlockList, isIP } from 'node:net';

/** Whether an address is inside one of the configured networks ("10.0.0.0/8,::1/128"). An unreadable entry is a start-up error. */
export function trustedNetworks(
  cidrs: string,
): (ip: string | undefined) => boolean {
  const list = new BlockList();
  for (const entry of cidrs
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean)) {
    const [address, prefix] = entry.split('/');
    const family = isIP(address ?? '');
    if (!family) {
      throw new Error(`TRUSTED_NETWORKS: "${entry}" is not an IP network`);
    }
    const type = family === 4 ? 'ipv4' : 'ipv6';
    if (prefix === undefined) {
      list.addAddress(address!, type);
    } else {
      list.addSubnet(address!, Number(prefix), type);
    }
  }
  return (ip) => {
    const family = isIP(ip ?? '');
    return family !== 0 && list.check(ip!, family === 4 ? 'ipv4' : 'ipv6');
  };
}
