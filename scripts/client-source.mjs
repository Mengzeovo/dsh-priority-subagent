/**
 * Assemble the browser module from its parts. client.js is one script the
 * Harness Web client loads, written as src/client/NN-name.js fragments sharing
 * one factory(require) body. Concatenated in file-name order.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const PLUGIN_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
export const PARTS_DIR = join(PLUGIN_ROOT, 'src', 'client');
export const OUTPUT = join(PLUGIN_ROOT, 'client.js');

const PART = /^\d\d-[a-z0-9-]+\.js$/;

export function listParts(dir = PARTS_DIR) {
  return readdirSync(dir).filter((name) => PART.test(name)).sort();
}

export function buildClientSource({ dir = PARTS_DIR, allowPartial = false } = {}) {
  const parts = listParts(dir);
  if (parts[0] !== '00-header.js' || parts.at(-1) !== '99-footer.js') {
    throw new Error('src/client must start with 00-header.js and end with 99-footer.js (found: ' + parts.join(', ') + ')');
  }
  return parts
    .map((name) => {
      const text = readFileSync(join(dir, name), 'utf8').replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').replace(/\s+$/, '');
      if (!allowPartial && text.includes('// @@continue')) {
        throw new Error('src/client/' + name + ' still contains the // @@continue marker');
      }
      return name === '00-header.js' ? text + '\n' : '\n    // ---- src/client/' + name + ' ----\n' + text + '\n';
    })
    .join('');
}
