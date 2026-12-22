import { isArrayBuffer } from './util';

type BitValue = 0 | 1;

// Bits are stored MSB first. idx / 8 rather than idx >> 3, which overflows
// for indices past 2^31.
function readBit(u8: Uint8Array, idx: number): BitValue {
  return ((u8[Math.floor(idx / 8)]! >> (7 - (idx & 7))) & 1) as BitValue;
}

function writeBit(u8: Uint8Array, idx: number, val?: number): void {
  const mask = 0x80 >> (idx & 7);
  if (val) {
    u8[Math.floor(idx / 8)]! |= mask;
  } else {
    u8[Math.floor(idx / 8)]! &= ~mask;
  }
}

/**
 * BitArray class implementing the JS `TypedArray` interface
 * for a binary array.
 */
class BitArray {
  buffer: ArrayBufferLike;
  u8: Uint8Array;
  /** Number of bits; the last byte of `u8` may hold padding past it. */
  _length: number;

  /**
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
   * @param buf - Either an existing buffer containing data, an array of
   *   bytes to copy, or a non-negative integer bit count
   * @param byteOffset - Byte offset into `buf` where the bits start. Like
   *   typed arrays, only an ArrayBuffer uses the range.
   * @param length - Number of bits; defaults to the rest of `buf`
   * @throws {RangeError} if `buf` is a negative or non-integer bit count
   */
  constructor(
    buf: ArrayBuffer | ArrayLike<number> | number,
    byteOffset?: number,
    length?: number,
  ) {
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
      this._length = length === undefined ? this.u8.byteLength * 8 : length;
    } else {
      this.u8 = new Uint8Array(buf);
      this.buffer = this.u8.buffer;
      this._length = this.u8.byteLength * 8;
    }
    return new Proxy(this, {
      get(obj: BitArray, prop: string | symbol): unknown {
        if (BitArray._isIndex(prop)) {
          return obj.getBit(Number(prop));
        }
        return (obj as unknown as Record<string | symbol, unknown>)[prop];
      },
      set(obj: BitArray, prop: string | symbol, value: unknown): boolean {
        if (BitArray._isIndex(prop)) {
          obj.setBit(Number(prop), value as number);
        } else {
          (obj as unknown as Record<string | symbol, unknown>)[prop] = value;
        }
        return true;
      },
    });
  }

  /**
   * Whether a property key is a canonical array index, like '0' or '12'.
   *
   * @private
   */
  static _isIndex(prop: string | symbol): prop is string {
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
   */
  set(array: ArrayLike<number>): void {
    this.setArray(array);
  }

  /**
   * Get the bit (0 or 1) at bit index `idx`, or undefined if `idx` is out
   * of range.
   *
   * @example
   * // returns 1
   * const arr = new BitArray(new Uint8Array([255, 0]).buffer);
   * arr.getBit(0)
   */
  getBit(idx: number): BitValue | undefined {
    if (!Number.isInteger(idx) || idx < 0 || idx >= this._length) {
      return undefined;
    }
    return readBit(this.u8, idx);
  }

  /** Size of the `BitArray` in bits. */
  get length(): number {
    return this._length;
  }

  /**
   * Set the bit at bit index `idx`. Non-zero `val` sets the bit to 1; 0 or
   * undefined sets it to 0. Indices outside the array are ignored.
   */
  setBit(idx: number, val?: number): void {
    if (!Number.isInteger(idx) || idx < 0 || idx >= this._length) {
      return;
    }
    writeBit(this.u8, idx, val);
  }

  /** Set the BitArray's bits from an array of 0s and 1s. */
  setArray(array: ArrayLike<number>): void {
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
   * Returns the bits in [start, stop); the whole array by default.
   */
  subarray(start?: number | null, stop?: number | null): BitValue[] {
    const sub: BitValue[] = [];
    const length = this.length;
    const first = Math.max(Math.trunc(start ?? 0) || 0, 0);
    const end = Math.min(Math.trunc(stop ?? length) || 0, length);
    // `this` is the Proxy, so read u8 once instead of once per bit
    const u8 = this.u8;
    for (let i = first; i < end; i++) {
      sub.push(readBit(u8, i));
    }
    return sub;
  }

  /** The bit at an index, or undefined past the end. */
  [index: number]: BitValue | undefined;
}

export default BitArray;
