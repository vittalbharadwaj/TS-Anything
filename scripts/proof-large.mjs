import { fileURLToPath } from 'node:url';
import { execa } from 'execa';

const runner = fileURLToPath(new URL('../proofs/v02/run.py', import.meta.url));
const names = ['snowball', 'pako', 'go-stemmers', 'brotli', 'base58', 'range'];
const args = process.argv.slice(2);
if (args.includes('--help') || args.includes('-h')) {
  console.log(
    'pnpm proof:large [NAME] [--cache DIR] [--exchanges COUNT] [--keep]\n' +
      names.join(', '),
  );
  process.exit(0);
}
const selection =
  args.length && !args[0].startsWith('-') ? [args.shift()] : names;
for (const name of selection) {
  await execa(
    process.platform === 'win32' ? 'python' : 'python3',
    [runner, name, ...args],
    { stdio: 'inherit' },
  );
}
