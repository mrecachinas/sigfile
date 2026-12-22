// Parse-only check that dist/ uses syntax old toolchains accept:
// ES5 for the UMD and CJS builds, ES2015 modules for the ESM build.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'acorn';

const files = readdirSync('dist', { recursive: true })
  .map(String)
  .filter((f) => /\.(c?js|mjs)$/.test(f));

if (files.length === 0) {
  console.error('check:dist: no files in dist/; run a build first');
  process.exit(1);
}

let failed = false;
for (const file of files) {
  const isModule = file.endsWith('.mjs');
  try {
    parse(readFileSync(join('dist', file), 'utf8'), {
      ecmaVersion: isModule ? 2015 : 5,
      sourceType: isModule ? 'module' : 'script',
    });
  } catch (err) {
    failed = true;
    console.error(`check:dist: dist/${file}: ${err.message}`);
  }
}
if (failed) process.exit(1);
console.log(`check:dist: ${files.length} files OK`);
