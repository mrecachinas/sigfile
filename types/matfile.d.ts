import { BaseFileReader } from "./basefilereader";

type TypedArray =
  | Int8Array
  | Uint8Array
  | Int16Array
  | Uint16Array
  | Int32Array
  | Uint32Array
  | Float64Array;

export interface MatHeaderOptions {
  /** Parse only the header; size is set but dview isn't. Used by readheader(). */
  header_only?: boolean;
}

export declare class MatHeader {
  buf: ArrayBuffer;
  file: File | Blob | null;
  file_name: string | null;
  headerStr: string;
  datarep: string;
  headerList: string[];
  matfile: string;
  platform: string;
  createdOn: string;
  subsystemOffset: string;
  version: number;
  versionName: string | undefined;
  dataType: number;
  dataTypeName: string;
  arraySize: number;
  /** Number of data values, also set by readheader(). */
  size: number;
  /** Undefined after readheader(), which doesn't load the data. */
  dview?: TypedArray;

  constructor(buf: ArrayBuffer | null, options?: MatHeaderOptions);

  createArray(
    buf: ArrayBuffer | null,
    offset?: number,
    length?: number,
    type?: string,
  ): TypedArray;
  getDataWithType(
    dv: DataView,
    typeName: string,
    offset: number,
    littleEndian: boolean,
  ): number;
  setData(
    buf: ArrayBuffer,
    dvhdr: DataView,
    currIndex: number,
    littleEndian: boolean,
  ): void;
}

export declare class MatFileReader extends BaseFileReader<MatHeader> {
  constructor(options?: object);
}
