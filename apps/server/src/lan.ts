import { networkInterfaces } from 'node:os';
import type { AddressInfo } from 'node:net';
import type { SessionInfo } from '@ww/shared';

export function isHostAddress(address: string | undefined): boolean {
  return address === '127.0.0.1' || address === '::1' || address === '::ffff:127.0.0.1';
}

export function lanInfo(address: AddressInfo | string | null): SessionInfo['lan'] {
  if (!address || typeof address === 'string' || isHostAddress(address.address) || /^(?:::ffff:)?127\./u.test(address.address)) {
    return { reachable: false, urls: [] };
  }
  const wildcard = address.address === '0.0.0.0' || address.address === '::';
  const addresses = wildcard ? Object.values(networkInterfaces()).flatMap((entries) =>
    (entries ?? []).filter((entry) => entry.family === 'IPv4' && !entry.internal).map((entry) => entry.address),
  ) : [address.address];
  return { reachable: true, urls: [...new Set(addresses)].map((ip) => `http://${ip.includes(':') ? `[${ip}]` : ip}:${address.port}`) };
}
