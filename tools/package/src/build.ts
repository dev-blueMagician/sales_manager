/**
 * Builds Sales Manager for the main PC (Phase 7, section 15): the web app, one SalesManager.exe with Node 18 inside,
 * the SQLite module beside it, the Windows service wrapper, and the installer.
 *
 *   npm run package                       the vendor's real public key, from Documents\SMKeygen
 *   npm run package -- --vendor-key <file>  the public key from another file (SMKeygen's vendor_public_key.txt)
 *   npm run package -- --mock             the mock development key: for trying the installer, never for a store
 *   npm run package -- --no-installer     stop after build\package\app (no Inno Setup needed)
 *
 * The server is bundled with esbuild. The licence code is obfuscated as it is bundled (FR-L8). @yao-pkg/pkg then
 * packs the bundle with Node 18 into one exe, compiled to V8 bytecode. pkg downloads its Node 18 base once, into
 * %USERPROFILE%\.pkg-cache; WinSW and Inno Setup are found as described in tools/package/README.md.
 */
import { execFileSync } from 'node:child_process';
import { copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { build, transform, type Plugin } from 'esbuild';
import JavaScriptObfuscator from 'javascript-obfuscator';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const OUT = join(ROOT, 'build', 'package');
const APP = join(OUT, 'app');
const TOOLS = join(ROOT, 'tools', 'package');
const MOCK_KEY_FILE = join(ROOT, 'SMKeygen', 'vendor_public_key.txt');
const KEY_SOURCE = join(ROOT, 'packages', 'licence', 'src', 'vendorPublicKey.ts');
/** The licence check (FR-L8): these files are obfuscated as they are bundled. */
const OBFUSCATED = [join(ROOT, 'packages', 'licence', 'src'), join(ROOT, 'packages', 'server', 'src', 'services', 'licence.ts')];

const { values } = parseArgs({
  options: {
    'vendor-key': { type: 'string' },
    mock: { type: 'boolean', default: false },
    'no-installer': { type: 'boolean', default: false },
    'skip-web': { type: 'boolean', default: false },
  },
});

function step(text: string): void {
  console.log(`\n== ${text}`);
}

function run(command: string, args: string[], cwd = ROOT): void {
  execFileSync(command, args, { cwd, stdio: 'inherit', shell: process.platform === 'win32' && !command.endsWith('.exe') });
}

/** The public key the build accepts licence keys from. */
function vendorKey(): { key: string; mock: boolean } {
  const mockKey = readFileSync(MOCK_KEY_FILE, 'utf8').trim();
  if (values.mock) return { key: mockKey, mock: true };
  const file = values['vendor-key'] ?? join(homedir(), 'Documents', 'SMKeygen', 'vendor_public_key.txt');
  if (!existsSync(file)) {
    throw new Error(
      `No vendor public key at ${file}.\n` +
        'Create the real key pair once with "npm run keygen -- init" (see SMKeygen/README.md), or pass --vendor-key <file>.\n' +
        'To try the installer with the mock development key, pass --mock (such a build must never go to a store).',
    );
  }
  const key = readFileSync(file, 'utf8').trim();
  if (!/^[A-Za-z0-9_-]{43}$/.test(key)) throw new Error(`${file} doesn't hold a public key from SMKeygen.`);
  if (key === mockKey) throw new Error(`${file} holds the mock development key. Pass --mock to build with it on purpose.`);
  return { key, mock: false };
}

/** Puts the vendor's public key in place of the mock one, which is the only key in the repository. */
function withVendorKey(source: string, key: string): string {
  const mockKey = readFileSync(MOCK_KEY_FILE, 'utf8').trim();
  const literal = `export const VENDOR_PUBLIC_KEY: string = '${mockKey}';`;
  if (!source.includes(literal)) throw new Error(`${KEY_SOURCE} no longer holds the line ${literal}`);
  return source.replace(literal, () => `export const VENDOR_PUBLIC_KEY: string = '${key}';`);
}

/**
 * The licence code (FR-L8): each file is turned into JavaScript, then obfuscated, as it is bundled. The key file is
 * one of them, so the vendor's key goes in here too (esbuild runs one onLoad per file).
 */
function licencePlugin(key: string): Plugin {
  const isLicenceFile = (path: string) => OBFUSCATED.some((target) => path === target || path.startsWith(target + '\\') || path.startsWith(target + '/'));
  return {
    name: 'licence',
    setup(context) {
      context.onLoad({ filter: /\.ts$/ }, async (args) => {
        const path = resolve(args.path);
        if (!isLicenceFile(path) || path.endsWith('.test.ts')) return undefined;
        let source = readFileSync(path, 'utf8');
        if (path === KEY_SOURCE) source = withVendorKey(source, key);
        const js = await transform(source, { loader: 'ts', format: 'esm', target: 'node18' });
        const obfuscated = JavaScriptObfuscator.obfuscate(js.code, {
          target: 'node',
          sourceType: 'module',
          compact: true,
          controlFlowFlattening: true,
          controlFlowFlatteningThreshold: 0.75,
          deadCodeInjection: true,
          deadCodeInjectionThreshold: 0.3,
          identifierNamesGenerator: 'hexadecimal',
          renameGlobals: false,
          selfDefending: false,
          stringArray: true,
          stringArrayEncoding: ['base64'],
          stringArrayThreshold: 1,
          splitStrings: true,
          splitStringsChunkLength: 6,
          transformObjectKeys: true,
          numbersToExpressions: true,
        });
        obfuscatedFiles.add(path);
        return { contents: obfuscated.getObfuscatedCode(), loader: 'js', resolveDir: dirname(path) };
      });
    },
  };
}

const obfuscatedFiles = new Set<string>();

async function bundleServer(key: string, version: string): Promise<void> {
  await build({
    entryPoints: [join(ROOT, 'packages', 'server', 'src', 'main.ts')],
    outfile: join(APP, 'server.cjs'),
    bundle: true,
    platform: 'node',
    target: 'node18',
    format: 'cjs',
    minify: true,
    legalComments: 'none',
    // The bundle is CommonJS, which has no import.meta; config.ts only uses it outside the exe.
    define: { __SM_VERSION__: JSON.stringify(version), 'import.meta.url': '__sm_import_meta_url' },
    banner: { js: 'var __sm_import_meta_url = require("url").pathToFileURL(__filename).href;' },
    plugins: [licencePlugin(key)],
    logLevel: 'warning',
  });
  // The key file and the licence service went through the obfuscator, and the mock key is gone.
  for (const required of [KEY_SOURCE, OBFUSCATED[1]!]) {
    if (!obfuscatedFiles.has(required)) throw new Error(`${required} was not obfuscated.`);
  }
  const mockKey = readFileSync(MOCK_KEY_FILE, 'utf8').trim();
  if (key !== mockKey && readFileSync(join(APP, 'server.cjs'), 'utf8').includes(mockKey)) throw new Error('The mock key is still in the bundle.');
  console.log(`Obfuscated: ${[...obfuscatedFiles].map((path) => path.slice(ROOT.length + 1)).join(', ')}`);
}

async function main(): Promise<void> {
  const version = (JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as { version: string }).version;
  const { key, mock } = vendorKey();
  const label = mock ? `${version}-MOCK-KEY` : version;
  console.log(`Sales Manager ${label}`);
  if (mock) console.warn('WARNING: built with the mock development key. Anyone with the repository can issue keys for it. Never give it to a store.');

  rmSync(OUT, { recursive: true, force: true });
  mkdirSync(APP, { recursive: true });

  if (!values['skip-web']) {
    step('Building the web app');
    run('npm', ['run', 'build']);
  }
  cpSync(join(ROOT, 'packages', 'web', 'dist'), join(APP, 'web'), { recursive: true });

  step('Bundling the server, with the licence code obfuscated');
  await bundleServer(key, label);

  step('Packing SalesManager.exe with Node 18');
  run(process.execPath, [join(ROOT, 'node_modules', '@yao-pkg', 'pkg', 'lib-es5', 'bin.js'), join(APP, 'server.cjs'), '--targets', 'node18-win-x64', '--output', join(APP, 'SalesManager.exe'), '--no-native-build']);
  rmSync(join(APP, 'server.cjs'));
  copyFileSync(join(ROOT, 'node_modules', 'better-sqlite3', 'build', 'Release', 'better_sqlite3.node'), join(APP, 'better_sqlite3.node'));

  step('The Windows service and the scripts');
  const winsw = join(TOOLS, 'vendor', 'WinSW-x64.exe');
  if (existsSync(winsw)) copyFileSync(winsw, join(APP, 'SalesManagerService.exe'));
  else console.warn(`WinSW is not in ${winsw}: the installer can't be made without it (see tools/package/README.md).`);
  for (const file of ['SalesManagerService.xml', 'setup-main-pc.ps1', 'remove-main-pc.ps1']) copyFileSync(join(TOOLS, 'files', file), join(APP, file));
  writeFileSync(join(APP, 'version.txt'), `Sales Manager ${label}\r\nBuilt ${new Date().toISOString()}\r\n`);

  if (values['no-installer']) {
    console.log(`\nDone: ${APP}`);
    return;
  }
  step('Making the installer with Inno Setup');
  const iscc = [
    process.env.ISCC,
    join(homedir(), 'tools', 'InnoSetup6', 'ISCC.exe'),
    join(process.env.LOCALAPPDATA ?? '', 'Programs', 'Inno Setup 6', 'ISCC.exe'),
    'C:\\Program Files (x86)\\Inno Setup 6\\ISCC.exe',
    'C:\\Program Files\\Inno Setup 6\\ISCC.exe',
  ].find((path): path is string => Boolean(path) && existsSync(path!));
  if (!iscc) throw new Error('Inno Setup 6 (ISCC.exe) was not found. Install it, or set ISCC to its path (see tools/package/README.md).');
  if (!existsSync(winsw)) throw new Error(`WinSW is not in ${winsw}.`);
  run(iscc, [`/DAppVersion=${version}`, `/DAppLabel=${label}`, `/DAppDir=${APP}`, `/O${OUT}`, join(TOOLS, 'installer.iss')]);
  console.log(`\nDone: ${join(OUT, `SalesManager-Setup-${label}.exe`)}`);
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
