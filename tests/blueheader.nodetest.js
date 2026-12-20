import { readArrayBuffer } from './helpers';
import { BlueHeader } from '../src/bluefile';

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
    for (let prop in keywords) {
      expect(hdr.ext_header[prop]).to.equal(keywords[prop]);
    }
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
    hdr.setExtHeader(buf.slice(...range));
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
    expect(hdr.buf.byteLength).to.eql(1024);
    expect(hdr.dview.length).to.eql(8192);
    expect(hdr.version).to.eql('BLUE');
    expect(hdr.headrep).to.eql('EEEI');
    expect(hdr.datarep).to.eql('EEEI');
    expect(hdr.timecode).to.eql(0);
    expect(hdr.type).to.eql(1000);
    expect(hdr['class']).to.eql(1);
    expect(hdr.format).to.eql('SP');
    expect(hdr.spa).to.eql(1);
    expect(hdr.bps).to.eql(0.125);
    expect(hdr.bpa).to.eql(0.125);
    expect(hdr.ape).to.eql(1);
    expect(hdr.bpe).to.eql(0.125);
    expect(hdr.size).to.eql(8192);
    expect(hdr.xstart).to.eql(0.0);
    expect(hdr.xdelta).to.eql(1.0);
    expect(hdr.xunits).to.eql(1);
    expect(hdr.subsize).to.eql(1);
    expect(hdr.ystart).to.be.undefined;
    expect(hdr.ydelta).to.be.undefined;
    expect(hdr.yunits).to.eql(0);
    expect(hdr.data_start).to.eql(512.0);
    expect(hdr.data_size).to.eql(128);
    expect(hdr.dview.getBit(0)).to.eql(0);
    expect(hdr.dview.getBit(1)).to.eql(1);
    expect(hdr.dview.getBit(2)).to.eql(0);
    expect(hdr.dview.getBit(3)).to.eql(0);
    expect(hdr.dview.getBit(4)).to.eql(0);
    expect(hdr.dview.getBit(5)).to.eql(0);
    expect(hdr.dview.getBit(6)).to.eql(1);
    expect(hdr.dview.getBit(7)).to.eql(0);
  });
  it('should parse complex float data from buffer', async () => {
    const buf = await readArrayBuffer('pulse_cx.tmp');
    const hdr = new BlueHeader(buf);
    expect(hdr.buf.byteLength).to.equal(131584);
    expect(hdr.dview.length).to.equal(400);
    expect(hdr.version).to.equal('BLUE');
    expect(hdr.headrep).to.equal('EEEI');
    expect(hdr.datarep).to.equal('EEEI');
    expect(hdr.timecode).to.equal(0);
    expect(hdr.type).to.equal(1000);
    expect(hdr['class']).to.equal(1);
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
    expect(hdr.buf.byteLength).to.equal(2560);
    expect(hdr.dview.length).to.equal(1024);
    expect(hdr.version).to.equal('BLUE');
    expect(hdr.headrep).to.equal('EEEI');
    expect(hdr.datarep).to.equal('EEEI');
    expect(hdr.timecode).to.equal(0);
    expect(hdr.type).to.equal(1000);
    expect(hdr['class']).to.equal(1);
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
    expect(hdr.dview[0]).to.equal(0);
    expect(hdr.dview[1]).to.equal(1);
    expect(hdr.dview[2]).to.equal(2);
    expect(hdr.dview[1021]).to.equal(1021);
    expect(hdr.dview[1022]).to.equal(1022);
    expect(hdr.dview[1023]).to.equal(1023);
  });
});
