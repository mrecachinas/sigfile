// Packs sigfile (running `prepack`), installs the tarball into throwaway
// consumer projects, and checks it the way users load it: CommonJS, ESM, the
// legacy dist/ paths, <script> tags (UMD), and TypeScript under each
// moduleResolution mode. Finally runs @arethetypeswrong/cli on the tarball.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const { version } = JSON.parse(
  readFileSync(join(root, 'package.json'), 'utf8'),
);
const tsc = join(root, 'node_modules/typescript/bin/tsc');
const attw = join(root, 'node_modules/@arethetypeswrong/cli/dist/index.js');
const fixtures = join(root, 'tests/dat');

const run = (cmd, args, cwd) =>
  execFileSync(cmd, args, {
    cwd,
    stdio: ['ignore', 'pipe', 'inherit'],
  }).toString();

const work = mkdtempSync(join(tmpdir(), 'sigfile-pack-'));
try {
  // Not --json: prepack's output also goes to stdout.
  run('npm', ['pack', '--pack-destination', work], root);
  const filename = readdirSync(work).find((f) => f.endsWith('.tgz'));
  const tarball = join(work, filename);

  const app = join(work, 'app');
  mkdirSync(app);
  writeFileSync(join(app, 'package.json'), '{"name":"app","private":true}\n');
  run(
    'npm',
    ['install', '--no-audit', '--no-fund', '--no-package-lock', tarball],
    app,
  );
  const pkgDir = join(app, 'node_modules/sigfile');

  // CommonJS: entry points share class instances.
  writeFileSync(
    join(app, 'cjs.cjs'),
    `const assert = require('node:assert/strict');
const fs = require('node:fs');
const sigfile = require('sigfile');
const { BlueHeader, BlueFileReader } = require('sigfile/bluefile');
const { MatHeader } = require('sigfile/matfile');
assert.equal(sigfile.version, ${JSON.stringify(version)});
assert.equal(sigfile.bluefile.BlueHeader, BlueHeader);
assert.equal(sigfile.bluefile.BlueFileReader, BlueFileReader);
assert.equal(sigfile.matfile.MatHeader, MatHeader);
const toAB = (b) => b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength);
const hdr = new BlueHeader(toAB(fs.readFileSync(${JSON.stringify(join(fixtures, 'sin.tmp'))})));
assert.equal(hdr.version, 'BLUE');
assert.ok(hdr.dview.length > 0);
const mat = new MatHeader(toAB(fs.readFileSync(${JSON.stringify(join(fixtures, 'sin.mat'))})));
assert.equal(mat.versionName, 'MAT-file');
// SigPlot builds headers in memory and calls setData(data) with one argument.
const mem = new BlueHeader(null);
mem.format = 'SF'; mem.class = 1;
mem.setData([1, 2, 3]);
assert.ok(mem.dview instanceof Float32Array);
assert.equal(mem.size, 3);
// Legacy deep paths and the UMD main still load.
assert.equal(require('sigfile/dist/sigfile.js').version, ${JSON.stringify(version)});
assert.equal(typeof require('sigfile/dist/bluefile.js').BlueHeader, 'function');
assert.equal(require('sigfile/package.json').version, ${JSON.stringify(version)});
`,
  );
  run(process.execPath, ['cjs.cjs'], app);

  // ESM: same checks, plus CJS-from-ESM interop.
  writeFileSync(
    join(app, 'esm.mjs'),
    `import assert from 'node:assert/strict';
import { bluefile, matfile, version } from 'sigfile';
import { BlueHeader, BlueFileReader } from 'sigfile/bluefile';
import { MatHeader, MatFileReader } from 'sigfile/matfile';
import legacy from 'sigfile/dist/sigfile.js';
assert.equal(version, ${JSON.stringify(version)});
assert.equal(bluefile.BlueHeader, BlueHeader);
assert.equal(bluefile.BlueFileReader, BlueFileReader);
assert.equal(matfile.MatHeader, MatHeader);
assert.equal(matfile.MatFileReader, MatFileReader);
assert.equal(legacy.version, ${JSON.stringify(version)});
`,
  );
  run(process.execPath, ['esm.mjs'], app);

  // <script> tags: each UMD bundle defines its global with no module system.
  for (const [file, check] of [
    [
      'sigfile.js',
      (g) =>
        typeof g.sigfile.bluefile.BlueHeader === 'function' &&
        g.sigfile.version === version,
    ],
    ['bluefile.js', (g) => typeof g.bluefile.BlueFileReader === 'function'],
    ['matfile.js', (g) => typeof g.matfile.MatHeader === 'function'],
  ]) {
    const ctx = vm.createContext({});
    vm.runInContext(readFileSync(join(pkgDir, 'dist', file), 'utf8'), ctx);
    assert.ok(check(ctx), `UMD global from dist/${file}`);
  }

  // TypeScript consumers, without resolveJsonModule or skipLibCheck.
  const typeTest = (imports) => `${imports}
const v: string = version;
const bfr: BlueFileReader = new bluefile.BlueFileReader({ ext_header_type: 'list' });
const xhr: XMLHttpRequest = bfr.read_http('x.tmp', (hdr, err) => {
  if (hdr === null) {
    const e: unknown = err;
  }
});
xhr.abort();
bfr.read(new Blob([]), (hdr) => {
  if (hdr === null) return;
  const ext: [number, number] | null = hdr.pendingExtHeaderRange();
  const h: BlueHeader = hdr;
  const size: number = h.size;
  const name: string | undefined = h.file_name;
  // @ts-expect-error dview is undefined until data is loaded
  const len: number = h.dview.length;
  // @ts-expect-error ext_header is undefined without an extended header
  const keys: string[] = Object.keys(h.ext_header);
});
const mem = new BlueHeader(null);
const buf: ArrayBuffer | null = mem.buf;
mem.setData([1, 2, 3]);
mem.setData(new Float32Array(4));
mem.setData([[1, 2], [3, 4]]);
mem.setData([new Float32Array(2), new Float32Array(2)]);
mem.setData(new ArrayBuffer(8), 0, 8, true);
const samples = new BlueHeader(null).dview;
if (samples && 'getBit' in samples) {
  const bit: 0 | 1 | undefined = samples.getBit(0);
  const indexedBit: 0 | 1 | undefined = samples[0];
  // @ts-expect-error packed bit reads can be out of bounds
  const requiredBit: 0 | 1 = samples[0];
}

async function lazy(file: File) {
  const hdr = await bfr.read(file, null, { lazy: true });
  const slice = await hdr.getDataSlice(0, 10, {
    signal: new AbortController().signal,
  });
  const n: number = slice.length;
  if ('getBit' in slice) {
    const bit: 0 | 1 | undefined = slice.getBit(0);
  }
  // @ts-expect-error lazy headers have no dview
  const len: number = hdr.dview.length;
  hdr.clearCache();
  const remote = await bfr.read_http('x.tmp', undefined, {
    lazy: true,
    signal: new AbortController().signal,
  });
  const range: [number, number] | null = remote.pendingExtHeaderRange();
  // @ts-expect-error lazy reads don't take a callback
  bfr.read(file, () => {}, { lazy: true });
  // @ts-expect-error eager reads need a callback
  bfr.read(file, null);
  const eager: void = bfr.read(file, () => {});
  // @ts-expect-error only BlueFileReader supports lazy reads
  mfr.read(file, null, { lazy: true });
  // @ts-expect-error only BlueFileReader supports lazy reads
  mfr.read_http('x.mat', null, { lazy: true });
}

// @ts-expect-error setData doesn't accept strings
mem.setData('abc');
// @ts-expect-error unknown ext_header_type
new BlueHeader(null, { ext_header_type: 'xml' });

const max: number = MatHeader.MAX_DENSE_ELEMENTS;
const mfr: MatFileReader = new matfile.MatFileReader({ anything: true });
mfr.read(new Blob([]), (hdr) => {
  if (hdr) {
    const m: MatHeader = hdr;
    const vn: string | undefined = m.versionName;
    // @ts-expect-error versionName may be undefined
    const vs: string = m.versionName;
    const shape: number[] = m.dims;
    const name: string = m.arrayName;
    const n: number = m.size;
    // @ts-expect-error dview is undefined after readheader()
    const first: number = m.dview[0];
    // @ts-expect-error dviewImag is only present for complex arrays
    const imag: Float64Array = m.dviewImag;
  }
});
`;
  const esmImports = `import { bluefile, matfile, version } from 'sigfile';
import { BlueFileReader, BlueHeader } from 'sigfile/bluefile';
import { MatFileReader, MatHeader } from 'sigfile/matfile';`;
  const cjsImports = `import sigfile = require('sigfile');
import blue = require('sigfile/bluefile');
import mat = require('sigfile/matfile');
const { bluefile, matfile, version } = sigfile;
type BlueFileReader = blue.BlueFileReader;
type BlueHeader = blue.BlueHeader;
const BlueHeader = blue.BlueHeader;
type MatFileReader = mat.MatFileReader;
type MatHeader = mat.MatHeader;
const MatHeader = mat.MatHeader;`;
  writeFileSync(join(app, 'types-esm.mts'), typeTest(esmImports));
  writeFileSync(join(app, 'types-cjs.cts'), typeTest(cjsImports));
  writeFileSync(join(app, 'types-legacy.ts'), typeTest(esmImports));

  const common = ['--noEmit', '--strict', '--lib', 'es2022,dom'];
  for (const [files, opts] of [
    [
      ['types-esm.mts', 'types-cjs.cts'],
      ['--module', 'nodenext'],
    ],
    [
      ['types-esm.mts', 'types-cjs.cts'],
      ['--module', 'node16'],
    ],
    [
      ['types-legacy.ts'],
      ['--module', 'esnext', '--moduleResolution', 'bundler'],
    ],
    // node10 ignores "exports", so this checks "types" and "typesVersions".
    [
      ['types-legacy.ts'],
      ['--module', 'commonjs', '--moduleResolution', 'node10'],
    ],
  ]) {
    try {
      run(process.execPath, [tsc, ...common, ...opts, ...files], app);
    } catch (err) {
      throw new Error(`tsc ${opts.join(' ')} failed:\n${err.stdout}`);
    }
  }

  execFileSync(process.execPath, [attw, tarball, '--format', 'table-flipped'], {
    cwd: app,
    stdio: 'inherit',
  });

  console.log(`test:package: ${filename} OK`);
} finally {
  rmSync(work, { recursive: true, force: true });
}
