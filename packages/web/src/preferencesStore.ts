/**
 * The browser's last language and appearance, so the sign-in page (and an account that hasn't chosen yet) looks as
 * this PC was last used. An account's own choice is kept on the server.
 */
import { DEFAULT_PREFERENCES, readPreferences, type Preferences } from '@sm/shared';

const STORAGE_KEY = 'sm.preferences';

export function storedPreferences(): Preferences {
  try {
    return readPreferences(JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}'));
  } catch {
    return DEFAULT_PREFERENCES;
  }
}

export function rememberPreferences(preferences: Preferences): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(preferences));
  } catch {
    // Storage is off: the sign-in page just starts in the standard look.
  }
}
