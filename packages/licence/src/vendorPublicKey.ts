/**
 * The vendor's public key (FR-L6).
 *
 * The all-"A" placeholder is an all-zero key, which accepts no licence key at all.
 *
 * MOCK: this is the development key pair in /SMKeygen (passphrase "mock-vendor-passphrase-2026"), committed so the
 * project can be activated, developed and tested from the repository alone. A store never gets it: the release
 * build (`npm run package`, tools/package) puts the vendor's real public key in its place, from
 * Documents\SMKeygen\vendor_public_key.txt, and refuses to build with this one unless asked to (`--mock`).
 * Keep the line below exactly as it is: the build looks for it.
 */
export const VENDOR_PUBLIC_KEY_PLACEHOLDER = 'A'.repeat(43);

export const VENDOR_PUBLIC_KEY: string = 'BFHDUdtvnWvOfIAFmRxmIpaaqXPl6tEJULVXZdgIrhM';
