import { bench, describe } from 'vitest';
import BitArray from '../src/bitarray';

const NBITS = 1 << 16;
const bytes = new Uint8Array(NBITS / 8);
for (let i = 0; i < bytes.length; i++) bytes[i] = (i * 37) & 0xff;
const bits = new BitArray(bytes.buffer.slice(0));
const values = new Uint8Array(NBITS);

describe('BitArray (65,536 bits)', () => {
  bench('indexed read: bits[i]', () => {
    let sum = 0;
    for (let i = 0; i < NBITS; i++) sum += bits[i];
    if (sum < 0) throw new Error('unreachable');
  });

  bench('getBit(i)', () => {
    let sum = 0;
    for (let i = 0; i < NBITS; i++) sum += bits.getBit(i);
    if (sum < 0) throw new Error('unreachable');
  });

  bench('indexed write: bits[i] = v', () => {
    for (let i = 0; i < NBITS; i++) bits[i] = i & 1;
  });

  // SigPlot reads packed data with subarray() on every draw
  bench('subarray(0, n)', () => {
    bits.subarray(0, NBITS);
  });

  bench('setArray(values)', () => {
    bits.setArray(values);
  });

  bench('property access: bits.length', () => {
    let sum = 0;
    for (let i = 0; i < NBITS; i++) sum += bits.length;
    if (sum < 0) throw new Error('unreachable');
  });
});
