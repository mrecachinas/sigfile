/**
 * @license apache-2.0
 * @file bluefile.ts
 * Copyright (c) 2012-2020, LGS Innovations Inc., All rights reserved.
 *
 * This file is part of SigFile.
 *
 * Licensed to the LGS Innovations (LGS) under one
 * or more contributor license agreements.  See the NOTICE file
 * distributed with this work for additional information
 * regarding copyright ownership.  LGS licenses this file
 * to you under the Apache License, Version 2.0 (the
 * "License"); you may not use this file except in compliance
 * with the License.  You may obtain a copy of the License at
 *
 * http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing,
 * software distributed under the License is distributed on an
 * "AS IS" BASIS, WITHOUT WARRANTIES OR CONDITIONS OF ANY
 * KIND, either express or implied.  See the License for the
 * specific language governing permissions and limitations
 * under the License.
 */

import {
  BaseFileReader,
  type EagerReadOptions,
  type OnLoadCallback,
  type ReadOptions,
} from './basefilereader';
import BitArray from './bitarray';
import type { ChunkedDataView } from './chunked-dataview';
import { type LazyState, readLazyBlue } from './lazyblue';
import { ab2str, endianness, getInt64, isArrayBuffer, swapBytes } from './util';

export type ExtHeaderType =
  | 'dict'
  | 'json'
  | 'list'
  | 'XMTable'
  | 'JSON'
  | 'DICT'
  | Record<string, never>;

export interface BlueHeaderOptions {
  ext_header_type?: ExtHeaderType;
}

export interface BlueHeaderConstructorOptions extends BlueHeaderOptions {
  /** Parse only the header; size is set but dview isn't. Used by readheader(). */
  header_only?: boolean;
}

export type BlueTypedArray =
  | BitArray
  | Int8Array
  | Uint8Array
  | Int16Array
  | Int32Array
  | Float32Array
  | Float64Array;

/**
 * Data accepted by `BlueHeader.setData()` and `createArray()`: an
 * `ArrayBuffer`, a flat array or typed array of samples, or a 2-D array
 * (an array of arrays or typed arrays, one per frame).
 */
export type BlueData =
  | ArrayBuffer
  | ArrayLike<number>
  | ReadonlyArray<ArrayLike<number>>;

type BlueTypedArrayConstructor = new (
  buf: ArrayBuffer | ArrayLike<number> | number,
  byteOffset?: number,
  length?: number,
) => BlueTypedArray;

type DataViewMethod =
  | 'getUint8'
  | 'getInt8'
  | 'getInt16'
  | 'getInt32'
  | 'getFloat32'
  | 'getFloat64';

type DataViewParser =
  | DataViewMethod
  | ((dv: DataView, index: number, littleEndian: boolean) => number)
  | null;

export interface LazyReadOptions {
  lazy: true;
  /** Aborting rejects the open and any later getDataSlice() calls. */
  signal?: AbortSignal;
}

export interface DataSliceOptions {
  /** Aborting rejects this getDataSlice() call only. */
  signal?: AbortSignal;
}

export type ExtHeaderDict = Record<string, string | number>;
export type ExtHeaderList = Array<{ tag: string; value: string | number }>;
export type ExtHeader = ExtHeaderDict | ExtHeaderList;

/**
 * Bluefiles are a binary format directly supported by SigPlot.  A Bluefile consists of a 512-byte header
 * followed by binary data.
 *
 * For more information on BLUEFILES, please visit http://nextmidas.techma.com/nm/htdocs/usersguide/BlueFiles.html
 *
 * | Offset  |  Name      | Size |  Type      | Description                                |
 * |:--------|:-----------|:-----|:-----------|:-------------------------------------------|
 * |  0      |  version   | 4    |  char[4]   | Header version                             |
 * |  4      |  head_rep  | 4    |  char[4]   | Header representation                      |
 * |  8      |  data_rep  | 4    |  char[4]   | Data representation                        |
 * | 12      |  detached  | 4    |  int_4     | Detached header                            |
 * | 16      |  protected | 4    |  int_4     | Protected from overwrite                   |
 * | 20      |  pipe      | 4    |  int_4     | Pipe mode (N/A)                            |
 * | 24      |  ext_start | 4    |  int_4     | Extended header start, in 512-byte blocks  |
 * | 28      |  ext_size  | 4    |  int_4     | Extended header size in bytes              |
 * | 32      |  data_start| 8    |  real_8    | Data start in bytes                        |
 * | 40      |  data_size | 8    |  real_8    | Data size in bytes                         |
 * | 48      |  type      | 4    |  int_4     | File type code                             |
 * | 52      |  format    | 2    |  char[2]   | Data format code                           |
 * | 54      |  flagmask  | 2    |  int_2     | 16-bit flagmask (1=flagbit)                |
 * | 56      |  timecode  | 8    |  real_8    | Time code field                            |
 * | 64      |  inlet     | 2    |  int_2     | Inlet owner                                |
 * | 66      |  outlets   | 2    |  int_2     | Number of outlets                          |
 * | 68      |  outmask   | 4    |  int_4     | Outlet async mask                          |
 * | 72      |  pipeloc   | 4    |  int_4     | Pipe location                              |
 * | 76      |  pipesize  | 4    |  int_4     | Pipe size in bytes                         |
 * | 80      |  in_byte   | 8    |  real_8    | Next input byte                            |
 * | 88      |  out_byte  | 8    |  real_8    | Next out byte (cumulative)                 |
 * | 96      |  outbytes  | 64   |  real_8[8] | Next out byte (each outlet)                |
 * | 160     |  keylength | 4    |  int_4     | Length of keyword string                   |
 * | 164     |  keywords  | 92   |  char[92]  | User defined keyword string                |
 * | 256     |  Adjunct   | 256  |  char[256] | Type-specific adjunct union (See below for 1000 and 2000 type bluefiles)|
 *
 *
 * Type-1000 Adjunct
 *
 * | Offset | Name | Size | Type | Description                      |
 * :--------|:-----|:-----|:-----|:---------------------------------|
 * |  0     |xstart| 8    |real_8| Abscissa value for first sample  |
 * |  8     |xdelta| 8    |real_8| Abscissa interval between samples|
 * | 16     |xunits| 4    | int_4| Units for abscissa values        |
 *
 * Type-2000 Adjunct
 *
 * | Offset | Name  | Size | Type | Description                          |
 * |:-------|:------|:-----|:-----|:-------------------------------------|
 * |  0     |xstart |  8   |real_8| Frame (column) starting value        |
 * |  8     |xdelta |  8   |real_8| Increment between samples in frame   |
 * | 16     |xunits |  4   |int_4 | Frame (column) units                 |
 * | 20     |subsize|  4   |int_4 | Number of data points per frame (row)|
 * | 24     |ystart |  8   |real_8| Abscissa (row) start                 |
 * | 32     |ydelta |  8   |real_8| Increment between frames             |
 * | 36     |yunits |  4   |int_4 | Abscissa (row) unit code             |
 */
class BlueHeader {
  /** The endianness of the host, 'LE' or 'BE'. */
  static ARRAY_BUFFER_ENDIANNESS: 'LE' | 'BE' = endianness();

  /** Scalars per atom for each format's first character. */
  static _SPA: Record<string, number> = {
    S: 1,
    C: 2,
    V: 3,
    Q: 4,
    M: 9,
    X: 10,
    T: 16,
    U: 1,
    1: 1,
    2: 2,
    3: 3,
    4: 4,
    5: 5,
    6: 6,
    7: 7,
    8: 8,
    9: 9,
  };

  /** Bytes per scalar for each format's second character. */
  static _BPS: Record<string, number> = {
    P: 0.125,
    A: 1,
    O: 1,
    B: 1,
    I: 2,
    L: 4,
    X: 8,
    F: 4,
    D: 8,
  };

  static _XM_TO_TYPEDARRAY: Record<string, BlueTypedArrayConstructor | null> = {
    P: BitArray as unknown as BlueTypedArrayConstructor,
    A: null,
    O: Uint8Array,
    B: Int8Array,
    I: Int16Array,
    L: Int32Array,
    X: null,
    F: Float32Array,
    D: Float64Array,
  };

  static _XM_TO_DATAVIEW: Record<string, DataViewParser> = {
    P: null,
    A: null,
    O: 'getUint8',
    B: 'getInt8',
    I: 'getInt16',
    L: 'getInt32',
    X: getInt64,
    F: 'getFloat32',
    D: 'getFloat64',
  };

  /** The buffer passed to the constructor; null for an empty header. */
  buf: ArrayBuffer | null;
  options: BlueHeaderOptions;
  version!: string;
  headrep!: string;
  datarep!: string;
  littleEndianData!: boolean;
  ext_start!: number;
  ext_size!: number;
  type!: number;
  class!: number;
  format!: string;
  timecode!: number;
  xstart!: number;
  xdelta!: number;
  xunits!: number;
  yunits!: number;
  subsize!: number;
  ystart?: number;
  ydelta?: number;
  data_start!: number;
  data_size!: number;
  /** Undefined when the file has no extended header. */
  ext_header?: ExtHeader;
  spa!: number;
  bps!: number;
  bpa!: number;
  ape!: number;
  bpe!: number;
  size!: number;
  /** Undefined until data is loaded, e.g. after `readheader()`. */
  dview?: BlueTypedArray;
  file?: File | Blob;
  file_name?: string;
  _extHeaderPending?: boolean;

  /**
   * Constructor for a BlueHeader that extracts parameters from the 512-byte
   * Bluefile binary header.  If the data segment of the bluefile is also
   * included in the provided buffer it will be accessible as well
   * via the dview property.
   *
   * @param buf - An existing ArrayBuffer of Bluefile data, or null for an
   *   empty header whose fields and data the caller sets.
   * @param options - options that affect how the bluefile is read
   * @param options.ext_header_type - if the BlueFile contains extended
   *   header keywords, extract them either as a dictionary ("dict", "json",
   *   {}, "XMTable", "JSON", "DICT"; the default) or as a list of key value
   *   pairs. The keywords are on the ext_header property.
   * @param options.header_only - whether buf holds only the header; if so,
   *   size is derived from the header and dview is not set
   * @throws {Error} if buf is truncated
   * @see {@link http://nextmidas.techma.com/nm/nxm/sys/docs/MidasBlueFileFormat.pdf}
   */
  constructor(buf: ArrayBuffer | null, options?: BlueHeaderConstructorOptions) {
    if (options === undefined) {
      options = {};
    }
    const { header_only: headerOnly, ...headerOptions } = options;
    this.options = Object.assign({ ext_header_type: 'dict' }, headerOptions);
    this.buf = buf;
    if (this.buf != null) {
      // Parse the header and keywords
      this.setHeader(headerOnly);
      const ds = this.data_start;
      const de = this.data_start + this.data_size;

      if (headerOnly) {
        // The data isn't in buf, so derive size from the header
        this._setGeometry();
        this.size = this.data_size / this.bpe;
      } else {
        if (de > this.buf.byteLength) {
          throw new Error(
            `Truncated Bluefile: data ends at byte ${de} but the file has ${this.buf.byteLength} bytes`,
          );
        }
        this._checkDataRep();
        // Parse the data
        this.setData(this.buf, ds, de, this.littleEndianData);
      }
    }
  }

  /**
   * Byte range of the extended header that still needs to be read, or null
   * if it was already parsed or the file has none. Only set after a
   * header-only parse whose buffer ends before the extended header.
   *
   * @returns [start, end) byte offsets in the file
   */
  pendingExtHeaderRange(): [number, number] | null {
    if (!this._extHeaderPending) {
      return null;
    }
    const start = this.ext_start * 512;
    return [start, start + this.ext_size];
  }

  /**
   * Unpack extended header keywords read separately from the file, as
   * returned by pendingExtHeaderRange().
   *
   * @param extBuf - the bytes of the extended header
   */
  setExtHeader(extBuf: ArrayBuffer): void {
    if (extBuf.byteLength < this.ext_size) {
      throw new Error(
        `Truncated Bluefile: extended header needs ${this.ext_size} bytes but only ${extBuf.byteLength} were read`,
      );
    }
    this.ext_header = this.unpack_keywords(
      extBuf,
      this.ext_size,
      0,
      this.headrep === 'EEEI',
    );
    this._extHeaderPending = false;
  }

  /**
   * Internal method to parse the 512 byte header
   * and unpack the extended header keywords
   *
   * @private
   * @param headerOnly - Whether buf holds only the header; if so, an
   *   extended header outside buf is left for the reader to fetch
   */
  setHeader(headerOnly?: boolean): void {
    const buf = this.buf as ArrayBuffer;
    const dvhdr = new DataView(buf);
    this.version = ab2str(buf.slice(0, 4));
    this.headrep = ab2str(buf.slice(4, 8));
    this.datarep = ab2str(buf.slice(8, 12));
    const littleEndianHdr = this.headrep === 'EEEI';
    this.littleEndianData = this.datarep === 'EEEI';
    this.ext_start = dvhdr.getInt32(24, littleEndianHdr);
    this.ext_size = dvhdr.getInt32(28, littleEndianHdr);
    this.type = dvhdr.getUint32(48, littleEndianHdr);
    this.class = this.type / 1000;
    this.format = ab2str(buf.slice(52, 54));
    this.timecode = dvhdr.getFloat64(56, littleEndianHdr);
    // the adjunct starts at offset 0x100
    if (this.class === 1) {
      this.xstart = dvhdr.getFloat64(0x100, littleEndianHdr);
      this.xdelta = dvhdr.getFloat64(0x100 + 8, littleEndianHdr);
      this.xunits = dvhdr.getInt32(0x100 + 16, littleEndianHdr);
      this.yunits = dvhdr.getInt32(0x100 + 40, littleEndianHdr);
      this.subsize = 1;
    } else if (this.class === 2) {
      this.xstart = dvhdr.getFloat64(0x100, littleEndianHdr);
      this.xdelta = dvhdr.getFloat64(0x100 + 8, littleEndianHdr);
      this.xunits = dvhdr.getInt32(0x100 + 16, littleEndianHdr);
      this.subsize = dvhdr.getInt32(0x100 + 20, littleEndianHdr);
      this.ystart = dvhdr.getFloat64(0x100 + 24, littleEndianHdr);
      this.ydelta = dvhdr.getFloat64(0x100 + 32, littleEndianHdr);
      this.yunits = dvhdr.getInt32(0x100 + 40, littleEndianHdr);
    }
    this.data_start = dvhdr.getFloat64(32, littleEndianHdr);
    this.data_size = dvhdr.getFloat64(40, littleEndianHdr);
    this._extHeaderPending = false;
    if (this.ext_size) {
      const extEnd = this.ext_start * 512 + this.ext_size;
      if (extEnd <= buf.byteLength) {
        this.ext_header = this.unpack_keywords(
          buf,
          this.ext_size,
          this.ext_start * 512,
          littleEndianHdr,
        );
      } else if (headerOnly) {
        this._extHeaderPending = true;
      } else {
        throw new Error(
          `Truncated Bluefile: extended header ends at byte ${extEnd} but the file has ${buf.byteLength} bytes`,
        );
      }
    }
  }

  /**
   * Internal method that throws unless the data is in a byte order that
   * can be read. X-Midas also defines 'VAX' and 'CRAY' number formats.
   *
   * @private
   */
  _checkDataRep(): void {
    if (this.datarep !== 'EEEI' && this.datarep !== 'IEEE') {
      throw new Error(
        `Unsupported Bluefile data representation ${JSON.stringify(this.datarep)}; expected "EEEI" or "IEEE"`,
      );
    }
  }

  /**
   * Internal method that derives the per-scalar, per-atom and per-element
   * sizes from the format and class.
   *
   * @private
   */
  _setGeometry(): void {
    this.spa = BlueHeader._SPA[this.format[0]!]!;
    this.bps = BlueHeader._BPS[this.format[1]!]!;
    this.bpa = this.spa * this.bps;

    // atoms per element (ape) differs between
    // type 1000 and type 2000
    if (this.class === 1) {
      this.ape = 1;
    } else if (this.class === 2) {
      this.ape = this.subsize;
    }

    this.bpe = this.ape * this.bpa;
  }

  /**
   * Set dview from in-memory data: an ArrayBuffer, a typed array, an array
   * of numbers, or a 2-D array of numbers or typed arrays. An ArrayBuffer
   * can be limited to the byte range [offset, data_end). With null, dview
   * is a zero-filled array of `size` elements.
   *
   * @param buf - the data
   * @param offset - byte offset of the data in an ArrayBuffer
   * @param data_end - byte offset of the end of the data in an ArrayBuffer
   * @param littleEndian - byte order of the data; defaults to the host's.
   *   Data in the other byte order is copied and byte-swapped; host-order
   *   data in an ArrayBuffer is viewed in place without copying.
   */
  setData(
    buf: BlueData | null,
    offset?: number,
    data_end?: number,
    littleEndian?: boolean,
  ): void {
    if (littleEndian === undefined) {
      littleEndian = BlueHeader.ARRAY_BUFFER_ENDIANNESS === 'LE';
    }

    this._setGeometry();

    const hostLittleEndian = BlueHeader.ARRAY_BUFFER_ENDIANNESS === 'LE';
    const swap = littleEndian !== hostLittleEndian && this.bps > 1;
    let dview: BlueTypedArray;
    if (buf) {
      if (isArrayBuffer(buf)) {
        // offset 0 is a real range start, so test for null, not falsiness
        const start = offset == null ? 0 : offset;
        const end = data_end == null ? buf.byteLength : data_end;
        const length = (end - start) / this.bps;
        dview = swap
          ? this.createArray(swapBytes(buf, start, length, this.bps), 0, length)
          : this.createArray(buf, start, length);
      } else {
        dview = this.createArray(buf);
      }
      this.dview = dview;
      this.size = dview.length / (this.spa * this.ape);
    } else {
      this.dview = this.createArray(null, undefined, this.size);
    }
  }

  /**
   * Internal method that unpacks the extended header keywords into
   * either a object (i.e. dictionary) or a list of key-value pairs
   * depending on this.options.ext_header_type.
   *
   * @author Sean Sullivan https://github.com/desean1625
   * @private
   * @param buf - Buffer where the keywords are located
   * @param lbuf - Size of the extended header
   * @param offset - Offset from the extended header
   * @param littleEndian - Whether or not to parse as little endian
   * @return Parsed keywords as an object from the header
   */
  unpack_keywords(
    buf: ArrayBuffer,
    lbuf: number,
    offset: number,
    littleEndian: boolean,
  ): ExtHeader {
    let lkey: number,
      lextra: number,
      ltag: number,
      format: string,
      tag: string,
      data: string | number,
      ldata: number,
      itag: number,
      idata: number;
    const keywords: ExtHeaderList = [];
    const dic_index: Record<string, number> = {};
    const dict_keywords: ExtHeaderDict = {};
    let ii = 0;
    let unsafeInt64Count = 0;
    const temp_buf = buf.slice(offset, offset + lbuf);
    const dvhdr = new DataView(temp_buf);
    while (ii < dvhdr.byteLength) {
      const remaining = dvhdr.byteLength - ii;
      if (remaining < 8) {
        throw new Error('Incomplete extended header keyword');
      }
      idata = ii + 8;
      lkey = dvhdr.getUint32(ii, littleEndian);
      lextra = dvhdr.getUint16(ii + 4, littleEndian);
      ltag = dvhdr.getUint8(ii + 6);
      // Also rejects zero and oversized lengths, which would loop forever
      // or read past the extended header
      if (lkey > remaining || lextra < 8 + ltag || lextra > lkey) {
        throw new Error('Invalid extended header keyword size');
      }
      format = ab2str(temp_buf.slice(ii + 7, ii + 8));
      ldata = lkey - lextra;
      itag = idata + ldata;
      tag = ab2str(temp_buf.slice(itag, itag + ltag));
      const parseFunc = BlueHeader._XM_TO_DATAVIEW[format];
      if (format === 'A') {
        data = ab2str(temp_buf.slice(idata, idata + ldata));
      } else if (parseFunc) {
        if (ldata < BlueHeader._BPS[format]!) {
          throw new Error(`Incomplete keyword data for tag ${tag}`);
        }
        if (typeof parseFunc === 'string') {
          data = dvhdr[parseFunc](idata, littleEndian);
        } else {
          data = parseFunc(dvhdr, idata, littleEndian);
          if (!Number.isFinite(data)) {
            unsafeInt64Count++;
          }
        }
      } else {
        // Should never get here.
        throw new Error(`Unsupported keyword format ${format} for tag ${tag}`);
      }

      if (typeof dic_index[tag] === 'undefined') {
        dic_index[tag] = 1;
      } else {
        dic_index[tag] = dic_index[tag]! + 1;
        // Force to string just in case the tag is interpreted as a number
        tag = `${tag}${dic_index[tag]}`;
      }
      dict_keywords[tag] = data;
      keywords.push({
        tag: tag,
        value: data,
      });
      ii += lkey;
    }
    if (unsafeInt64Count) {
      console.warn(
        `${unsafeInt64Count} 64-bit integer keywords are too large for a JS number and were read as +/-Infinity.`,
      );
    }
    const dictTypes: unknown[] = [
      'dict',
      'json',
      {},
      'XMTable',
      'JSON',
      'DICT',
    ];
    const ext_header_type = this.options.ext_header_type;

    // Added because {} === {} is `false` in JS
    if (
      typeof ext_header_type === 'object' &&
      ext_header_type !== null &&
      Object.keys(ext_header_type).length === 0 &&
      ext_header_type.constructor === Object
    ) {
      return dict_keywords;
    }
    for (let k = 0; k < dictTypes.length; k++) {
      if (dictTypes[k] === ext_header_type) {
        return dict_keywords;
      }
    }
    return keywords;
  }

  /**
   * Internal method to create typed array for the data based on the
   * format extracted from the header.
   *
   * @private
   */
  createArray(
    buf: BlueData | null,
    offset?: number,
    length?: number,
  ): BlueTypedArray {
    const TypedArray = BlueHeader._XM_TO_TYPEDARRAY[this.format[1]!];
    if (TypedArray === undefined) {
      throw new Error(`unknown format ${this.format[1]}`);
    }
    if (TypedArray === null) {
      throw new Error(`format ${this.format} can't be loaded into an array`);
    }
    // backwards compatibility with some implementations of typed array
    // requires this
    if (offset === undefined) {
      offset = 0;
    }
    if (length === undefined) {
      length =
        (buf as ArrayLike<number>).length ||
        (buf as ArrayBuffer).byteLength / BlueHeader._BPS[this.format[1]!]!;
    }
    if (!buf) {
      // no initial data
      return new TypedArray(length);
    }
    if (Array.isArray(buf) && Array.isArray(buf[0])) {
      // Flatten 2-D array into 1-D, without apply or spread, which overflow
      // the stack for large arrays
      const rows = buf as ReadonlyArray<ReadonlyArray<number> | number>;
      let total = 0;
      for (let ii = 0; ii < rows.length; ii++) {
        const row = rows[ii];
        total += Array.isArray(row) ? row.length : 1;
      }
      // Packed bits are given as bytes
      const packed = (TypedArray as unknown) === BitArray;
      const bytes = packed ? new Uint8Array(total) : undefined;
      const flat = bytes ?? new TypedArray(total);
      let n = 0;
      for (let ii = 0; ii < rows.length; ii++) {
        const row = rows[ii];
        if (Array.isArray(row)) {
          for (let jj = 0; jj < row.length; jj++) {
            flat[n++] = row[jj];
          }
        } else {
          flat[n++] = row as number;
        }
      }
      return bytes ? new BitArray(bytes) : flat;
    }
    if (Array.isArray(buf) && ArrayBuffer.isView(buf[0])) {
      // Flatten 2-D array of TypedArrays
      const rows = buf as ReadonlyArray<ArrayLike<number>>;
      const rowLength = rows[0]!.length;
      const result = new TypedArray(rows.length * rowLength);
      for (let ii = 0; ii < rows.length; ++ii) {
        result.set(rows[ii]!, ii * rowLength);
      }
      return result;
    }
    // basic 1-D array
    return new TypedArray(buf as ArrayBuffer, offset, length);
  }
}

/** A BlueHeader from a lazy read: it has no dview; fetch data on demand. */
export interface LazyBlueHeader extends BlueHeader {
  dview?: undefined;
  /** @internal */
  _lazy: LazyState;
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
  ): Promise<BlueTypedArray>;
  /** Discard cached data. Reads in flight still settle but aren't cached. */
  clearCache(): void;
}

/**
 * Reads Bluefiles from local files or URLs into BlueHeaders.
 */
class BlueFileReader extends BaseFileReader<BlueHeader, BlueHeaderOptions> {
  /**
   * @param options - options that affect how the bluefile is read; see
   *   the BlueHeader constructor.
   */
  constructor(options?: BlueHeaderOptions) {
    super(BlueHeader, options);
  }

  /**
   * Read a local Bluefile, including its data.
   *
   * @param theFile - the Bluefile
   * @param onload - called once with the header, or with null and an error
   */
  read(
    theFile: File | Blob,
    onload: OnLoadCallback<BlueHeader>,
    options?: EagerReadOptions,
  ): void;
  /**
   * Read only the header (and the extended header, wherever it is) of a
   * local Bluefile. The header has no dview. Fetch data on demand with
   * `hdr.getDataSlice(elementStart, elementEnd)`, which resolves to the
   * scalars of those elements in host byte order; an element is `bpe` bytes
   * (one frame for type 2000). Pass `{ signal }` as a third argument to
   * cancel just that slice. Release cached data with `hdr.clearCache()`.
   *
   * @param theFile - the Bluefile
   * @param onload - must be null or undefined; the result is a Promise
   * @param options - `{ lazy: true }`, and optionally a signal that cancels
   *   the open and all later slices
   */
  read(
    theFile: File | Blob,
    onload: null | undefined,
    options: LazyReadOptions,
  ): Promise<LazyBlueHeader>;
  read(
    theFile: File | Blob,
    onload: OnLoadCallback<BlueHeader> | null | undefined,
    options?: ReadOptions,
  ): Promise<LazyBlueHeader> | undefined {
    return super.read(
      theFile,
      onload as OnLoadCallback<BlueHeader>,
      options as EagerReadOptions,
    ) as Promise<LazyBlueHeader> | undefined;
  }

  /**
   * Read a Bluefile from a URL, including its data.
   *
   * @param href - the URL for the Bluefile
   * @param onload - called once with the header, or with null and an error
   * @returns the in-flight request
   */
  read_http(
    href: string,
    onload: OnLoadCallback<BlueHeader>,
    options?: EagerReadOptions,
  ): XMLHttpRequest;
  /**
   * Read only the header of a Bluefile from a URL with HTTP Range requests,
   * and fetch data on demand as with {@link BlueFileReader.read}. The server
   * must answer Range requests with 206 and, cross-origin, expose
   * Content-Range. Uses fetch, so file:// URLs aren't supported.
   *
   * @param href - the URL for the Bluefile
   * @param onload - must be null or undefined; the result is a Promise
   * @param options - `{ lazy: true }`, and optionally a signal that cancels
   *   the open and all later slices
   */
  read_http(
    href: string,
    onload: null | undefined,
    options: LazyReadOptions,
  ): Promise<LazyBlueHeader>;
  read_http(
    href: string,
    onload: OnLoadCallback<BlueHeader> | null | undefined,
    options?: ReadOptions,
  ): XMLHttpRequest | Promise<LazyBlueHeader> {
    return super.read_http(
      href,
      onload as OnLoadCallback<BlueHeader>,
      options as EagerReadOptions,
    ) as XMLHttpRequest | Promise<LazyBlueHeader>;
  }

  /** @private */
  _readLazy(
    source: File | Blob | string,
    onload: unknown,
    options: ReadOptions,
    isHttp: boolean,
  ): Promise<LazyBlueHeader> {
    return readLazyBlue(
      this,
      source,
      onload,
      options as LazyReadOptions,
      isHttp,
    );
  }
}

export { BlueFileReader, BlueHeader };
