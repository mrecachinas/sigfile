import { readArrayBuffer } from './helpers';
import { MatHeader, MatFileReader } from '../src/matfile';

describe('MatHeader', () => {
  it('should parse the mat-file header from buffer', async () => {
    const buf = await readArrayBuffer('sin.mat');
    const hdr = new MatHeader(buf);

    expect(hdr.buf.byteLength).to.equal(16208);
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
    expect(hdr.dview.length).to.be.greaterThan(0);
    // Sine wave values should be in [-1, 1]
    for (let i = 0; i < hdr.dview.length; i++) {
      expect(hdr.dview[i]).to.be.at.least(-1.0);
      expect(hdr.dview[i]).to.be.at.most(1.0);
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
