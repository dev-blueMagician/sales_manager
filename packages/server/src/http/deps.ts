import type { Request } from 'express';
import type { Clock } from '../clock';
import type { Db } from '../db/database';
import type { EventHub } from '../events';
import type { ImageStore } from '../services/images';
import type { LicenceService } from '../services/licence';

export interface AppDeps {
  db: Db;
  licence: LicenceService;
  clock: Clock;
  events: EventHub;
  /** Product and customer photos, in the data folder. */
  images: ImageStore;
  /** Folder of the built React app, served at /; null in development, where Vite serves it. */
  webDir?: string | null;
  /** True if the request comes from the main PC itself. Tests replace it to act as the clerk's PC. */
  isLoopback?: (req: Request) => boolean;
}
