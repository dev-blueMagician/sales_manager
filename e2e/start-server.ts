/** Starts the real server for the browser tests, in a fresh .data-e2e data folder. */
import { rmSync } from 'node:fs';
import { join } from 'node:path';

const dataDir = join(process.cwd(), '.data-e2e');
rmSync(dataDir, { recursive: true, force: true });
process.env.SALES_DATA_DIR = dataDir;
process.env.SALES_PORT = '5198';

await import('../packages/server/src/main');
