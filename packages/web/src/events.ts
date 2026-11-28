/** Live updates from the server (FR-D5): each event marks the matching data as out of date, so it reloads. */
import { useEffect } from 'react';
import type { ServerEvent } from '@sm/shared';
import { queryClient } from './api';

const KEYS: Record<ServerEvent['type'], string[][]> = {
  'users.changed': [['users']],
  'devices.changed': [['devices'], ['status']],
  'settings.changed': [['status'], ['store-settings']],
  'session.ended': [['status']],
};

export function useServerEvents(sessionKey: string | null): void {
  useEffect(() => {
    if (!sessionKey) return undefined;
    const source = new EventSource('/api/events');
    source.onmessage = (message: MessageEvent<string>) => {
      let event: ServerEvent;
      try {
        event = JSON.parse(message.data) as ServerEvent;
      } catch {
        return;
      }
      for (const queryKey of KEYS[event.type] ?? []) void queryClient.invalidateQueries({ queryKey });
      if (event.type === 'session.ended') source.close();
    };
    return () => source.close();
  }, [sessionKey]);
}
