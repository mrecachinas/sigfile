import { bench, describe } from 'vitest';
import { BlueHeader } from '../src/bluefile';

const rows = Array.from({ length: 1000 }, (_, i) =>
  Array.from({ length: 1024 }, (_, j) => i + j),
);

describe('BlueHeader.setData', () => {
  bench('2-D array, 1000x1024 SF', () => {
    const hdr = new BlueHeader(null);
    hdr.format = 'SF';
    hdr.class = 2;
    hdr.subsize = 1024;
    hdr.setData(rows);
  });
});
