/** Network and browser protections (FR-D7, NFR-7). */
import type { NextFunction, Request, Response } from 'express';
import { ApiError } from '../errors';

/** Strips the IPv4-mapped prefix, so "::ffff:192.168.1.5" reads as "192.168.1.5". */
function plain(address: string): string {
  return address.toLowerCase().startsWith('::ffff:') ? address.slice(7) : address;
}

export function isLoopbackAddress(address: string): boolean {
  const value = plain(address);
  return value === '::1' || /^127\.\d+\.\d+\.\d+$/.test(value);
}

/** True for loopback and the private ranges a store network uses (RFC 1918, link-local, IPv6 unique-local). */
export function isPrivateAddress(address: string): boolean {
  const value = plain(address).toLowerCase();
  if (isLoopbackAddress(value)) return true;
  const ipv4 = /^(\d+)\.(\d+)\.\d+\.\d+$/.exec(value);
  if (ipv4) {
    const first = Number(ipv4[1]);
    const second = Number(ipv4[2]);
    return first === 10 || (first === 172 && second >= 16 && second <= 31) || (first === 192 && second === 168) || (first === 169 && second === 254);
  }
  return /^fe[89ab][0-9a-f]:/.test(value) || /^f[cd][0-9a-f]{2}:/.test(value);
}

/** Refuses requests from outside the store network, as a second line behind the firewall rule. */
export function privateNetworkOnly(req: Request, res: Response, next: NextFunction): void {
  if (isPrivateAddress(req.socket.remoteAddress ?? '')) return next();
  res.status(403).type('text/plain').send('Sales Manager can only be used from the store network.');
}

export function securityHeaders(req: Request, res: Response, next: NextFunction): void {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  // Browsers ignore this header (and warn about it) on plain HTTP from another PC, so it is sent only over HTTPS.
  if (req.secure) res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; " +
      "connect-src 'self'; font-src 'self' data:; frame-ancestors 'none'; base-uri 'self'; form-action 'self'",
  );
  if (req.path.startsWith('/api/')) res.setHeader('Cache-Control', 'no-store');
  next();
}

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);
export const REQUEST_HEADER = 'x-sm-request';

/**
 * Cross-site request protection. Changes must carry the X-SM-Request header, which other sites can't add without
 * the browser asking first, and if the browser sends an Origin it must be this server. The cookies are also
 * SameSite=Strict.
 */
export function csrfCheck(req: Request, _res: Response, next: NextFunction): void {
  if (SAFE_METHODS.has(req.method)) return next();
  if (req.get(REQUEST_HEADER) !== '1') {
    return next(new ApiError(403, 'CSRF', 'This request was refused because it did not come from Sales Manager.'));
  }
  const origin = req.get('origin');
  if (origin) {
    let host = '';
    try {
      host = new URL(origin).host;
    } catch {
      host = '';
    }
    if (host !== req.get('host')) {
      return next(new ApiError(403, 'CSRF', 'This request was refused because it came from another site.'));
    }
  }
  next();
}
