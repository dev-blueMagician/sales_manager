/**
 * Who is asking: every API request gets `req.ctx` with its device, session and user. Guards then refuse what the
 * request may not do.
 */
import type { CookieOptions, NextFunction, Request, RequestHandler, Response } from 'express';
import { can, type Permission, type UserPermissionSettings } from '@sm/shared';
import { ApiError } from '../errors';
import type { Actor } from '../services/audit';
import { findDevice, registerMainDevice, touchDevice, type DeviceRow } from '../services/devices';
import { endSession, findSession, hashToken, lockSession, newToken, touchSession, type SessionRow } from '../services/sessions';
import { getStoreSettings, getUserPermissions } from '../services/settings';
import { getUser, type UserRow } from '../services/users';
import type { AppDeps } from './deps';
import { isLoopbackAddress } from './security';

export const DEVICE_COOKIE = 'sm_device';
export const SESSION_COOKIE = 'sm_session';
const TEN_YEARS_MS = 10 * 365 * 24 * 60 * 60 * 1000;

export interface RequestContext {
  deviceToken: string;
  deviceTokenHash: string;
  device: DeviceRow | null;
  isLoopback: boolean;
  session: SessionRow | null;
  user: UserRow | null;
  /** What the Admin has allowed Users to do (FR-A3). */
  permissions: UserPermissionSettings;
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      ctx: RequestContext;
    }
  }
}

export function cookieOptions(req: Request, maxAge?: number): CookieOptions {
  return { httpOnly: true, sameSite: 'strict', secure: req.secure, path: '/', ...(maxAge ? { maxAge } : {}) };
}

export function actorOf(req: Request): Actor {
  return { userId: req.ctx.user?.id ?? null, deviceId: req.ctx.device?.id ?? null };
}

/** Reads the device cookie, giving the browser one if it has none, and registers the main PC's own browsers. */
export function deviceContext(deps: AppDeps): RequestHandler {
  const isLoopback = deps.isLoopback ?? ((req: Request) => isLoopbackAddress(req.socket.remoteAddress ?? ''));
  return (req, res, next) => {
    let token = req.cookies?.[DEVICE_COOKIE] as unknown;
    if (typeof token !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(token)) {
      token = newToken();
      res.cookie(DEVICE_COOKIE, token, cookieOptions(req, TEN_YEARS_MS));
    }
    const deviceToken = token as string;
    const deviceTokenHash = hashToken(deviceToken);
    const loopback = isLoopback(req);
    let device = findDevice(deps.db, deviceTokenHash) ?? null;
    if (!device && loopback && deps.licence.licensed) device = registerMainDevice(deps.db, deps.clock, deviceTokenHash);
    if (device) touchDevice(deps.db, deps.clock, device);
    req.ctx = { deviceToken, deviceTokenHash, device, isLoopback: loopback, session: null, user: null, permissions: {} };
    next();
  };
}

/** Reads the session cookie. A session only counts on the device it was made on, and locks once it has been idle. */
export function sessionContext(deps: AppDeps): RequestHandler {
  return (req, _res, next) => {
    const token = req.cookies?.[SESSION_COOKIE] as unknown;
    if (typeof token !== 'string') return next();
    const now = deps.clock.now();
    const session = findSession(deps.db, token, now);
    if (!session || session.device_token_hash !== req.ctx.deviceTokenHash) return next();
    const user = getUser(deps.db, session.user_id);
    const deviceGone = session.device_id !== null && req.ctx.device?.id !== session.device_id;
    if (!user || user.active !== 1 || deviceGone) {
      endSession(deps.db, session.id, now);
      return next();
    }
    const idleMs = getStoreSettings(deps.db).idleLockMinutes * 60_000;
    if (session.locked === 0 && now - session.last_active_at > idleMs) {
      lockSession(deps.db, session.id);
      session.locked = 1;
    }
    req.ctx.session = session;
    req.ctx.user = user;
    if (user.role !== 'admin') req.ctx.permissions = getUserPermissions(deps.db);
    next();
  };
}

const LICENCE_FREE = new Set(['GET /status', 'GET /licence', 'POST /licence/activate']);

/** Without a valid licence, only the activation calls work (FR-L2). */
export function licenceGate(deps: AppDeps): RequestHandler {
  return (req, _res, next) => {
    if (deps.licence.licensed || LICENCE_FREE.has(`${req.method} ${req.path}`)) return next();
    next(new ApiError(403, 'LICENCE_REQUIRED', 'Sales Manager needs a licence key for this PC.'));
  };
}

/** Counts a change as activity, for the idle lock. */
export function activityTracker(deps: AppDeps): RequestHandler {
  return (req, _res, next) => {
    const session = req.ctx.session;
    if (session && session.locked === 0 && req.method !== 'GET') touchSession(deps.db, session.id, deps.clock.now());
    next();
  };
}

export interface GuardOptions {
  /** Also allowed while the screen is locked. */
  allowLocked?: boolean;
  /** Also allowed for an Admin signed in on a device that isn't registered yet. */
  allowUnregistered?: boolean;
  /** Also allowed before a required password change. */
  allowPasswordChange?: boolean;
}

/** Requires a signed-in session, and the permission if given. */
export function guard(permission?: Permission, options: GuardOptions = {}): RequestHandler {
  return (req: Request, _res: Response, next: NextFunction) => {
    const { session, user } = req.ctx;
    if (!session || !user) return next(new ApiError(401, 'NOT_SIGNED_IN', 'Please sign in.'));
    if (session.locked === 1 && !options.allowLocked) return next(new ApiError(423, 'LOCKED', 'The screen is locked.'));
    if (session.device_id === null && !options.allowUnregistered) {
      return next(new ApiError(403, 'DEVICE_NOT_REGISTERED', 'Register this device first.'));
    }
    if (user.must_change_password === 1 && !options.allowPasswordChange) {
      return next(new ApiError(403, 'PASSWORD_CHANGE_REQUIRED', 'Choose a new password first.'));
    }
    if (permission && !can(user.role, permission, req.ctx.permissions)) return next(new ApiError(403, 'FORBIDDEN', "You don't have permission to do that."));
    next();
  };
}
