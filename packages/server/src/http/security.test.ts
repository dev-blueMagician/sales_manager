import { describe, expect, it } from 'vitest';
import { isLoopbackAddress, isPrivateAddress } from './security';

describe('network addresses (FR-D7)', () => {
  it('accepts loopback and the private ranges of a store network', () => {
    for (const address of ['127.0.0.1', '::1', '::ffff:127.0.0.1', '10.0.0.5', '172.16.0.1', '172.31.255.255', '192.168.1.20', '::ffff:192.168.0.7', '169.254.10.1', 'fe80::1', 'fd12:3456::1']) {
      expect(isPrivateAddress(address)).toBe(true);
    }
  });

  it('refuses public addresses', () => {
    for (const address of ['8.8.8.8', '172.32.0.1', '172.15.0.1', '192.169.1.1', '::ffff:1.2.3.4', '2001:4860::8888', '']) {
      expect(isPrivateAddress(address)).toBe(false);
    }
  });

  it('knows which addresses are the PC itself', () => {
    expect(isLoopbackAddress('127.0.0.1')).toBe(true);
    expect(isLoopbackAddress('::ffff:127.0.0.1')).toBe(true);
    expect(isLoopbackAddress('::1')).toBe(true);
    expect(isLoopbackAddress('192.168.1.2')).toBe(false);
  });
});
