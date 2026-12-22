import { isArrayBuffer } from './util';

// Bits are stored MSB first. idx / 8 rather than idx >> 3, which overflows
// for indices past 2^31.
function readBit(u8, idx) {
  return (u8[Math.floor(idx / 8)] >> (7 - (idx & 7))) & 1;
}

function writeBit(u8, idx, val) {
  const mask = 0x80 >> (idx & 7);
  if (val) {
    u8[Math.floor(idx / 8)] |= mask;
  } else {
    u8[Math.floor(idx / 8)] &= ~mask;
  }
}

/**
 * BitArray class implementing the JS `TypedArray` interface
 * for a binary array.
 */
class BitArray {
  /**
   * Constructor for `BitArray`
   *
   * This allows you to provide either an `ArrayBuffer` with pre-existing
   * data or a requested bit-size of the BitArray.
   *
   * @example <caption>Setting up BitArray with requested number of bits</caption>
   * const arr = new BitArray(32);
   *
   * @example <caption>Setting up BitArray from another ArrayBuffer</caption>
   * const u8_arr = new Uint8Array([255, 230]);
   * const arr = new BitArray(u8_arr.buffer);
   *
   * @example <caption>Viewing part of an ArrayBuffer, like a typed array</caption>
   * // 16 bits starting at byte 512
   * const arr = new BitArray(buffer, 512, 16);
   *
   * @memberOf BitArray
   * @param {ArrayBuffer|ArrayLike<number>|number} buf - Either an existing
   *   buffer containing data, an array of bytes to copy, or a number
   *   indicating the size of the BitArray, a non-negative integer
   * @param {number} [byteOffset=0] - Byte offset into `buf` where the bits
   *   start. Like typed arrays, only an ArrayBuffer uses the range.
   * @param {number} [length] - Number of bits; defaults to the rest of `buf`
   * @returns {BitArray}
   */
  constructor(buf, byteOffset, length) {
    if (typeof buf === 'number') {
      if (!Number.isSafeInteger(buf) || buf < 0) {
        throw new RangeError(
          'BitArray length must be a non-negative safe integer',
        );
      }
      this.buffer = new ArrayBuffer(Math.ceil(buf / 8));
      this.u8 = new Uint8Array(this.buffer);
      this._length = buf;
    } else if (isArrayBuffer(buf)) {
      this.buffer = buf;
      this.u8 =
        length === undefined
          ? new Uint8Array(buf, byteOffset || 0)
          : new Uint8Array(buf, byteOffset || 0, Math.ceil(length / 8));
      // The last byte may hold padding past `length`; it isn't data
      this._length = length === undefined ? this.u8.byteLength * 8 : length;
    } else {
      this.u8 = new Uint8Array(buf);
      this.buffer = this.u8.buffer;
      this._length = this.u8.byteLength * 8;
    }
    return new Proxy(this, {
      get(obj, prop) {
        if (BitArray._isIndex(prop)) {
          return obj.getBit(Number(prop));
        }
        return obj[prop];
      },
      set(obj, prop, value) {
        if (BitArray._isIndex(prop)) {
          obj.setBit(Number(prop), value);
        } else {
          obj[prop] = value;
        }
        return true;
      },
    });
  }

  /**
   * Whether a property key is a canonical array index, like '0' or '12'.
   *
   * @private
   * @memberOf BitArray
   * @param {string|symbol} prop
   * @returns {boolean}
   */
  static _isIndex(prop) {
    if (typeof prop !== 'string') {
      return false;
    }
    // Most named properties start with a non-digit; skip the regex for them
    const c = prop.charCodeAt(0);
    return c >= 48 && c <= 57 && /^(0|[1-9]\d*)$/.test(prop);
  }

  /**
   * Wrapper around `BitArray.setArray` to ensure further
   * compliance to TypedArray interface.
   *
   * @param {ArrayLike|Array} array
   * @see {@link setArray} for further information.
   */
  set(array) {
    this.setArray(array);
  }

  /**
   * Get the bit (0 or 1) at bit index `idx`
   *
   * @example <caption>Getting a bit at index 0 with getBit</caption>
   * // returns 1
   * const u8_arr = new Uint8Array([255, 0]);
   * const arr = new BitArray(u8_arr.buffer);
   * arr.getBit(0)
   *
   * @example <caption>Getting a bit at index 0 with []</caption>
   * // returns 1
   * const u8_arr = new Uint8Array([255, 0]);
   * const arr = new BitArray(u8_arr.buffer);
   * arr[0]
   *
   * @memberOf BitArray
   * @param {number} idx - Bit index
   * @returns {number|undefined} 0 or 1 depending on if bit at `idx` is
   *   set, or undefined if `idx` is out of range
   */
  getBit(idx) {
    if (!Number.isInteger(idx) || idx < 0 || idx >= this._length) {
      return undefined;
    }
    return readBit(this.u8, idx);
  }

  /**
   * Size of `BitArray`
   *
   * @example <caption>Getting the length of BitArray</caption>
   * // returns 16
   * const u8_arr = new Uint8Array([255, 0]);
   * const arr = new BitArray(u8_arr.buffer);
   * arr.length
   *
   * @memberOf BitArray
   * @returns {number} The size of `BitArray` in number of bits
   */
  get length() {
    return this._length;
  }

  /**
   * Set the bit at bit index `idx`
   *
   * Note: Non-zero `val` will set the bit to 1. 0 or undefined
   * `val` will set the bit to 0. Indices outside the array are ignored.
   *
   * @example <caption>Set the bit at index 0 to 1</caption>
   * const u8_arr = new Uint8Array([255, 0]);
   * const arr = new BitArray(u8_arr.buffer);
   * arr.setBit(0, 1);
   *
   * @memberOf BitArray
   * @param {number} idx - Bit index to set bit
   * @param {number?} val Value of bit to set (0 or 1)
   */
  setBit(idx, val) {
    if (!Number.isInteger(idx) || idx < 0 || idx >= this._length) {
      return;
    }
    writeBit(this.u8, idx, val);
  }

  /**
   * Set the BitArray to `array`
   *
   * @example <caption>Set the BitArray to another binary array</caption>
   * const arr = new BitArray(4);
   * arr.setArray([1, 0, 0, 0);
   *
   * @memberOf BitArray
   * @param {ArrayLike|number[]|BitArray} array - An array of binary data
   */
  setArray(array) {
    // Iterate over `array.length` in case `.forEach`
    // hasn't been defined for `array`'s type
    const len = Math.min(array.length, this.length);
    // `this` is the Proxy, so read u8 once instead of once per bit
    const u8 = this.u8;
    for (let i = 0; i < len; i++) {
      writeBit(u8, i, array[i]);
    }
  }

  /**
   * Returns the binary array from [start, stop)
   *
   * Note: if `start` and `stop` aren't provided,
   * this will return the entire array from [0, array.length].
   *
   * @example <caption>Get the subarray from 0 to 4</caption>
   * // returns [1, 1, 1, 1]
   * const u8_arr = new Uint8Array([255, 0]);
   * const arr = new BitArray(u8_arr);
   * arr.subarray(0, 4);
   *
   * @memberOf BitArray
   * @param {number?} start - Start bit index
   * @param {number?} stop - Stop bit index
   * @returns {number[]} Binary array in [`start`, `stop`)
   */
  subarray(start, stop) {
    const sub = [];
    const length = this.length;
    start = Math.max(Math.trunc(start) || 0, 0);
    stop = stop == null ? length : Math.min(Math.trunc(stop) || 0, length);
    // `this` is the Proxy, so read u8 once instead of once per bit
    const u8 = this.u8;
    for (let i = start; i < stop; i++) {
      sub.push(readBit(u8, i));
    }
    return sub;
  }
}

export default BitArray;
