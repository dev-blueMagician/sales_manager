/** Live updates from the server (FR-D5): each event marks the matching data as out of date, so it reloads. */
import { useEffect } from 'react';
import type { ServerEvent } from '@sm/shared';
import { noteRestored, queryClient } from './api';

const KEYS: Record<ServerEvent['type'], string[][]> = {
  'users.changed': [['users']],
  'devices.changed': [['devices'], ['status']],
  'settings.changed': [['status'], ['store-settings']],
  'session.ended': [['status']],
  // Each topic is the first part of its queries' keys (data.ts); the home currency is also in the status.
  'data.changed': [],
  'approval.requested': [['approvals']],
  'approval.decided': [['approvals']],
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
      if (event.type === 'data.changed') {
        for (const topic of event.topics) void queryClient.invalidateQueries({ queryKey: [topic] });
        if (event.topics.includes('currencies')) void queryClient.invalidateQueries({ queryKey: ['status'] });
        // Reports and the dashboard read everything, so any change brings them up to date.
        void queryClient.invalidateQueries({ queryKey: ['reports'] });
      }
      if (event.type === 'session.ended') {
        source.close();
        if (event.reason === 'restored') noteRestored();
        void queryClient.invalidateQueries({ queryKey: ['status'] });
      }
    };
    return () => source.close();
  }, [sessionKey]);
}
