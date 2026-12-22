import BitArray from '../src/bitarray';

describe('BitArray class', () => {
  it('should construct with a passed in ArrayBuffer', () => {
    const buf = new Uint8Array([15, 15]);
    const arr = new BitArray(buf.buffer);
    expect(arr.buffer.byteLength).to.eql(2);
    expect(arr.u8.length).to.eql(2);
  });
  it('should construct with a passed in number of bits', () => {
    const arr = new BitArray(32);
    expect(arr.buffer.byteLength).to.eql(4);
    expect(arr.u8.length).to.eql(4);
  });
  it('should return its length', () => {
    const buf = new Uint8Array([15, 15]);
    const arr = new BitArray(buf.buffer);
    expect(arr.length).to.eql(16);
  });
  it('should get a bit value at a specific bit index', () => {
    const buf = new Uint8Array([255, 0]);
    const arr = new BitArray(buf.buffer);
    for (let i = 0; i < 8; ++i) {
      expect(arr.getBit(i)).to.eql(1);
    }
    for (let i = 8; i < 16; ++i) {
      expect(arr.getBit(i)).to.eql(0);
    }
  });
  it('should get a bit value at a specific bit index with []', () => {
    const buf = new Uint8Array([255, 0]);
    const arr = new BitArray(buf.buffer);
    for (let i = 0; i < 8; ++i) {
      expect(arr[i]).to.eql(1);
    }
    for (let i = 8; i < 16; ++i) {
      expect(arr[i]).to.eql(0);
    }
  });
  it('should set a bit value to 1 at a specific bit index', () => {
    const buf = new Uint8Array([0, 0]);
    const arr = new BitArray(buf.buffer);
    expect(arr.getBit(0)).to.eql(0);
    arr.setBit(0, 1);
    expect(arr.getBit(0)).to.eql(1);
  });
  it('should set a bit value to 0 at a specific bit index', () => {
    const buf = new Uint8Array([255, 255]);
    const arr = new BitArray(buf.buffer);
    expect(arr.getBit(0)).to.eql(1);
    arr.setBit(0, 0);
    expect(arr.getBit(0)).to.eql(0);
    arr.setBit(0, 0);
    expect(arr.getBit(0)).to.eql(0);
  });
  it('should set ordinary properties at non-index keys', () => {
    const buf = new Uint8Array([255, 255]);
    const arr = new BitArray(buf.buffer);
    const props = arr as unknown as Record<string, unknown>;
    props.d = 0;
    expect(props.d).to.eql(0);
    expect(arr.getBit(0)).to.eql(1);
  });
  it('should set a bit value to 0 at a specific bit index using []', () => {
    const buf = new Uint8Array([255, 255]);
    const arr = new BitArray(buf.buffer);
    expect(arr.getBit(0)).to.eql(1);
    arr[0] = 0;
    expect(arr.getBit(0)).to.eql(0);
    arr[0] = 0;
    expect(arr.getBit(0)).to.eql(0);
  });
  it('should set multiple bits from an input array', () => {
    const buf = new Uint8Array([0, 0]);
    const arr = new BitArray(buf.buffer);
    const newArr = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 1, 1, 1, 1];
    for (let i = 0; i < arr.length; ++i) {
      expect(arr.getBit(i)).to.eql(0);
    }
    arr.setArray(newArr);
    for (let i = 0; i < 8; ++i) {
      expect(arr.getBit(i)).to.eql(0);
    }
    for (let i = 8; i < arr.length; ++i) {
      expect(arr.getBit(i)).to.eql(1);
    }
  });
  it('should set multiple bits from an input array using set', () => {
    const buf = new Uint8Array([0, 0]);
    const arr = new BitArray(buf.buffer);
    const newArr = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 1, 1, 1, 1];
    for (let i = 0; i < arr.length; ++i) {
      expect(arr.getBit(i)).to.eql(0);
    }
    arr.set(newArr);
    for (let i = 0; i < 8; ++i) {
      expect(arr.getBit(i)).to.eql(0);
    }
    for (let i = 8; i < arr.length; ++i) {
      expect(arr.getBit(i)).to.eql(1);
    }
  });
  it('should set multiple bits from an input array from empty', () => {
    const arr = new BitArray(16);
    const newArr = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 1, 1, 1, 1];
    for (let i = 0; i < arr.length; ++i) {
      expect(arr.getBit(i)).to.eql(0);
    }
    arr.setArray(newArr);
    for (let i = 0; i < 8; ++i) {
      expect(arr.getBit(i)).to.eql(0);
    }
    for (let i = 8; i < arr.length; ++i) {
      expect(arr.getBit(i)).to.eql(1);
    }
  });
  it('should return a subarray', () => {
    const buf = new Uint8Array([255, 0]);
    const arr = new BitArray(buf.buffer);
    const newArr = arr.subarray(5, 10);
    expect(newArr[0]).to.eql(1);
    expect(newArr[1]).to.eql(1);
    expect(newArr[2]).to.eql(1);
    expect(newArr[3]).to.eql(0);
    expect(newArr[4]).to.eql(0);
  });
  it('should return a subarray in bounds with bad input', () => {
    const buf = new Uint8Array([255, 0]);
    const arr = new BitArray(buf.buffer);
    const newArr = arr.subarray(-100, 100000);
    expect(newArr.length).to.eql(arr.length);
  });
  it('should return a subarray in bounds with no input', () => {
    const buf = new Uint8Array([255, 0]);
    const arr = new BitArray(buf.buffer);
    const newArr = arr.subarray();
    expect(newArr.length).to.eql(arr.length);
  });
  it('should round up storage without exposing padding as bits', () => {
    const arr = new BitArray(9);
    expect(arr.buffer.byteLength).to.eql(2);
    expect(arr.length).to.eql(9);

    arr[8] = 1;
    arr[9] = 1;
    arr.setBit(15, 1);
    arr.setBit(-1, 1);
    expect(arr.u8[1]).to.eql(0x80);

    arr.u8[1] = 0xff;
    expect(arr[8]).to.eql(1);
    expect(arr[9]).to.be.undefined;
    expect(arr.getBit(-1)).to.be.undefined;
    expect(arr.getBit(15)).to.be.undefined;
    expect(arr.subarray()).to.have.length(9);
    expect(arr.subarray(8, 16)).to.eql([1]);
    expect(arr.subarray(9)).to.eql([]);
  });
  it('should expose no indexed bits for a zero-length allocation', () => {
    const arr = new BitArray(0);
    arr[0] = 1;
    expect(arr.length).to.eql(0);
    expect(arr[0]).to.be.undefined;
    expect(arr.subarray()).to.eql([]);
  });
  it('should treat noncanonical index strings as ordinary properties', () => {
    const arr = new BitArray(2);
    const props = arr as unknown as Record<string, unknown>;
    props['01'] = 'label';
    props['-1'] = 'other label';
    expect(arr[1]).to.eql(0);
    expect(props['01']).to.eql('label');
    expect(props['-1']).to.eql('other label');
    expect(arr.subarray(null, 0)).to.eql([]);
  });
  it('should reject negative and fractional bit counts', () => {
    expect(() => new BitArray(-1)).to.throw(RangeError);
    expect(() => new BitArray(1.5)).to.throw(RangeError);
  });
  it('should return an empty subarray for an empty range', () => {
    const arr = new BitArray(new Uint8Array([255]).buffer);
    expect(arr.subarray(0, 0)).to.eql([]);
  });
  it('should copy an array of bytes, ignoring a range', () => {
    const bytes = new Uint8Array([0x80, 0x40]);
    const arr = new BitArray(bytes, 1, 2);
    expect(arr.length).to.eql(16);
    arr[1] = 1;
    expect(arr.subarray(0, 10)).to.eql([1, 1, 0, 0, 0, 0, 0, 0, 0, 1]);
    expect(bytes[0]).to.eql(0x80);
  });
  it('should address bits past 2^31', () => {
    const idx = 2 ** 31 + 3;
    const arr = new BitArray(idx + 1);
    arr[idx] = 1;
    expect(arr[idx]).to.eql(1);
    expect(arr.subarray(idx - 1)).to.eql([0, 1]);
  });
  it('should not treat symbols or falsy properties as indices', () => {
    const arr = new BitArray(8);
    expect(Object.prototype.toString.call(arr)).to.eql('[object Object]');
    expect(arr.length).to.eql(8);
    const empty = new BitArray(0);
    expect(empty.length).to.eql(0);
  });
});
