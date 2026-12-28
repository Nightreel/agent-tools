// Builds the one file people download, and THIRD-PARTY.txt from what is really in it. `--check` builds nothing: it only says whether
// dist/ belongs to the present source (the tests run it first, so they never test an old file).
import { build } from 'esbuild';
import { existsSync, readFileSync, writeFileSync, chmodSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const FILE = join(root, 'dist/nightreel-mcp.mjs');
const NOTICES = join(root, 'THIRD-PARTY.txt');
const ALLOWED = ['MIT', 'BSD-2-Clause', 'BSD-3-Clause', 'Apache-2.0', 'ISC', '0BSD'];

const result = await build({
  absWorkingDir: root,
  entryPoints: ['src/main.js'],
  bundle: true,
  platform: 'node',
  target: 'node20',
  format: 'esm',
  outfile: FILE,
  write: false,
  metafile: true,
  legalComments: 'none',
  charset: 'utf8',
  banner: { js: '#!/usr/bin/env node\n// Nightreel MCP server. MIT License, Copyright (c) 2026 Nightreel. The text is in LICENSE.\n// SPDX-License-Identifier: MIT. Parts by others and their licences: THIRD-PARTY.txt.' },
});
const code = result.outputFiles[0].text;

// ----- what is inside: the packages esbuild took, and those that a package carries inside its own files -----
const packages = new Map();
const inside = new Set();
const used = Object.entries(Object.values(result.metafile.outputs)[0].inputs).filter(([, v]) => v.bytesInOutput > 0);
for (const [file] of used) {
  const m = /^node_modules\/((?:@[^/]+\/)?[^/]+)\//.exec(file);
  if (!m) continue;
  const about = JSON.parse(readFileSync(join(root, 'node_modules', m[1], 'package.json'), 'utf8'));
  packages.set(m[1], { version: about.version, license: about.license, text: readFileSync(join(root, 'node_modules', m[1], 'LICENSE'), 'utf8') });
  for (const c of readFileSync(join(root, file), 'utf8').matchAll(/node_modules\/\.pnpm\/((?:@[^+/]+\+)?[^@/]+)@([\w.-]+?)(?:_[^/]*)?\/node_modules/g)) inside.add(c[1].replace('+', '/') + '@' + c[2]);
}
const carried = JSON.parse(readFileSync(join(root, 'tools/carried-licences.json'), 'utf8'));
for (const one of inside) {
  const c = carried[one];
  if (!c) throw new Error('No licence text on file for ' + one + ' (carried inside a package). Add it to tools/carried-licences.json.');
  const at = one.lastIndexOf('@');
  packages.set(one.slice(0, at), { version: one.slice(at + 1), license: c.license, text: c.text });
}
for (const [name, p] of packages) if (!ALLOWED.includes(p.license)) throw new Error(name + ' has a licence that may not ship: ' + p.license);

const line = '='.repeat(78);
const notices =
  'Parts of nightreel-mcp.mjs that others wrote, with their licences.\n\n' +
  [...packages].sort(([a], [b]) => (a < b ? -1 : 1)).map(([name, p]) => line + '\n' + name + ' ' + p.version + ' (' + p.license + ')\n' + line + '\n\n' + p.text.replace(/\r/g, '').trim() + '\n').join('\n');

if (process.argv.includes('--check')) {
  const fresh = existsSync(FILE) && readFileSync(FILE, 'utf8') === code && existsSync(NOTICES) && readFileSync(NOTICES, 'utf8') === notices;
  if (!fresh) {
    console.error('dist/ is not built from this source. Run: npm run build');
    process.exit(1);
  }
} else {
  writeFileSync(FILE, code);
  chmodSync(FILE, 0o755);
  writeFileSync(NOTICES, notices);
  console.log('dist/nightreel-mcp.mjs ' + Math.round(code.length / 1024) + ' KB; ' + [...packages.keys()].sort().join(', '));
}
