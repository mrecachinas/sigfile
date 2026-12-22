import { bench, describe } from 'vitest';
import { BlueHeader } from '../src/bluefile';

/**
 * Build a type-1000 SF Bluefile with `dataBytes` of float32 data stored in
 * `datarep` byte order ('EEEI' little-endian, 'IEEE' big-endian).
 */
function makeBluefile(dataBytes, datarep) {
  const buf = new ArrayBuffer(512 + dataBytes);
  const u8 = new Uint8Array(buf);
  const dv = new DataView(buf);
  const ascii = (offset, s) => {
    for (let i = 0; i < s.length; i++) u8[offset + i] = s.charCodeAt(i);
  };
  ascii(0, 'BLUE');
  ascii(4, 'EEEI');
  ascii(8, datarep);
  dv.setFloat64(32, 512, true);
  dv.setFloat64(40, dataBytes, true);
  dv.setUint32(48, 1000, true);
  ascii(52, 'SF');
  dv.setFloat64(0x100 + 8, 1, true);
  const littleEndian = datarep === 'EEEI';
  for (let i = 0; i < dataBytes / 4; i++) {
    dv.setFloat32(512 + i * 4, i * 0.001, littleEndian);
  }
  return buf;
}

for (const mib of [1, 16]) {
  const native = makeBluefile(mib << 20, 'EEEI');
  const swapped = makeBluefile(mib << 20, 'IEEE');

  describe(`BlueHeader parse, ${mib} MiB SF data`, () => {
    bench('native byte order (EEEI)', () => {
      new BlueHeader(native);
    });
    bench('byte-swapped (IEEE)', () => {
      new BlueHeader(swapped);
    });
  });
}
