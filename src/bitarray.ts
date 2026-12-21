/**
 * BitArray class implementing the JS `TypedArray` interface
 * for a binary array.
 */

type BitValue = 0 | 1;

class BitArray {
  buffer: ArrayBuffer;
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
   * @param buf - Either an existing buffer containing data or a
   *   non-negative integer bit count
   * @throws {RangeError} if `buf` is a negative or non-integer bit count
   * @param byteOffset - Byte offset into `buf` where the bits start
   * @param length - Number of bits; defaults to the rest of `buf`
   */
  constructor(buf: ArrayBuffer | number, byteOffset?: number, length?: number) {
    if (typeof buf === 'number') {
      if (!Number.isSafeInteger(buf) || buf < 0) {
        throw new RangeError(
          'BitArray length must be a non-negative safe integer',
        );
      }
      this.buffer = new ArrayBuffer(Math.ceil(buf / 8));
      this.u8 = new Uint8Array(this.buffer);
      this._length = buf;
    } else {
      this.buffer = buf;
      this.u8 =
        length === undefined
          ? new Uint8Array(buf, byteOffset || 0)
          : new Uint8Array(buf, byteOffset || 0, Math.ceil(length / 8));
      this._length = length === undefined ? this.u8.byteLength * 8 : length;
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
    const v = this.u8[Math.floor(idx / 8)]!;
    const off = idx & 0x7;
    return ((v >> (7 - off)) & 1) as BitValue;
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
    const byte = Math.floor(idx / 8);
    const off = idx & 0x7;
    if (val) {
      this.u8[byte]! |= 0x80 >> off;
    } else {
      this.u8[byte]! &= ~(0x80 >> off);
    }
  }

  /** Set the BitArray's bits from an array of 0s and 1s. */
  setArray(array: ArrayLike<number>): void {
    // Iterate over `array.length` in case `.forEach`
    // hasn't been defined for `array`'s type
    const len = Math.min(array.length, this.length);
    for (let i = 0; i < len; i++) {
      this.setBit(i, array[i]);
    }
  }

  /**
   * Returns the bits in [start, stop); the whole array by default.
   */
  subarray(start?: number | null, stop?: number | null): BitValue[] {
    const sub: BitValue[] = [];
    start = Math.trunc(start ?? 0);
    start = start < 0 ? 0 : start;
    stop = Math.trunc(stop ?? this.length);
    stop = stop > this.length ? this.length : stop;
    for (let i = start; i < stop; i++) {
      sub.push(this.getBit(i)!);
    }
    return sub;
  }

  /** The bit at an index, or undefined past the end. */
  [index: number]: BitValue | undefined;
}

export default BitArray;
