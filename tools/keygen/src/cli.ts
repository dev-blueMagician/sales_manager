import { createInterface } from 'node:readline';
import { LicenceError } from '@sm/licence';
import { runKeygen, UsageError, type KeygenIo } from './keygen';

/** Reads a line without echoing it when stdin is a terminal. */
function askPassphrase(prompt: string): Promise<string> {
  const stdin = process.stdin;
  if (!stdin.isTTY) {
    const rl = createInterface({ input: stdin, output: process.stdout, terminal: false });
    process.stdout.write(prompt);
    return new Promise((resolve) =>
      rl.once('line', (line) => {
        rl.close();
        resolve(line);
      }),
    );
  }
  return new Promise((resolve, reject) => {
    process.stdout.write(prompt);
    let text = '';
    stdin.setRawMode(true);
    stdin.resume();
    stdin.setEncoding('utf8');
    const onData = (chunk: string) => {
      for (const char of chunk) {
        if (char === '\r' || char === '\n') {
          stdin.setRawMode(false);
          stdin.pause();
          stdin.off('data', onData);
          process.stdout.write('\n');
          resolve(text);
          return;
        }
        if (char === '\u0003') {
          stdin.setRawMode(false);
          reject(new UsageError('Cancelled.'));
          return;
        }
        if (char === '\u0008' || char === '\u007f') text = text.slice(0, -1);
        else text += char;
      }
    };
    stdin.on('data', onData);
  });
}

const io: KeygenIo = {
  out: (text) => process.stdout.write(text + '\n'),
  err: (text) => process.stderr.write(text + '\n'),
  askPassphrase,
  env: process.env,
  now: () => new Date(),
};

runKeygen(process.argv.slice(2), io).then(
  (code) => process.exit(code),
  (error: unknown) => {
    if (error instanceof UsageError || error instanceof LicenceError) {
      io.err(error.message);
      process.exit(2);
    }
    throw error;
  },
);
