/**
 * The vendor's public key (FR-L6). SMKeygen prints the line to put here when it creates a key pair.
 *
 * The all-"A" placeholder is an all-zero key, which accepts no licence key at all.
 *
 * MOCK: this is the development key pair in /SMKeygen (passphrase "mock-vendor-passphrase-2026"), committed so the
 * project can be activated from the repository alone. Replace it with a real key pair before the app goes to a store.
 */
export const VENDOR_PUBLIC_KEY_PLACEHOLDER = 'A'.repeat(43);

export const VENDOR_PUBLIC_KEY: string = 'BFHDUdtvnWvOfIAFmRxmIpaaqXPl6tEJULVXZdgIrhM';
