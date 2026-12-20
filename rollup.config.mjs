import { readFileSync } from 'node:fs';
import { babel } from '@rollup/plugin-babel';
import { nodeResolve } from '@rollup/plugin-node-resolve';
import replace from '@rollup/plugin-replace';
import terser from '@rollup/plugin-terser';

const { version } = JSON.parse(readFileSync('./package.json', 'utf8'));

const entries = {
  sigfile: 'src/index.ts',
  bluefile: 'src/bluefile.ts',
  matfile: 'src/matfile.ts',
};

const extensions = ['.ts', '.js'];

const plugins = [
  replace({
    preventAssignment: true,
    values: { __SIGFILE_VERSION__: JSON.stringify(version) },
  }),
  // Only resolves our own .ts sources; sigfile has no runtime dependencies.
  nodeResolve({ extensions }),
  // Emit ES5 syntax, as 0.1.x did. Consumers such as SigPlot bundle dist/
  // without transpiling it and minify with ES5-only tools (Closure Compiler).
  babel({
    babelHelpers: 'bundled',
    babelrc: false,
    configFile: false,
    extensions,
    presets: [
      '@babel/preset-typescript',
      [
        '@babel/preset-env',
        { forceAllTransforms: true, ignoreBrowserslistConfig: true },
      ],
    ],
  }),
  process.env.NODE_ENV === 'production' && terser(),
].filter(Boolean);

const chunked = (format, ext) => ({
  dir: 'dist',
  format,
  entryFileNames: `[name].${ext}`,
  chunkFileNames: `chunks/[name]-[hash].${ext}`,
  sourcemap: true,
});

export default [
  // ESM and CJS builds share chunks, so `sigfile` and `sigfile/bluefile`
  // expose the same class instances.
  {
    input: entries,
    output: [chunked('es', 'mjs'), chunked('cjs', 'cjs')],
    plugins,
  },
  // Standalone UMD bundles for <script> tags and legacy `main` consumers.
  ...Object.entries(entries).map(([name, input]) => ({
    input,
    output: { file: `dist/${name}.js`, format: 'umd', name, sourcemap: true },
    plugins,
  })),
];
