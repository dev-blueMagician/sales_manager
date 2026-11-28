/**
 * The idle lock in the browser (FR-A6): locks after the set minutes without input, and Ctrl+L locks at once. While
 * someone is typing, it tells the server at most once a minute, so the server's own idle check agrees.
 */
import { useEffect, useRef } from 'react';
import { api, refreshStatus } from './api';

const INPUT_EVENTS = ['keydown', 'mousedown', 'mousemove', 'wheel', 'touchstart'] as const;

export async function lockNow(): Promise<void> {
  try {
    await api.post('/auth/lock');
  } finally {
    await refreshStatus();
  }
}

export function useIdleLock(minutes: number, active: boolean): void {
  const lastInput = useRef(Date.now());
  const lastPing = useRef(Date.now());

  useEffect(() => {
    if (!active) return undefined;
    lastInput.current = Date.now();
    const onInput = () => {
      lastInput.current = Date.now();
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.ctrlKey && !event.altKey && event.key.toLowerCase() === 'l') {
        event.preventDefault();
        void lockNow();
      }
    };
    for (const name of INPUT_EVENTS) window.addEventListener(name, onInput, { passive: true });
    window.addEventListener('keydown', onKey);
    const timer = window.setInterval(() => {
      const now = Date.now();
      if (now - lastInput.current > minutes * 60_000) {
        void lockNow();
      } else if (lastInput.current > lastPing.current && now - lastPing.current > 60_000) {
        lastPing.current = now;
        void api.post('/auth/activity').catch(() => undefined);
      }
    }, 10_000);
    return () => {
      for (const name of INPUT_EVENTS) window.removeEventListener(name, onInput);
      window.removeEventListener('keydown', onKey);
      window.clearInterval(timer);
    };
  }, [minutes, active]);
}
