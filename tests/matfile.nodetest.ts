import { MatFileReader, MatHeader, type MatTypedArray } from '../src/matfile';
import { matToBigEndian, readArrayBuffer, valuesOf } from './helpers';

describe('MatHeader', () => {
  it('should parse the mat-file header from buffer', async () => {
    const buf = await readArrayBuffer('sin.mat');
    const hdr = new MatHeader(buf);

    expect(hdr.buf!.byteLength).to.equal(16208);
    expect(hdr.version).to.equal(256);
    expect(hdr.versionName).to.equal('MAT-file');
    expect(hdr.datarep).to.equal('IM');
    expect(hdr.dataTypeName).to.equal('miMATRIX');
    expect(hdr.headerStr).to.be.a('string');
    expect(hdr.headerStr.length).to.be.greaterThan(0);
  });

  it('should extract sine wave data', async () => {
    const buf = await readArrayBuffer('sin.mat');
    const hdr = new MatHeader(buf);

    expect(hdr.dview).to.not.be.undefined;
    expect(hdr.dview!.length).to.be.greaterThan(0);
    // Sine wave values should be in [-1, 1]
    for (let i = 0; i < hdr.dview!.length; i++) {
      expect(hdr.dview![i]).to.be.at.least(-1.0);
      expect(hdr.dview![i]).to.be.at.most(1.0);
    }
  });

  it('should read a short variable name and two inline values', async () => {
    const source = await readArrayBuffer('sin.mat');
    const buf = new ArrayBuffer(184);
    const bytes = new Uint8Array(buf);
    bytes.set(new Uint8Array(source, 0, 168));
    const view = new DataView(buf);
    view.setUint32(132, 48, true); // matrix payload size
    view.setUint32(144, 9, true); // mxUINT8_CLASS
    view.setInt32(164, 2, true); // two columns

    view.setUint16(168, 1, true); // miINT8 name, stored inline
    view.setUint16(170, 1, true);
    bytes[172] = 0x78; // x
    view.setUint16(176, 2, true); // miUINT8 data, stored inline
    view.setUint16(178, 2, true);
    bytes.set([23, 42], 180);

    expect(new MatHeader(buf).dview).to.eql(new Uint8Array([23, 42]));
    const header = new MatHeader(buf, { header_only: true });
    expect(header.size).to.equal(2);
    expect(header.dview).to.be.undefined;
  });

  it('should read a signed 64-bit scalar with an unsigned low word', () => {
    const hdr = new MatHeader(null);
    const view = new DataView(new ArrayBuffer(8));
    view.setUint32(4, 0xffffffff);
    expect(hdr.getDataWithType(view, 'miINT64', 0, false)).to.equal(4294967295);
  });

  it('should parse header metadata fields', async () => {
    const buf = await readArrayBuffer('sin.mat');
    const hdr = new MatHeader(buf);

    expect(hdr.headerList).to.be.an('array');
    expect(hdr.headerList.length).to.be.greaterThan(0);
    expect(hdr.arraySize).to.be.greaterThan(0);
    expect(hdr.dataType).to.equal(14); // miMATRIX
  });

  it('should handle null buffer', () => {
    const hdr = new MatHeader(null);
    expect(hdr.buf).to.be.null;
  });
});

describe('MatFileReader', () => {
  it('should store constructor options', () => {
    const opts = { someOption: true };
    const mfr = new MatFileReader(opts);
    expect(mfr.options).to.eql(opts);
    expect(mfr.header_class).to.equal(MatHeader);
  });
});

describe('MatHeader data elements', () => {
  beforeEach(() => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  // Column-major order, as MATLAB stores arrays
  const columnMajor = (dims: number[], value: (index: number[]) => number) => {
    const out: number[] = [];
    const index = new Array(dims.length).fill(0);
    const total = dims.reduce((a, b) => a * b, 1);
    for (let n = 0; n < total; n++) {
      out.push(value(index));
      for (let d = 0; d < dims.length && ++index[d] === dims[d]; d++) {
        index[d] = 0;
      }
    }
    return out;
  };
  const dense = (length: number, entries: Record<number, number>) => {
    const out: number[] = new Array(length).fill(0);
    for (const [i, v] of Object.entries(entries)) out[Number(i)] = v;
    return out;
  };

  // Expected values mirror tests/dat/make_mat_fixtures.py
  interface Expected {
    arrayName?: string;
    arrayClassName?: string;
    dims?: number[];
    complex?: boolean;
    global?: boolean;
    logical?: boolean;
    type?: new (n: number) => MatTypedArray;
    dview?: number[];
    dviewImag?: number[];
  }
  const CASES: Record<string, Expected> = {
    'sin.mat': {
      arrayName: 'test_array',
      arrayClassName: 'mxDOUBLE_CLASS',
      dims: [1, 2001],
      type: Float64Array,
    },
    'int16.mat': {
      arrayClassName: 'mxINT16_CLASS',
      dims: [1, 10],
      type: Int16Array,
      dview: [-5, -4, -3, -2, -1, 0, 1, 2, 3, 4],
    },
    'single.mat': {
      arrayClassName: 'mxSINGLE_CLASS',
      dims: [1, 5],
      type: Float32Array,
      dview: [0, 0.5, 0.25, -1.5, 3.75],
    },
    'complex.mat': {
      arrayClassName: 'mxDOUBLE_CLASS',
      dims: [1, 3],
      complex: true,
      type: Float64Array,
      dview: [1, 3, -5],
      dviewImag: [2, -4, 0.5],
    },
    'matrix.mat': {
      dims: [3, 4],
      type: Float64Array,
      dview: columnMajor([3, 4], ([r, c]) => r! * 4 + c!),
    },
    'ndarray.mat': {
      dims: [2, 3, 4],
      type: Float64Array,
      dview: columnMajor([2, 3, 4], ([i, j, k]) => i! * 12 + j! * 4 + k!),
    },
    'sparse.mat': {
      arrayClassName: 'mxSPARSE_CLASS',
      dims: [4, 5],
      type: Float64Array,
      dview: dense(20, { 4: 1.5, 6: -2, 19: 3.25 }),
    },
    'sparse_complex.mat': {
      arrayClassName: 'mxSPARSE_CLASS',
      dims: [2, 3],
      complex: true,
      type: Float64Array,
      dview: dense(6, { 1: 1 }),
      dviewImag: dense(6, { 1: 1, 4: -2 }),
    },
    'logical.mat': {
      arrayClassName: 'mxUINT8_CLASS',
      logical: true,
      type: Uint8Array,
      dview: [1, 0, 1, 1],
    },
    'global.mat': { global: true, dview: [7, 8] },
    'int64.mat': {
      arrayClassName: 'mxINT64_CLASS',
      type: Float64Array,
      dview: [-1, -(2 ** 40), 2 ** 40 + 7],
    },
    'uint64.mat': {
      arrayClassName: 'mxUINT64_CLASS',
      type: Float64Array,
      dview: [1, 2 ** 32 + 5, Infinity],
    },
    'char_emoji.mat': {
      arrayClassName: 'mxCHAR_CLASS',
      dims: [1, 4],
      type: Uint32Array,
      dview: [0x68, 0x69, 0x20, 0x1f600],
    },
    'compacted.mat': {
      arrayClassName: 'mxDOUBLE_CLASS',
      dims: [1, 3],
      type: Float64Array,
      dview: [1, 2, 250],
    },
  };

  for (const [name, expected] of Object.entries(CASES)) {
    for (const bigEndian of [false, true]) {
      it(`should read ${name} (${bigEndian ? 'big' : 'little'}-endian)`, async () => {
        let buf = await readArrayBuffer(name);
        if (bigEndian) buf = matToBigEndian(buf);
        const hdr = new MatHeader(buf);

        expect(hdr.datarep).to.equal(bigEndian ? 'MI' : 'IM');
        expect(hdr.arrayName).to.equal(expected.arrayName || 'x');
        if (expected.arrayClassName) {
          expect(hdr.arrayClassName).to.equal(expected.arrayClassName);
        }
        if (expected.dims) expect(hdr.dims).to.eql(expected.dims);
        expect(hdr.complex).to.equal(!!expected.complex);
        expect(hdr.global).to.equal(!!expected.global);
        expect(hdr.logical).to.equal(!!expected.logical);
        if (expected.type) expect(hdr.dview).to.be.instanceOf(expected.type);
        if (expected.dview) expect(valuesOf(hdr.dview)).to.eql(expected.dview);
        if (expected.dviewImag) {
          expect(valuesOf(hdr.dviewImag)).to.eql(expected.dviewImag);
        } else {
          expect(hdr.dviewImag).to.be.undefined;
        }
      });
    }
  }

  it('should read big-endian sin.mat identically', async () => {
    const buf = await readArrayBuffer('sin.mat');
    const le = new MatHeader(buf);
    const be = new MatHeader(matToBigEndian(buf));
    expect(valuesOf(be.dview)).to.eql(valuesOf(le.dview));
  });

  it('should read char arrays as character codes', async () => {
    const hdr = new MatHeader(await readArrayBuffer('char.mat'));
    expect(hdr.arrayClassName).to.equal('mxCHAR_CLASS');
    expect(String.fromCharCode(...valuesOf(hdr.dview))).to.equal('hello');
  });

  it('should reject compressed MAT-files with a clear error', async () => {
    const buf = await readArrayBuffer('compressed.mat');
    expect(() => new MatHeader(buf)).to.throw(/miCOMPRESSED.*-v6/);
  });

  it('should reject v7.3 (HDF5) MAT-files with a clear error', () => {
    const buf = new ArrayBuffer(512);
    new Uint8Array(buf).set(
      Array.from('MATLAB 7.3 MAT-file').map((c) => c.charCodeAt(0)),
    );
    new DataView(buf).setUint16(124, 0x0200, true);
    new Uint8Array(buf).set([73, 77], 126); // 'IM'
    expect(() => new MatHeader(buf)).to.throw(/v7\.3.*-v6/);
  });

  it('should reject struct arrays with a clear error', async () => {
    const buf = await readArrayBuffer('struct.mat');
    expect(() => new MatHeader(buf)).to.throw(
      /mxSTRUCT_CLASS arrays are not supported/,
    );
  });

  it('should default createArray to the rest of the buffer', () => {
    const hdr = new MatHeader(null);
    const buf = new Float64Array([1, 2, 3]).buffer;
    expect(Array.from(hdr.createArray(buf, 8, undefined, 'miDOUBLE'))).to.eql([
      2, 3,
    ]);
    expect(
      Array.from(hdr.createArray(buf, undefined, undefined, 'miDOUBLE')),
    ).to.eql([1, 2, 3]);
  });

  it('should copy plain arrays in createArray, whatever the byte order', () => {
    const hdr = new MatHeader(null);
    for (const littleEndian of [true, false]) {
      const values = hdr.createArray(
        [1, 2],
        0,
        undefined,
        'miDOUBLE',
        littleEndian,
      );
      expect(Array.from(values)).to.eql([1, 2]);
    }
  });

  it('should copy values that are not aligned to their element size', () => {
    const bytes = new Uint8Array(9);
    new DataView(bytes.buffer).setFloat64(1, Math.PI, true);
    const values = new MatHeader(null).createArray(
      bytes.buffer,
      1,
      1,
      'miDOUBLE',
      true,
    );
    expect(Array.from(values)).to.eql([Math.PI]);
  });

  it('should read a data element with setData', async () => {
    const buf = await readArrayBuffer('compacted.mat');
    const hdr = new MatHeader(null);
    // The values element is the last 8 bytes; setData takes a 1-based index
    hdr.setData(buf, new DataView(buf), buf.byteLength - 8 + 1, true);
    expect(hdr.dview).to.be.instanceOf(Uint8Array);
    expect(valuesOf(hdr.dview)).to.eql([1, 2, 250]);
    expect(hdr.size).to.equal(3);
  });

  it('should reject data that is not an miMATRIX', async () => {
    const buf = (await readArrayBuffer('int16.mat')).slice(0);
    new DataView(buf).setUint32(128, 9, true); // miDOUBLE
    expect(() => new MatHeader(buf)).to.throw(
      /Expected miMATRIX data, found miDOUBLE/,
    );
  });

  it('should reject unknown array classes', async () => {
    const buf = (await readArrayBuffer('int16.mat')).slice(0);
    new DataView(buf).setUint8(144, 42); // array flags class byte
    expect(() => new MatHeader(buf)).to.throw(/Unknown MAT array class 42/);
  });

  it('should reject unknown data types', async () => {
    const buf = (await readArrayBuffer('int16.mat')).slice(0);
    new DataView(buf).setUint32(128, 99, true);
    expect(() => new MatHeader(buf)).to.throw(/Unknown MAT data type 99/);
  });

  it('should not warn about 2-D arrays', async () => {
    new MatHeader(await readArrayBuffer('matrix.mat'));
    expect(console.warn).not.toHaveBeenCalled();
  });
  // Builds a little-endian level 5 MAT-file holding one miMATRIX
  const MI = { INT8: 1, INT32: 5, UINT32: 6, DOUBLE: 9, UINT64: 13, UTF8: 16 };
  const element = (type: number, bytes: Uint8Array) => {
    const padded = Math.ceil(bytes.length / 8) * 8;
    const out = new Uint8Array(8 + padded);
    const dv = new DataView(out.buffer);
    dv.setUint32(0, type, true);
    dv.setUint32(4, bytes.length, true);
    out.set(bytes, 8);
    return out;
  };
  const bytesOf = (
    Type: new (values: number[]) => { buffer: ArrayBuffer },
    values: number[],
  ) => new Uint8Array(new Type(values).buffer);
  const concat = (parts: Uint8Array[]) => {
    const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
    let at = 0;
    for (const p of parts) {
      out.set(p, at);
      at += p.length;
    }
    return out;
  };
  const makeMat = ({
    cls,
    complex = false,
    dims,
    values,
  }: {
    cls: number;
    complex?: boolean;
    dims: number[];
    values: Array<[type: number, bytes: Uint8Array]>;
  }) => {
    const flags = cls | (complex ? 0x0800 : 0);
    const matrix = concat([
      element(MI.UINT32, bytesOf(Uint32Array, [flags, 0])),
      element(MI.INT32, bytesOf(Int32Array, dims)),
      element(MI.INT8, new TextEncoder().encode('x')),
      ...values.map(([type, bytes]) => element(type, bytes)),
    ]);
    const header = new Uint8Array(128).fill(32);
    header.set(new TextEncoder().encode('MATLAB 5.0 MAT-file'));
    new DataView(header.buffer).setUint16(124, 0x0100, true);
    header.set(new TextEncoder().encode('IM'), 126);
    return concat([header, element(14, matrix)]).buffer;
  };
  const doubles = (values: number[]): [number, Uint8Array] => [
    MI.DOUBLE,
    bytesOf(Float64Array, values),
  ];
  const mxDOUBLE = 6;

  it('should read a hand-built MAT-file', () => {
    const hdr = new MatHeader(
      makeMat({ cls: mxDOUBLE, dims: [1, 2], values: [doubles([3, 4])] }),
    );
    expect(valuesOf(hdr.dview)).to.eql([3, 4]);
    expect(hdr.size).to.equal(2);
  });

  it('should decode UTF-8 char arrays to UTF-16 code units', () => {
    const text = 'é€😀';
    const hdr = new MatHeader(
      makeMat({
        cls: 4,
        dims: [1, 4],
        values: [[MI.UTF8, new TextEncoder().encode(text)]],
      }),
    );
    expect(String.fromCharCode(...valuesOf(hdr.dview))).to.equal(text);
    expect(hdr.dview!.length).to.equal(4);
  });

  it('should reject invalid UTF-8 char data', () => {
    const buf = makeMat({
      cls: 4,
      dims: [1, 1],
      values: [[MI.UTF8, new Uint8Array([0xc3])]],
    });
    expect(() => new MatHeader(buf)).to.throw(/bad UTF-8/);
  });

  it('should reject values that do not match the dimensions', () => {
    const buf = makeMat({
      cls: mxDOUBLE,
      dims: [1, 2],
      values: [doubles([1])],
    });
    expect(() => new MatHeader(buf)).to.throw(/has 1 real values/);
  });

  it('should reject imaginary values that do not match the real values', () => {
    const buf = makeMat({
      cls: mxDOUBLE,
      complex: true,
      dims: [1, 2],
      values: [doubles([1, 2]), doubles([1])],
    });
    expect(() => new MatHeader(buf)).to.throw(/has 1 imaginary values/);
  });

  it('should reject values that are not a whole number of elements', () => {
    const buf = makeMat({
      cls: mxDOUBLE,
      dims: [1, 1],
      values: [[MI.DOUBLE, new Uint8Array(12)]],
    });
    expect(() => new MatHeader(buf)).to.throw(/whole number/);
  });

  it('should reject a data element that runs past its matrix', () => {
    const buf = makeMat({
      cls: mxDOUBLE,
      dims: [1, 1],
      values: [doubles([1])],
    });
    // Grow the value element's byte count past the end of the miMATRIX
    const dv = new DataView(buf);
    const valueTag = buf.byteLength - 16;
    dv.setUint32(valueTag + 4, 64, true);
    expect(() => new MatHeader(buf)).to.throw(/runs past/);
  });

  it('should reject a truncated MAT-file', async () => {
    const buf = (await readArrayBuffer('sin.mat')).slice(0, 1024);
    expect(() => new MatHeader(buf)).to.throw(/Truncated MAT-file/);
  });

  it('should read only the header when asked', async () => {
    const buf = (await readArrayBuffer('sin.mat')).slice(0, 512);
    const hdr = new MatHeader(buf, { header_only: true });
    const full = new MatHeader(await readArrayBuffer('sin.mat'));
    expect(hdr.dview).to.be.undefined;
    expect(hdr.size).to.equal(full.dview!.length);
    expect(hdr.dims).to.eql(full.dims);
  });

  it('should refuse to expand sparse arrays past MAX_DENSE_ELEMENTS', async () => {
    const buf = await readArrayBuffer('sparse.mat');
    const full = new MatHeader(buf);
    const limit = MatHeader.MAX_DENSE_ELEMENTS;
    try {
      MatHeader.MAX_DENSE_ELEMENTS = full.dview!.length - 1;
      expect(() => new MatHeader(buf)).to.throw(/MAX_DENSE_ELEMENTS/);
      MatHeader.MAX_DENSE_ELEMENTS = full.dview!.length;
      expect(new MatHeader(buf).dview!.length).to.equal(full.dview!.length);
    } finally {
      MatHeader.MAX_DENSE_ELEMENTS = limit;
    }
  });

  it('should count complex parts against MAX_DENSE_ELEMENTS', async () => {
    const buf = await readArrayBuffer('sparse_complex.mat');
    const full = new MatHeader(buf);
    const limit = MatHeader.MAX_DENSE_ELEMENTS;
    try {
      MatHeader.MAX_DENSE_ELEMENTS = full.dview!.length;
      expect(() => new MatHeader(buf)).to.throw(/MAX_DENSE_ELEMENTS/);
    } finally {
      MatHeader.MAX_DENSE_ELEMENTS = limit;
    }
  });

  it('should warn once for many 64-bit values that do not fit', () => {
    const big = new BigUint64Array(1000).fill(1n << 60n);
    const hdr = new MatHeader(
      makeMat({
        cls: 15,
        dims: [1, 1000],
        values: [[MI.UINT64, new Uint8Array(big.buffer)]],
      }),
    );
    expect(hdr.dview![0]).to.equal(Infinity);
    expect(console.warn).toHaveBeenCalledTimes(1);
    expect(vi.mocked(console.warn).mock.calls[0]![0]).to.contain('1000 64-bit');
  });
});
