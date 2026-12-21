import { bench, describe } from 'vitest';
import { ab2str } from '../src/util';

// Variants this PR considered, for comparison with the shipped ab2str.
function ab2strApply(buf) {
  return String.fromCharCode.apply(null, new Uint8Array(buf));
}
const latin1 = new TextDecoder('latin1');
function ab2strTextDecoder(buf) {
  return latin1.decode(new Uint8Array(buf));
}

for (const size of [1024, 64 * 1024, 1024 * 1024]) {
  const u8 = new Uint8Array(size);
  for (let i = 0; i < size; i++) u8[i] = 32 + (i % 95);
  const buf = u8.buffer;
  const label = size >= 1 << 20 ? `${size >> 20} MiB` : `${size >> 10} KiB`;

  describe(`ab2str ${label}`, () => {
    bench('ab2str (chunked apply)', () => {
      ab2str(buf);
    });
    // apply() overflows the call stack on large buffers in some engines
    if (size <= 64 * 1024) {
      bench('fromCharCode.apply (old base)', () => {
        ab2strApply(buf);
      });
    }
    bench('TextDecoder latin1 (windows-1252)', () => {
      ab2strTextDecoder(buf);
    });
  });
}
