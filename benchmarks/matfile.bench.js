import { afterAll, bench, describe } from 'vitest';
import { MatHeader } from '../src/matfile';

const mxDOUBLE_CLASS = 6;
const mxUINT64_CLASS = 15;
const miINT8 = 1;
const miINT32 = 5;
const miUINT32 = 6;
const miDOUBLE = 9;
const miUINT64 = 13;
const miMATRIX = 14;

const pad8 = (n) => (n + 7) & ~7;

/**
 * Build a little-endian MAT v5 file holding one real numeric matrix named
 * `x`. `fill(view, byteOffset, count)` writes the `count` values.
 */
function makeMat(rows, cols, mxClass, miType, bytesPerValue, fill) {
  const count = rows * cols;
  const dataBytes = count * bytesPerValue;
  // flags(16) + dims(16) + name(8 + 8) + data(8 + padded)
  const matrixBytes = 16 + 16 + 16 + 8 + pad8(dataBytes);
  const buf = new ArrayBuffer(128 + 8 + matrixBytes);
  const u8 = new Uint8Array(buf);
  const dv = new DataView(buf);
  const text = 'MATLAB 5.0 MAT-file, sigfile benchmark';
  for (let i = 0; i < 116; i++)
    u8[i] = i < text.length ? text.charCodeAt(i) : 32;
  dv.setUint16(124, 0x0100, true);
  u8[126] = 73; // 'I'
  u8[127] = 77; // 'M'

  let o = 128;
  const tag = (type, size) => {
    dv.setUint32(o, type, true);
    dv.setUint32(o + 4, size, true);
    o += 8;
  };
  tag(miMATRIX, matrixBytes);
  tag(miUINT32, 8);
  dv.setUint32(o, mxClass, true);
  o += 8;
  tag(miINT32, 8);
  dv.setInt32(o, rows, true);
  dv.setInt32(o + 4, cols, true);
  o += 8;
  tag(miINT8, 1);
  u8[o] = 120; // 'x'
  o += 8;
  tag(miType, dataBytes);
  fill(dv, o, count);
  return buf;
}

const dense = makeMat(1000, 1000, mxDOUBLE_CLASS, miDOUBLE, 8, (dv, o, n) => {
  for (let i = 0; i < n; i++) dv.setFloat64(o + i * 8, i * 0.5, true);
});

// Every value is above Number.MAX_SAFE_INTEGER
const unsafe = makeMat(1, 100000, mxUINT64_CLASS, miUINT64, 8, (dv, o, n) => {
  for (let i = 0; i < n; i++) {
    dv.setUint32(o + i * 8, i, true);
    dv.setUint32(o + i * 8 + 4, 0x40000000, true);
  }
});

// Count warnings instead of printing them, so terminal I/O doesn't
// dominate the timings.
const realWarn = console.warn;
let warnings = 0;
let parses = 0;
console.warn = () => {
  warnings++;
};
afterAll(() => {
  console.warn = realWarn;
  if (parses) {
    console.log(
      `uint64 parse: ${(warnings / parses).toFixed(0)} console.warn call(s) per parse`,
    );
  }
});

describe('MatHeader parse', () => {
  bench('dense double 1000x1000 (8 MB)', () => {
    new MatHeader(dense);
  });

  bench('uint64 1x100000, all above 2^53', () => {
    parses++;
    new MatHeader(unsafe);
  });
});
