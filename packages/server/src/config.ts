import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export interface Config {
  dataDir: string;
  port: number;
  host: string;
  webDir: string | null;
}

/** True when running as the packaged SalesManager.exe rather than from the repository. */
export function isPackaged(): boolean {
  return Boolean((process as unknown as { pkg?: unknown }).pkg);
}

/**
 * Settings come from the environment, with these defaults:
 * - SALES_DATA_DIR: C:\ProgramData\SalesManager when packaged, else .data in the repository
 * - SALES_PORT: 5180
 * - SALES_HOST: 0.0.0.0 (every network card; the firewall rule and privateNetworkOnly limit who can connect)
 * - SALES_WEB_DIR: the built React app
 */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const packaged = isPackaged();
  // Packaged, everything is found from the exe; the source files' own location only means something in the repository.
  const repoRoot = packaged ? '' : resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
  const dataDir =
    env.SALES_DATA_DIR ?? (packaged ? join(env.ProgramData ?? 'C:\\ProgramData', 'SalesManager') : join(repoRoot, '.data'));
  const webDir = env.SALES_WEB_DIR ?? (packaged ? join(dirname(process.execPath), 'web') : join(repoRoot, 'packages', 'web', 'dist'));
  const port = Number(env.SALES_PORT ?? 5180);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error(`SALES_PORT must be a port number, not "${env.SALES_PORT}".`);
  return {
    dataDir,
    port,
    host: env.SALES_HOST ?? '0.0.0.0',
    webDir: existsSync(join(webDir, 'index.html')) ? webDir : null,
  };
}
