/**
 * Starts the real server for the browser tests, in a fresh .data-e2e data folder. With SM_E2E_EXE=1 it starts the
 * packaged build\package\app\SalesManager.exe instead (`npm run package -- --mock --no-installer` first), so the
 * same tests run against what the installer ships.
 */
import { spawn } from 'node:child_process';
import { existsSync, rmSync } from 'node:fs';
import { join } from 'node:path';

const dataDir = join(process.cwd(), '.data-e2e');
rmSync(dataDir, { recursive: true, force: true });
process.env.SALES_DATA_DIR = dataDir;
process.env.SALES_PORT = '5198';

if (process.env.SM_E2E_EXE === '1') {
  const exe = join(process.cwd(), 'build', 'package', 'app', 'SalesManager.exe');
  if (!existsSync(exe)) throw new Error(`${exe} is missing: run "npm run package -- --mock --no-installer" first.`);
  const server = spawn(exe, [], { stdio: 'inherit', env: process.env });
  const stop = () => server.kill();
  process.on('exit', stop);
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
  server.on('exit', (code) => process.exit(code ?? 0));
} else {
  await import('../packages/server/src/main');
}
