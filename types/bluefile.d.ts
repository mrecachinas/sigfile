import BitArray from "./bitarray";
import { BaseFileReader } from "./basefilereader";

export interface BlueHeaderOptions {
  ext_header_type?: "dict" | "json" | "list";
}

export interface BlueHeaderConstructorOptions extends BlueHeaderOptions {
  /** Parse only the header; size is set but dview isn't. Used by readheader(). */
  header_only?: boolean;
}

type TypedArray =
  | Int8Array
  | Uint8Array
  | Int16Array
  | Int32Array
  | Float32Array
  | Float64Array;

export type BlueHeaderData =
  | ArrayBuffer
  | ArrayLike<number>
  | ArrayLike<number>[]
  | TypedArray[];

export declare class BlueHeader {
  buf: ArrayBuffer;
  options: BlueHeaderOptions;
  version: string;
  headrep: string;
  datarep: string;
  littleEndianData: boolean;
  ext_start: number;
  ext_size: number;
  type: number;
  class: number;
  format: string;
  timecode: number;
  xstart: number;
  xdelta: number;
  xunits: number;
  yunits: number;
  subsize: number;
  ystart: number | undefined;
  ydelta: number | undefined;
  data_start: number;
  data_size: number;
  /** Undefined when the file has no extended header. */
  ext_header?: Record<string, unknown> | Array<{ tag: string; value: unknown }>;
  spa: number;
  bps: number;
  bpa: number;
  ape: number;
  bpe: number;
  size: number;
  /** Undefined after readheader(), which doesn't load the data. */
  dview?: TypedArray | BitArray;
  file: File | Blob | undefined;
  file_name: string | undefined;

  constructor(buf: ArrayBuffer | null, options?: BlueHeaderConstructorOptions);

  setHeader(): void;
  /**
   * Set dview from in-memory data: an ArrayBuffer, a typed array, an array
   * of numbers, or a 2-D array of numbers or typed arrays. An ArrayBuffer
   * can be limited to the byte range [offset, data_end).
   */
  setData(
    buf: BlueHeaderData | null,
    offset?: number,
    data_end?: number,
    littleEndian?: boolean,
  ): void;
  /**
   * Byte range [start, end) of an extended header that a header-only parse
   * couldn't reach, or null. readheader() reads and unpacks it for you.
   */
  pendingExtHeaderRange(): [number, number] | null;
  /** Unpack extended header bytes read from pendingExtHeaderRange(). */
  setExtHeader(extBuf: ArrayBuffer): void;
  createArray(
    buf: BlueHeaderData | null,
    offset?: number,
    length?: number,
  ): TypedArray | BitArray;
  unpack_keywords(
    buf: ArrayBuffer,
    lbuf: number,
    offset: number,
    littleEndian: boolean,
  ): Record<string, unknown> | Array<{ tag: string; value: unknown }>;
}

export declare class BlueFileReader extends BaseFileReader<BlueHeader> {
  constructor(options?: BlueHeaderOptions);
}
