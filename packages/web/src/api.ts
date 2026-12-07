/** Calls to the Sales Manager API. Every change carries X-SM-Request, which the server requires (NFR-7). */
import { QueryClient, QueryCache, MutationCache, useQuery } from '@tanstack/react-query';
import type { ApiErrorBody, ApiErrorCode, StatusResponse } from '@sm/shared';
import i18n from './i18n';

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: ApiErrorCode | 'OFFLINE',
    message: string,
    readonly details?: { fields?: Record<string, string>; retryAfterSeconds?: number; reason?: string },
  ) {
    super(message);
  }
}

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  let response: Response;
  const file = body instanceof Blob;
  try {
    response = await fetch(`/api${path}`, {
      method,
      credentials: 'same-origin',
      // The server answers its messages in the screen's language.
      headers: { 'X-SM-Request': '1', 'X-SM-Language': i18n.language, ...(body === undefined ? {} : { 'Content-Type': file ? 'application/octet-stream' : 'application/json' }) },
      body: body === undefined ? undefined : file ? body : JSON.stringify(body),
    });
  } catch {
    throw new ApiError(0, 'OFFLINE', i18n.t('errors.offline'));
  }
  const text = await response.text();
  let data: unknown = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = null;
  }
  if (!response.ok) {
    const error = (data as ApiErrorBody | null)?.error;
    throw new ApiError(response.status, error?.code ?? 'INTERNAL', error?.message ?? i18n.t('errors.unexpected'), error?.details as ApiError['details']);
  }
  return data as T;
}

export const api = {
  get: <T>(path: string) => call<T>('GET', path),
  post: <T = { ok: true }>(path: string, body: unknown = {}) => call<T>('POST', path, body),
  put: <T = { ok: true }>(path: string, body: unknown) => call<T>('PUT', path, body),
  patch: <T = { ok: true }>(path: string, body: unknown) => call<T>('PATCH', path, body),
  delete: <T = { ok: true }>(path: string) => call<T>('DELETE', path),
  /** Sends a file's bytes as the body, such as a backup to restore. */
  upload: <T>(path: string, file: Blob) => call<T>('POST', path, file),
};

/** Errors that mean the screen itself must change: the gate in App.tsx reads the new status and shows the right page. */
const STATUS_CODES = new Set(['NOT_SIGNED_IN', 'LOCKED', 'DEVICE_NOT_REGISTERED', 'PASSWORD_CHANGE_REQUIRED', 'LICENCE_REQUIRED']);

function onError(error: unknown) {
  if (error instanceof ApiError && STATUS_CODES.has(error.code)) void queryClient.invalidateQueries({ queryKey: ['status'] });
}

export const queryClient = new QueryClient({
  queryCache: new QueryCache({ onError }),
  mutationCache: new MutationCache({ onError }),
  defaultOptions: {
    queries: {
      retry: (count, error) => !(error instanceof ApiError && error.status >= 400 && error.status < 500) && count < 2,
      refetchOnWindowFocus: true,
      staleTime: 10_000,
    },
  },
});

export function useStatus() {
  return useQuery({ queryKey: ['status'], queryFn: () => api.get<StatusResponse>('/status'), staleTime: 0, refetchInterval: 60_000 });
}

const RESTORED_KEY = 'sm.restored';

/**
 * After a restore everyone is signed out and nothing cached is true any more: the sign-in page then says why. Kept in
 * session storage, so it survives the reload the browser may make.
 */
export function noteRestored(): void {
  try {
    sessionStorage.setItem(RESTORED_KEY, '1');
  } catch {
    // Storage is off; the sign-in page just doesn't explain.
  }
  void queryClient.resetQueries();
}

export function takeRestoredNote(): boolean {
  try {
    const noted = sessionStorage.getItem(RESTORED_KEY) === '1';
    sessionStorage.removeItem(RESTORED_KEY);
    return noted;
  } catch {
    return false;
  }
}

export function refreshStatus(): Promise<void> {
  return queryClient.invalidateQueries({ queryKey: ['status'] });
}
