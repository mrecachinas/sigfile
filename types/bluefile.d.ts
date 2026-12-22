import BitArray from "./bitarray";
import { BaseFileReader } from "./basefilereader";
import { ChunkedDataView } from "./chunked-dataview";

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

export interface LazyReadOptions {
  lazy: true;
  /** Aborting rejects the open and any later getDataSlice() calls. */
  signal?: AbortSignal;
}

export interface DataSliceOptions {
  /** Aborting rejects this getDataSlice() call only. */
  signal?: AbortSignal;
}

/** A BlueHeader from a lazy read: it has no dview; fetch data on demand. */
export interface LazyBlueHeader extends BlueHeader {
  dview?: undefined;
  /** @internal */
  _chunkedView: ChunkedDataView;
  /**
   * Fetch elements [elementStart, elementEnd), clamped to size. An element
   * is bpe bytes: one atom for type 1000, one frame for type 2000. Resolves
   * to all scalars of those elements in host byte order; packed-bit (P)
   * formats resolve to a BitArray.
   */
  getDataSlice(
    elementStart: number,
    elementEnd: number,
    options?: DataSliceOptions,
  ): Promise<TypedArray | BitArray>;
  /** Discard cached data. */
  clearCache(): void;
}

export declare class BlueFileReader extends BaseFileReader<BlueHeader> {
  constructor(options?: BlueHeaderOptions);

  read(
    theFile: File | Blob,
    onload: (hdr: BlueHeader | null, err?: unknown) => void,
  ): void;
  /** Read only the header now and data on demand. */
  read(
    theFile: File | Blob,
    onload: null | undefined,
    options: LazyReadOptions,
  ): Promise<LazyBlueHeader>;

  read_http(
    href: string,
    onload: (hdr: BlueHeader | null, err?: unknown) => void,
  ): XMLHttpRequest;
  /**
   * Read only the header now and data on demand with HTTP Range requests.
   * The server must answer with 206 and, cross-origin, expose Content-Range.
   */
  read_http(
    href: string,
    onload: null | undefined,
    options: LazyReadOptions,
  ): Promise<LazyBlueHeader>;
}
