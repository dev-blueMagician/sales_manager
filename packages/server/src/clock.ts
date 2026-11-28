/** Time comes from a Clock, so tests can move it. */
export interface Clock {
  /** Milliseconds since 1970, UTC. */
  now(): number;
}

export const systemClock: Clock = { now: () => Date.now() };

/** The time each row was made, stored in UTC. */
export function isoUtc(ms: number): string {
  return new Date(ms).toISOString();
}

const pad = (value: number) => String(value).padStart(2, '0');

/** A business date: the local calendar date, YYYY-MM-DD. */
export function localDate(ms: number): string {
  const date = new Date(ms);
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** The UTC instant at which a local calendar date starts. */
export function startOfLocalDate(date: string): string {
  return new Date(`${date}T00:00:00`).toISOString();
}

/** The UTC instant at which the day after a local calendar date starts. */
export function endOfLocalDate(date: string): string {
  const start = new Date(`${date}T00:00:00`);
  start.setDate(start.getDate() + 1);
  return start.toISOString();
}
