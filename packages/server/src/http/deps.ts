import type { Request } from 'express';
import type { Clock } from '../clock';
import type { Db } from '../db/database';
import type { EventHub } from '../events';
import type { BackupService } from '../services/backups';
import type { ImageStore } from '../services/images';
import type { TrainingService } from '../services/training';
import type { LicenceService } from '../services/licence';

export interface AppDeps {
  db: Db;
  licence: LicenceService;
  clock: Clock;
  events: EventHub;
  /** Product and customer photos, in the data folder. */
  images: ImageStore;
  /** Backups and restore (section 13); absent in tests that don't need them. */
  backups?: BackupService;
  /** The training copy the Admin can make (FR-B5), served beside the real store. */
  trainingCopy?: TrainingService;
  /** True for the training copy's own app. */
  training?: boolean;
  /** Folder of the built React app, served at /; null in development, where Vite serves it. */
  webDir?: string | null;
  /** True if the request comes from the main PC itself. Tests replace it to act as the clerk's PC. */
  isLoopback?: (req: Request) => boolean;
}
