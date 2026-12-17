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
// Read both files before replacing either part of the bundled copy.
const files = await Promise.all(['ui.css', 'LICENSE'].map(async name => {
  const content = await readFile(join(source, name));
  if (!content.length) throw new Error('Empty shared UI file: ' + name);
  return [name, content];
}));
const hashes = Object.fromEntries(files.map(([name, content]) =>
  [name, createHash('sha256').update(content).digest('hex')]));

if (mode === '--update') {
  if (source !== resolve(destination)) {
    await mkdir(destination, { recursive: true });
    for (const [name, content] of files) await writeFile(join(destination, name), content);
  }
  await writeFile(manifestURL, JSON.stringify({ files: hashes }, null, 2) + '\n');
  console.log('Updated local UI checksums');
} else {
  const manifest = JSON.parse(await readFile(manifestURL, 'utf8'));
  for (const [name, hash] of Object.entries(hashes)) {
    if (hash !== manifest.files[name])
      throw new Error('Shared UI checksum mismatch: ' + name + '. Restore the bundled copy or review the changes before updating.');
  }
  console.log('Verified bundled UI');
}
