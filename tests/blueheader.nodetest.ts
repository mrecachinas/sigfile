import BitArray from '../src/bitarray';
import { BlueHeader, type BlueTypedArray } from '../src/bluefile';
import { bluefileToBigEndian, readArrayBuffer, valuesOf } from './helpers';

describe('BlueHeader', () => {
  it('should load keywords correctly from buffer', async () => {
    const buf = await readArrayBuffer('keyword_test_file.tmp');
    const hdr = new BlueHeader(buf, {});
    expect(hdr.type).to.equal(1000);
    expect(hdr.format).to.equal('SB');
    expect(hdr.size).to.equal(0);
    expect(hdr.ext_start).to.equal(1);
    expect(hdr.ext_size).to.equal(224);
    expect(hdr.data_start).to.equal(512);
    expect(hdr.data_size).to.equal(0);

    const keywords = {
      B_TEST: 123,
      I_TEST: 1337,
      L_TEST: 113355,
      X_TEST: 987654321,
      F_TEST: 0.12345000356435776,
      D_TEST: 9.87654321,
      O_TEST: 255,
      STRING_TEST: 'Hello World',
      B_TEST2: 99,
      STRING_TEST2: 'Goodbye World',
    };
    expect(hdr.ext_header).to.include(keywords);
  });
  it('should give an empty dview when the file ends where its data starts', async () => {
    const buf = (await readArrayBuffer('sin.tmp')).slice(0, 512);
    new DataView(buf).setFloat64(40, 0, true); // data_size
    const hdr = new BlueHeader(buf);
    expect(hdr.dview).to.be.instanceOf(Float64Array);
    expect(hdr.dview!.length).to.equal(0);
    expect(hdr.size).to.equal(0);
  });
  it('should load type 1000 SD data correctly from buffer', async () => {
    const buf = await readArrayBuffer('sin.tmp');
    const hdr = new BlueHeader(buf);
    expect(hdr.type).to.equal(1000);
    expect(hdr.format).to.equal('SD');
    expect(hdr.size).to.equal(4096);
    expect(hdr.ext_start).to.equal(0);
    expect(hdr.ext_size).to.equal(0);
    expect(hdr.data_start).to.equal(512);
    expect(hdr.data_size).to.equal(32768);
  });
  it('should read a header without the extended keywords or sample payload', async () => {
    const buf = await readArrayBuffer('penny.prm');
    const hdr = new BlueHeader(buf.slice(0, 512), { header_only: true });
    expect(hdr.ext_size).to.equal(320);
    expect(hdr.size).to.equal(128);
    expect(hdr.dview).to.be.undefined;
    const range = hdr.pendingExtHeaderRange();
    expect(range).to.eql([131584, 131904]);
    hdr.setExtHeader(buf.slice(...range!));
    expect(hdr.ext_header).to.eql(new BlueHeader(buf).ext_header);
    expect(hdr.pendingExtHeaderRange()).to.be.null;
  });
  it('should flatten rows from a single-argument setData call', () => {
    const hdr = new BlueHeader(null);
    hdr.format = 'SI';
    hdr.class = 1;
    hdr.setData([[1, 2], [3]]);
    expect(hdr.dview).to.eql(new Int16Array([1, 2, 3]));
    expect(hdr.size).to.equal(3);
  });
  it('should keep the position of missing values when flattening', () => {
    const hdr = new BlueHeader(null);
    hdr.format = 'SI';
    hdr.class = 1;
    const sparse: number[] = [1];
    sparse[2] = 3;
    hdr.setData([sparse, [4]]);
    expect(hdr.dview).to.eql(new Int16Array([1, 0, 3, 4]));
  });
  it('should flatten more rows than apply() accepts as arguments', () => {
    const rows = 500000;
    const data = [];
    for (let ii = 0; ii < rows; ii++) {
      data.push([ii, -ii]);
    }
    const hdr = new BlueHeader(null);
    hdr.format = 'SF';
    hdr.class = 2;
    hdr.subsize = 2;
    hdr.setData(data);
    expect(hdr.size).to.equal(rows);
    expect(Array.from(hdr.dview!.subarray(2468, 2470))).to.eql([1234, -1234]);
  });
  it('should load type 2000 SD data correctly from buffer', async () => {
    const buf = await readArrayBuffer('penny.prm');
    const hdr = new BlueHeader(buf);
    expect(hdr.type).to.equal(2000);
    expect(hdr.format).to.equal('SD');
    expect(hdr.size).to.equal(128);
    expect(hdr.ext_start).to.equal(257);
    expect(hdr.ext_size).to.equal(320);
    expect(hdr.data_start).to.equal(512);
    expect(hdr.data_size).to.equal(131072);
  });
  it('should parse scalar packed data from buffer', async () => {
    const buf = await readArrayBuffer('scalarpacked.tmp');
    const hdr = new BlueHeader(buf);
    expect(hdr.buf!.byteLength).to.eql(1024);
    expect(hdr.dview!.length).to.eql(1024);
    expect(hdr.version).to.eql('BLUE');
    expect(hdr.headrep).to.eql('EEEI');
    expect(hdr.datarep).to.eql('EEEI');
    expect(hdr.timecode).to.eql(0);
    expect(hdr.type).to.eql(1000);
    expect(hdr.class).to.eql(1);
    expect(hdr.format).to.eql('SP');
    expect(hdr.spa).to.eql(1);
    expect(hdr.bps).to.eql(0.125);
    expect(hdr.bpa).to.eql(0.125);
    expect(hdr.ape).to.eql(1);
    expect(hdr.bpe).to.eql(0.125);
    expect(hdr.size).to.eql(1024);
    expect(hdr.xstart).to.eql(0.0);
    expect(hdr.xdelta).to.eql(1.0);
    expect(hdr.xunits).to.eql(1);
    expect(hdr.subsize).to.eql(1);
    expect(hdr.ystart).to.be.undefined;
    expect(hdr.ydelta).to.be.undefined;
    expect(hdr.yunits).to.eql(0);
    expect(hdr.data_start).to.eql(512.0);
    expect(hdr.data_size).to.eql(128);
    // First data byte (at data_start) is 0b11000111
    expect(hdr.dview!.subarray(0, 8)).to.eql([1, 1, 0, 0, 0, 1, 1, 1]);
  });
  it('should parse complex float data from buffer', async () => {
    const buf = await readArrayBuffer('pulse_cx.tmp');
    const hdr = new BlueHeader(buf);
    expect(hdr.buf!.byteLength).to.equal(131584);
    expect(hdr.dview!.length).to.equal(400);
    expect(hdr.version).to.equal('BLUE');
    expect(hdr.headrep).to.equal('EEEI');
    expect(hdr.datarep).to.equal('EEEI');
    expect(hdr.timecode).to.equal(0);
    expect(hdr.type).to.equal(1000);
    expect(hdr.class).to.equal(1);
    expect(hdr.format).to.equal('CF');
    expect(hdr.spa).to.equal(2);
    expect(hdr.bps).to.equal(4);
    expect(hdr.bpa).to.equal(8);
    expect(hdr.ape).to.equal(1);
    expect(hdr.bpe).to.equal(8);
    expect(hdr.size).to.equal(200);
    expect(hdr.xstart).to.equal(0.0);
    expect(hdr.xdelta).to.equal(1.0);
    expect(hdr.xunits).to.equal(1);
    expect(hdr.subsize).to.equal(1);
    expect(hdr.ystart).to.equal(undefined);
    expect(hdr.ydelta).to.equal(undefined);
    expect(hdr.yunits).to.equal(0);
    expect(hdr.data_start).to.equal(512.0);
    expect(hdr.data_size).to.equal(1600);
  });
  it('should parse bluefile int data from buffer', async () => {
    const buf = await readArrayBuffer('ramp.tmp');
    const hdr = new BlueHeader(buf);
    expect(hdr.buf!.byteLength).to.equal(2560);
    expect(hdr.dview!.length).to.equal(1024);
    expect(hdr.version).to.equal('BLUE');
    expect(hdr.headrep).to.equal('EEEI');
    expect(hdr.datarep).to.equal('EEEI');
    expect(hdr.timecode).to.equal(0);
    expect(hdr.type).to.equal(1000);
    expect(hdr.class).to.equal(1);
    expect(hdr.format).to.equal('SI');
    expect(hdr.spa).to.equal(1);
    expect(hdr.bps).to.equal(2);
    expect(hdr.bpa).to.equal(2);
    expect(hdr.ape).to.equal(1);
    expect(hdr.bpe).to.equal(2);
    expect(hdr.size).to.equal(1024);
    expect(hdr.xstart).to.equal(0.0);
    expect(hdr.xdelta).to.equal(1.0);
    expect(hdr.xunits).to.equal(1);
    expect(hdr.subsize).to.equal(1);
    expect(hdr.ystart).to.equal(undefined);
    expect(hdr.ydelta).to.equal(undefined);
    expect(hdr.yunits).to.equal(0);
    expect(hdr.data_start).to.equal(512.0);
    expect(hdr.data_size).to.equal(2048);
    expect(hdr.dview![0]).to.equal(0);
    expect(hdr.dview![1]).to.equal(1);
    expect(hdr.dview![2]).to.equal(2);
    expect(hdr.dview![1021]).to.equal(1021);
    expect(hdr.dview![1022]).to.equal(1022);
    expect(hdr.dview![1023]).to.equal(1023);
  });
});

describe('BlueHeader corrupt keywords', () => {
  // keyword_test_file.tmp is EEEI with its extended header at byte 512
  const withKeywordLength = async (index: number, lkey: number) => {
    const buf = await readArrayBuffer('keyword_test_file.tmp');
    const dv = new DataView(buf);
    let offset = 512;
    for (let ii = 0; ii < index; ii++) {
      offset += dv.getUint32(offset, true);
    }
    dv.setUint32(offset, lkey, true);
    return buf;
  };

  it('should reject a zero keyword length instead of looping forever', async () => {
    const buf = await withKeywordLength(0, 0);
    expect(() => new BlueHeader(buf)).to.throw(
      'Invalid extended header keyword size',
    );
  });

  it('should reject a keyword length past the extended header', async () => {
    const buf = await withKeywordLength(1, 0xffffffff);
    expect(() => new BlueHeader(buf)).to.throw(
      'Invalid extended header keyword size',
    );
  });

  it('should reject a keyword too short for its data', async () => {
    const buf = await readArrayBuffer('keyword_test_file.tmp');
    // The first keyword is B_TEST, format B (1 byte): claim no data bytes
    const dv = new DataView(buf);
    const lkey = dv.getUint32(512, true);
    dv.setUint16(512 + 4, lkey, true);
    dv.setUint8(512 + 6, lkey - 8);
    expect(() => new BlueHeader(buf)).to.throw(/Incomplete keyword data/);
  });
});

describe('BlueHeader.setData with packed bits', () => {
  it.each([
    ['a typed array', new Uint8Array([0x80, 0x40])],
    ['an array', [0x80, 0x40]],
    ['a 2-D array', [[0x80], [0x40]]],
  ])('should read every bit of %s of bytes', (_, data) => {
    const hdr = new BlueHeader(null);
    hdr.format = 'SP';
    hdr.class = 1;
    hdr.setData(data);
    expect(hdr.size).to.equal(16);
    expect(hdr.dview!.subarray(0, 10)).to.eql([1, 0, 0, 0, 0, 0, 0, 0, 0, 1]);
  });
});

describe('BlueHeader big-endian', () => {
  const FIXTURES = [
    'sin.tmp',
    'ramp.tmp',
    'pulse_cx.tmp',
    'penny.prm',
    'keyword_test_file.tmp',
    'lots_of_keywords.tmp',
    'scalarpacked.tmp',
  ];
  const VARIANTS = [
    { headrep: 'IEEE', datarep: 'EEEI', header: true, data: false },
    { headrep: 'EEEI', datarep: 'IEEE', header: false, data: true },
    { headrep: 'IEEE', datarep: 'IEEE', header: true, data: true },
  ];
  // Everything except the fields that describe byte order
  const fields = (hdr: BlueHeader) => {
    const { buf, dview, headrep, datarep, littleEndianData, ...rest } = hdr;
    return rest;
  };
  const values = (dview: BlueTypedArray | undefined) =>
    dview instanceof BitArray ? dview.subarray() : valuesOf(dview);

  for (const name of FIXTURES) {
    for (const variant of VARIANTS) {
      it(`should parse ${name} with headrep ${variant.headrep} and datarep ${variant.datarep}`, async () => {
        const buf = await readArrayBuffer(name);
        const expected = new BlueHeader(buf);
        const hdr = new BlueHeader(bluefileToBigEndian(buf, variant));
        expect(hdr.headrep).to.equal(variant.headrep);
        expect(hdr.datarep).to.equal(variant.datarep);
        expect(fields(hdr)).to.eql(fields(expected));
        expect(values(hdr.dview)).to.eql(values(expected.dview));
      });
    }
  }

  it('should view host-order data in place and copy swapped data', async () => {
    const buf = await readArrayBuffer('sin.tmp');
    expect(new BlueHeader(buf).dview!.buffer).to.equal(buf);
    const swapped = bluefileToBigEndian(buf);
    expect(new BlueHeader(swapped).dview!.buffer).to.not.equal(swapped);
  });

  it('should honor an explicit zero offset', () => {
    const hdr = new BlueHeader(null);
    hdr.format = 'SI';
    hdr.class = 1;
    const buf = new Uint8Array([0, 1, 0, 2]).buffer;
    hdr.setData(buf, 0, 2, false);
    expect(valuesOf(hdr.dview)).to.eql([1]);

    const native = new Uint8Array([1, 0, 2, 0]).buffer;
    hdr.setData(native, 0, 4, true);
    expect(valuesOf(hdr.dview)).to.eql([1, 2]);
    expect(hdr.dview!.buffer).to.equal(native);
  });

  it('should byte-swap a whole other-order buffer', () => {
    const hdr = new BlueHeader(null);
    hdr.format = 'SI';
    hdr.class = 1;
    hdr.setData(
      new Uint8Array([0, 1, 0, 2]).buffer,
      undefined,
      undefined,
      false,
    );
    expect(valuesOf(hdr.dview)).to.eql([1, 2]);
  });

  it.each([
    'VAX ',
    'CRAY',
    '\0\0\0\0',
  ])('should reject datarep %j instead of byte-swapping it', async (datarep) => {
    const buf = await readArrayBuffer('sin.tmp');
    new Uint8Array(buf, 8, 4).set(
      Array.from(datarep).map((c) => c.charCodeAt(0)),
    );
    expect(() => new BlueHeader(buf)).to.throw(
      /Unsupported Bluefile data representation/,
    );
    // The header itself is still readable
    const hdr = new BlueHeader(buf.slice(0, 512), { header_only: true });
    expect(hdr.size).to.equal(4096);
  });

  it('should drop a partial trailing value in either byte order', async () => {
    const buf = (await readArrayBuffer('sin.tmp')).slice(0, 512 + 20);
    new DataView(buf).setFloat64(40, 20, true); // 2.5 doubles
    const expected = valuesOf(new BlueHeader(buf).dview);
    expect(expected).to.have.length(2);
    const swapped = new BlueHeader(bluefileToBigEndian(buf));
    expect(valuesOf(swapped.dview)).to.eql(expected);
  });

  it('should read data from a SharedArrayBuffer at its offset', async () => {
    const buf = await readArrayBuffer('sin.tmp');
    const shared = new SharedArrayBuffer(buf.byteLength);
    new Uint8Array(shared).set(new Uint8Array(buf));
    const hdr = new BlueHeader(shared as unknown as ArrayBuffer);
    expect(valuesOf(hdr.dview)).to.eql(valuesOf(new BlueHeader(buf).dview));
    expect(hdr.dview!.buffer).to.equal(shared);
  });

  it('should not expose packed-bit padding as samples', async () => {
    const buf = await readArrayBuffer('scalarpacked.tmp');
    // Declare 9 bits of data: one byte plus one bit of the next
    new DataView(buf).setFloat64(40, 9 / 8, true);
    const hdr = new BlueHeader(buf);
    expect(hdr.dview!.length).to.equal(9);
    expect(hdr.size).to.equal(9);
    expect(hdr.dview!.subarray()).to.have.length(9);
    expect(hdr.dview![9]).to.be.undefined;
  });

  it('should support big-endian data on header-only reads', async () => {
    const buf = await readArrayBuffer('sin.tmp');
    const hdr = new BlueHeader(bluefileToBigEndian(buf).slice(0, 512), {
      header_only: true,
    });
    expect(hdr.size).to.equal(4096);
    expect(hdr.dview).to.be.undefined;
  });
});
