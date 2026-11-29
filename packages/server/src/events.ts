/** Live updates to the browsers over Server-Sent Events (FR-D5). */
import type { Response } from 'express';
import type { ServerEvent } from '@sm/shared';

interface Client {
  res: Response;
  sessionId: string;
  userId: number;
}

export class EventHub {
  private readonly clients = new Set<Client>();

  get size(): number {
    return this.clients.size;
  }

  /** Adds a browser's event stream; returns the function that removes it. */
  add(res: Response, sessionId: string, userId: number): () => void {
    const client: Client = { res, sessionId, userId };
    this.clients.add(client);
    return () => this.clients.delete(client);
  }

  /** Sends an event to every connected browser, or to those that match `filter`. */
  broadcast(event: ServerEvent, filter: (client: { sessionId: string; userId: number }) => boolean = () => true): void {
    const message = `event: message\ndata: ${JSON.stringify(event)}\n\n`;
    for (const client of this.clients) {
      if (filter(client)) client.res.write(message);
    }
  }

  /** Tells the browsers of these sessions that they have ended, then closes their streams. */
  endSessions(sessionIds: readonly string[], reason: Extract<ServerEvent, { type: 'session.ended' }>['reason']): void {
    if (sessionIds.length === 0) return;
    const ids = new Set(sessionIds);
    for (const client of [...this.clients]) {
      if (!ids.has(client.sessionId)) continue;
      client.res.write(`event: message\ndata: ${JSON.stringify({ type: 'session.ended', reason })}\n\n`);
      client.res.end();
      this.clients.delete(client);
    }
  }

  /** Tells every browser that its session has ended, as after a restore, and closes the streams. */
  endAll(reason: Extract<ServerEvent, { type: 'session.ended' }>['reason']): void {
    for (const client of this.clients) {
      client.res.write(`event: message\ndata: ${JSON.stringify({ type: 'session.ended', reason })}\n\n`);
      client.res.end();
    }
    this.clients.clear();
  }

  /** Ends every stream, when the server stops. */
  close(): void {
    for (const client of this.clients) client.res.end();
    this.clients.clear();
  }
}
