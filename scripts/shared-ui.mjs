import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { resolve, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const destination = fileURLToPath(new URL('../public/vendor/ui/', import.meta.url));
const manifestURL = new URL('../shared-ui.json', import.meta.url);
const [mode, directory, ...extra] = process.argv.slice(2);
if (!['--check', '--update'].includes(mode) || extra.length || (mode === '--check' && directory))
  throw new Error('Use --check or --update [local-ui-directory]');

const source = directory ? resolve(directory) : destination;
const css = await readFile(join(source, 'ui.css'));
if (!css.length) throw new Error('Empty shared UI stylesheet');
const hash = createHash('sha256').update(css).digest('hex');

if (mode === '--update') {
  if (source !== resolve(destination)) {
    await mkdir(destination, { recursive: true });
    await writeFile(join(destination, 'ui.css'), css);
  }
  await writeFile(manifestURL, JSON.stringify({ files: { 'ui.css': hash } }, null, 2) + '\n');
  console.log('Updated local UI checksum');
} else {
  const manifest = JSON.parse(await readFile(manifestURL, 'utf8'));
  if (hash !== manifest.files['ui.css'])
    throw new Error('Shared UI checksum mismatch. Restore the bundled stylesheet or review the changes before updating.');
  console.log('Verified bundled UI');
}
