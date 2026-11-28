/** Shapes of API responses that the browser and the server both rely on. */
import type { Role } from './permissions';

export interface ApiErrorBody {
  error: {
    code: ApiErrorCode;
    message: string;
    details?: unknown;
  };
}

export type ApiErrorCode =
  | 'VALIDATION'
  | 'NOT_FOUND'
  | 'CONFLICT'
  | 'FORBIDDEN'
  | 'LICENCE_REQUIRED'
  | 'NOT_SIGNED_IN'
  | 'LOCKED'
  | 'DEVICE_NOT_REGISTERED'
  | 'PASSWORD_CHANGE_REQUIRED'
  | 'SEATS_FULL'
  | 'INVALID_CREDENTIALS'
  | 'TOO_MANY_ATTEMPTS'
  | 'MAIN_PC_ONLY'
  | 'CSRF'
  | 'NETWORK_NOT_ALLOWED'
  | 'INTERNAL';

export interface LicenceInfo {
  machineCode: string;
  licensed: boolean;
  reason: 'none' | 'malformed' | 'signature' | 'machine' | 'expired' | 'unreadable' | null;
  seats: number | null;
  customer: string | null;
  expires: string | null;
}

export interface SessionUser {
  id: number;
  username: string;
  displayName: string;
  role: Role;
}

export interface StatusResponse {
  licence: LicenceInfo;
  firstRunNeeded: boolean;
  storeName: string | null;
  isMainPc: boolean;
  device: { registered: boolean; id: number | null; name: string | null };
  session: null | {
    user: SessionUser;
    locked: boolean;
    mustChangePassword: boolean;
  };
  idleLockMinutes: number;
}

export interface UserSummary extends SessionUser {
  active: boolean;
  mustChangePassword: boolean;
  hasPin: boolean;
  createdAt: string;
}

export interface DeviceSummary {
  id: number;
  name: string;
  isMain: boolean;
  registeredAt: string;
  lastSeenAt: string | null;
  isCurrent: boolean;
}

export interface DevicesResponse {
  seats: number;
  used: number;
  devices: DeviceSummary[];
  /** Addresses the clerk's PC can open, such as http://192.168.1.20:5180 (FR-D7). */
  addresses: string[];
}

export interface AuditEntry {
  id: number;
  at: string;
  userId: number | null;
  username: string | null;
  deviceName: string | null;
  action: string;
  entity: string | null;
  entityId: string | null;
  details: Record<string, unknown>;
}

export interface AuditResponse {
  total: number;
  entries: AuditEntry[];
}

/** Messages sent to browsers over Server-Sent Events (FR-D5). */
export type ServerEvent =
  | { type: 'users.changed' }
  | { type: 'devices.changed' }
  | { type: 'settings.changed' }
  | { type: 'session.ended'; reason: 'signed_out' | 'device_removed' | 'user_changed' | 'password_changed' };
