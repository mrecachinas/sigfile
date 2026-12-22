export default class BitArray {
  buffer: ArrayBuffer;
  u8: Uint8Array;
  readonly length: number;

  /** byteOffset and length (in bits) only apply to an ArrayBuffer. */
  constructor(
    buf: ArrayBuffer | ArrayLike<number> | number,
    byteOffset?: number,
    length?: number,
  );

  getBit(idx: number): 0 | 1 | undefined;
  setBit(idx: number, val: number): void;
  set(array: ArrayLike<number>): void;
  setArray(array: ArrayLike<number>): void;
  subarray(start?: number, stop?: number): number[];

  [index: number]: 0 | 1 | undefined;
}
