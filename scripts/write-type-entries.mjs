// Adds the entry-point declarations that tsc doesn't emit:
// - types/sigfile.d.ts, the main entry (its source is src/index.ts);
// - types/*.d.mts, so `import` resolves ESM types for the ESM builds.
import { writeFileSync } from 'node:fs';

writeFileSync('types/sigfile.d.ts', "export * from './index';\n");
for (const name of ['sigfile', 'bluefile', 'matfile']) {
  writeFileSync(`types/${name}.d.mts`, `export * from './${name}.js';\n`);
}
