// Copy the Chrome extension's static files (manifest.json, *.html) to dist/extension.
// Replaces `cp`, which does not exist in the Windows shell that npm scripts use.
import { copyFileSync, mkdirSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const from = join('src', 'extension');
const to = join('dist', 'extension');
mkdirSync(to, { recursive: true });
let copied = 0;
for (const name of readdirSync(from)) {
  if (name === 'manifest.json' || name.endsWith('.html')) {
    copyFileSync(join(from, name), join(to, name));
    copied++;
  }
}
console.log(`Copied ${copied} extension files to ${to}`);
