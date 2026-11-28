import type { KeyObject } from 'node:crypto';
import { publicKeyFromText } from './keys';
import { VENDOR_PUBLIC_KEY, VENDOR_PUBLIC_KEY_PLACEHOLDER } from './vendorPublicKey';

export * from './machineCode';
export * from './keys';
export { VENDOR_PUBLIC_KEY, VENDOR_PUBLIC_KEY_PLACEHOLDER };

/** The public key built into this build, or null while it is still the placeholder (then no key is accepted). */
export function builtInPublicKey(): KeyObject | null {
  return VENDOR_PUBLIC_KEY === VENDOR_PUBLIC_KEY_PLACEHOLDER ? null : publicKeyFromText(VENDOR_PUBLIC_KEY);
}
