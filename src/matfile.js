/**
 * @license
 * File: matfile.js
 * Copyright (c) 2012-2017, LGS Innovations Inc., All rights reserved.
 *
 * This file is part of SigPlot.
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
import { BaseFileReader } from './basefilereader';
import {
  endianness,
  ab2str,
  getInt64,
  getUint64,
  swapBytes,
  isArrayBuffer,
} from './util';

/**
 * MAT-files are a binary format directly supported by SigPlot.  A Level 5
 * MAT-file consists of a 128-byte header followed by data elements.
 * The first data element (usually an miMATRIX) is parsed into this header.
 * For more information on MAT-files, please visit https://www.mathworks.com/help/pdf_doc/matlab/matfile_format.pdf
 *
 * | Offset | Name        | Size |    Type    |    Description |
 * |--------|:------------|:-----|:-----------|:---------------|
 * | 0      | header      | 116  |  char[116] |    Header      |
 * | 116    | subsys      |   8  |  char[8]   |                |
 * | 124    | version     |   2  |  int_2     |                |
 * | 126    | endianness  |   2  |  char[2]   |                |
 * | 128    | data_type   |   4  |  int_4     |                |
 * | 132    | byte_count  |   4  |  int_4     |                |
 *
 * Numeric, logical, char, and sparse arrays of any dimension are supported,
 * in either byte order. `dview` always holds the real values, flattened in
 * MATLAB's column-major order; `dims` gives the shape and `dviewImag` the
 * imaginary part of complex arrays. Sparse arrays are expanded to dense.
 * Compressed (-v7, the MATLAB default) and HDF5 (-v7.3) MAT-files are not
 * supported; save with -v6 instead.
 */
class MatHeader {
  /**
   * @memberOf matfile
   * @private
   */
  static ARRAY_BUFFER_ENDIANNESS = endianness();

  /**
   * @memberOf matfile
   * @private
   */
  static versionNames = { 256: 'MAT-file' };

  /**
   * Typed array for each MAT data type. 64-bit integers have no ES5 typed
   * array, so they are read value by value with _MAT_TO_DATAVIEW.
   *
   * @memberOf matfile
   * @private
   */
  static _MAT_TO_TYPEDARRAY = {
    miINT8: Int8Array,
    miUINT8: Uint8Array,
    miINT16: Int16Array,
    miUINT16: Uint16Array,
    miINT32: Int32Array,
    miUINT32: Uint32Array,
    miSINGLE: Float32Array,
    miDOUBLE: Float64Array,
    miUTF8: Uint8Array,
    miUTF16: Uint16Array,
    miUTF32: Uint32Array,
  };

  static _MAT_TO_DATAVIEW = {
    miINT8: 'getInt8',
    miUINT8: 'getUint8',
    miINT16: 'getInt16',
    miUINT16: 'getUint16',
    miINT32: 'getInt32',
    miUINT32: 'getUint32',
    miSINGLE: 'getFloat32',
    miDOUBLE: 'getFloat64',
    miINT64: getInt64,
    miUINT64: getUint64,
    miUTF8: 'getUint8',
    miUTF16: 'getUint16',
    miUTF32: 'getUint32',
  };

  /**
   * Largest number of values (real plus imaginary) that a sparse array may
   * expand to. Sparse files can describe dense arrays far larger than the
   * file itself, so expansion past this limit throws instead of allocating.
   */
  static MAX_DENSE_ELEMENTS = Math.pow(2, 26);

  /**
   * Typed array for the values of each numeric MATLAB class. MATLAB may
   * store values in a smaller data type than their class (for example a
   * double array of small integers as miUINT8); they are converted back.
   * 64-bit classes use Float64Array, so values beyond 2^53 become Infinity.
   *
   * @memberOf matfile
   * @private
   */
  static _CLASS_TO_TYPEDARRAY = {
    mxSPARSE_CLASS: Float64Array,
    mxDOUBLE_CLASS: Float64Array,
    mxSINGLE_CLASS: Float32Array,
    mxINT8_CLASS: Int8Array,
    mxUINT8_CLASS: Uint8Array,
    mxINT16_CLASS: Int16Array,
    mxUINT16_CLASS: Uint16Array,
    mxINT32_CLASS: Int32Array,
    mxUINT32_CLASS: Uint32Array,
    mxINT64_CLASS: Float64Array,
    mxUINT64_CLASS: Float64Array,
  };

  /**
   * @memberOf matfile
   * @private
   */
  static dataTypeNames = {
    1: {
      name: 'miINT8',
      size: 1,
    },
    2: {
      name: 'miUINT8',
      size: 1,
    },
    3: {
      name: 'miINT16',
      size: 2,
    },
    4: {
      name: 'miUINT16',
      size: 2,
    },
    5: {
      name: 'miINT32',
      size: 4,
    },
    6: {
      name: 'miUINT32',
      size: 4,
    },
    7: {
      name: 'miSINGLE',
      size: 4,
    },
    // 8 is reserved
    9: {
      name: 'miDOUBLE',
      size: 8,
    },
    // 10 and 11 are reserved
    12: {
      name: 'miINT64',
      size: 8,
    },
    13: {
      name: 'miUINT64',
      size: 8,
    },
    14: {
      name: 'miMATRIX',
      size: null,
    },
    15: {
      name: 'miCOMPRESSED',
      size: null,
    },
    16: {
      name: 'miUTF8',
      size: 1,
    },
    17: {
      name: 'miUTF16',
      size: 2,
    },
    18: {
      name: 'miUTF32',
      size: 4,
    },
  };

  /**
   * @memberOf matfile
   * @private
   */
  static arrayClassNames = {
    1: 'mxCELL_CLASS',
    2: 'mxSTRUCT_CLASS',
    3: 'mxOBJECT_CLASS',
    4: 'mxCHAR_CLASS',
    5: 'mxSPARSE_CLASS',
    6: 'mxDOUBLE_CLASS',
    7: 'mxSINGLE_CLASS',
    8: 'mxINT8_CLASS',
    9: 'mxUINT8_CLASS',
    10: 'mxINT16_CLASS',
    11: 'mxUINT16_CLASS',
    12: 'mxINT32_CLASS',
    13: 'mxUINT32_CLASS',
    14: 'mxINT64_CLASS',
    15: 'mxUINT64_CLASS',
  };

  /**
   * Descriptive text field
   *
   * @memberOf matfile
   * @private
   */
  static headerTextBegin = 1;
  static headerTextEnd = 116;

  /**
   * Subsystem data offset field
   *
   * @memberOf matfile
   * @private
   */
  static subsysOffsetBegin = 117;
  static subsysOffsetEnd = 124;

  /**
   * Version field
   */
  static versionOffsetBegin = 125;
  static versionOffsetEnd = 126;

  // Two character endian indicator. If the value reads "MI" then native computer
  // has written the file in Big Endian, so no byte translation must occur.
  // If value reads "IM" then native computer has written the file in Little Endian
  // so byte-wise translation must be used on all data elements larger than 1 byte.
  static endianCharsBegin = 127;
  static endianCharsEnd = 128;

  /**
   * Outermost data type and number of bytes. For data plottable in SigPlot this will
   * most likely be a 1D array. The associated MATLAB type will most likely be "miMATRIX".
   */
  static firstDataTypeOffsetBegin = 129;
  static firstDataTypeOffsetEnd = 132;

  static numBytesOffsetBegin = 133;
  static numBytesOffsetEnd = 136;

  /**
   * Create matfile header and attach data buffer
   * @memberOf MatHeader
   * @param {ArrayBuffer} buf - Data buffer
   * @param {object} [options]
   * @param {boolean} [options.header_only=false] - Whether buf holds only the
   *       start of the file; if so, size, dims, and flags are set but dview
   *       is not
   *
   * @property {string} arrayName - name of the MATLAB variable
   * @property {string} arrayClassName - MATLAB class, e.g. 'mxDOUBLE_CLASS'
   * @property {number[]} dims - array dimensions, e.g. [rows, cols]
   * @property {boolean} complex - whether the array has an imaginary part
   * @property {boolean} global - whether the variable is global
   * @property {boolean} logical - whether the array is logical
   * @property {TypedArray} dview - real values in column-major order
   * @property {TypedArray} [dviewImag] - imaginary values of complex arrays
   * @property {number} size - number of values, the product of dims
   * @throws {Error} for compressed (-v7) or HDF5 (-v7.3) MAT-files, for
   *   cell, struct, and object arrays, and for truncated or inconsistent
   *   data elements
   */
  constructor(buf, options) {
    this.file = null;
    this.file_name = null;
    this.buf = buf;
    this._headerOnly = Boolean(options && options.header_only);
    if (this.buf != null) {
      const dvhdr = new DataView(this.buf);
      this.headerStr = ab2str(
        this.buf.slice(MatHeader.headerTextBegin - 1, MatHeader.headerTextEnd),
      );

      // get endianness
      this.datarep = ab2str(
        this.buf.slice(
          MatHeader.endianCharsBegin - 1,
          MatHeader.endianCharsEnd,
        ),
      );
      const littleEndian = this.datarep === 'IM';

      this.headerList = this.headerStr.split(',').map(function (str) {
        return str.trim();
      });
      this.matfile = this.headerList[0];
      this.platform = this.headerList[1];
      this.createdOn = this.headerList[2];
      this.subsystemOffset = ab2str(
        this.buf.slice(
          MatHeader.subsysOffsetBegin - 1,
          MatHeader.subsysOffsetEnd,
        ),
      );
      this.version = dvhdr.getUint16(
        MatHeader.versionOffsetBegin - 1,
        littleEndian,
      );
      this.versionName = MatHeader.versionNames[this.version];
      if (this.version === 0x0200) {
        throw new Error(
          'MAT-file v7.3 (HDF5) is not supported; save the MAT-file with -v6',
        );
      }

      const element = MatHeader._readTag(
        dvhdr,
        MatHeader.firstDataTypeOffsetBegin - 1,
        littleEndian,
        Infinity,
      );
      this.dataType = element.type;
      this.dataTypeName = MatHeader._dataType(element.type).name;
      this.arraySize = element.nbytes;
      if (this.dataTypeName === 'miCOMPRESSED') {
        throw new Error(
          'miCOMPRESSED data (MAT-file v7) is not supported; save the MAT-file with -v6',
        );
      }
      if (this.dataTypeName !== 'miMATRIX') {
        throw new Error(`Expected miMATRIX data, found ${this.dataTypeName}`);
      }
      const elementEnd = element.data + element.nbytes;
      if (elementEnd > this.buf.byteLength && !this._headerOnly) {
        throw new Error(
          `Truncated MAT-file: data ends at byte ${elementEnd} but the file has ${this.buf.byteLength} bytes`,
        );
      }
      this._readMatrix(
        dvhdr,
        element.data,
        littleEndian,
        Math.min(elementEnd, this.buf.byteLength),
      );
    }
  }

  /**
   * Reads the tag of the data element at `offset`. In the small data
   * element format, the byte count and type share one 4-byte word and the
   * data follows in the next 4 bytes.
   *
   * Throws if the tag or its data runs past `end`, the end of the
   * enclosing element.
   *
   * @memberOf MatHeader
   * @private
   * @returns {{type: number, nbytes: number, data: number, next: number}}
   *   the data type, byte count, data offset, and offset of the next element
   */
  static _readTag(dv, offset, littleEndian, end) {
    if (offset + 8 > end) {
      throw new Error(
        `Truncated MAT-file: data element tag at byte ${offset} runs past byte ${end}`,
      );
    }
    const word = dv.getUint32(offset, littleEndian);
    const smallBytes = word >>> 16;
    if (smallBytes) {
      if (smallBytes > 4) {
        throw new Error(
          `Invalid MAT-file: small data element at byte ${offset} claims ${smallBytes} bytes`,
        );
      }
      return {
        type: word & 0xffff,
        nbytes: smallBytes,
        data: offset + 4,
        next: offset + 8,
      };
    }
    const nbytes = dv.getUint32(offset + 4, littleEndian);
    if (offset + 8 + nbytes > end) {
      throw new Error(
        `Truncated MAT-file: data element at byte ${offset} runs past byte ${end}`,
      );
    }
    return {
      type: word,
      nbytes: nbytes,
      data: offset + 8,
      next: offset + 8 + Math.ceil(nbytes / 8) * 8,
    };
  }

  /**
   * @memberOf MatHeader
   * @private
   */
  static _dataType(type) {
    const dataType = MatHeader.dataTypeNames[type];
    if (dataType === undefined) {
      throw new Error(`Unknown MAT data type ${type}`);
    }
    return dataType;
  }

  /**
   * Parses the subelements of the miMATRIX element whose data runs from
   * `offset` to `end`: array flags, dimensions, name, then the values.
   *
   * @memberOf MatHeader
   * @private
   */
  _readMatrix(dv, offset, littleEndian, end) {
    let tag = MatHeader._readTag(dv, offset, littleEndian, end);
    if (MatHeader._dataType(tag.type).name !== 'miUINT32' || tag.nbytes !== 8) {
      throw new Error(
        'Invalid MAT-file: array flags must be 8 bytes of miUINT32',
      );
    }
    const flags = dv.getUint32(tag.data, littleEndian);
    this.arrayClassName = MatHeader.arrayClassNames[flags & 0xff];
    if (this.arrayClassName === undefined) {
      throw new Error(`Unknown MAT array class ${flags & 0xff}`);
    }
    this.complex = (flags & 0x0800) !== 0;
    this.global = (flags & 0x0400) !== 0;
    this.logical = (flags & 0x0200) !== 0;

    tag = MatHeader._readTag(dv, tag.next, littleEndian, end);
    this.dims = Array.prototype.slice.call(
      this._readValues(dv, tag, littleEndian, Int32Array),
    );
    if (this.dims.length < 2 || this.dims.some((dim) => dim < 0)) {
      throw new Error(
        `Invalid MAT-file: dimensions [${this.dims}] must be at least two non-negative integers`,
      );
    }
    this.size = this.dims.reduce((product, dim) => product * dim, 1);

    tag = MatHeader._readTag(dv, tag.next, littleEndian, end);
    const nameType = MatHeader._dataType(tag.type).name;
    if (nameType !== 'miINT8' && nameType !== 'miUTF8') {
      throw new Error(`Invalid MAT-file: array name has type ${nameType}`);
    }
    this.arrayName = ab2str(this.buf.slice(tag.data, tag.data + tag.nbytes));

    const Values = MatHeader._CLASS_TO_TYPEDARRAY[this.arrayClassName];
    if (Values === undefined && this.arrayClassName !== 'mxCHAR_CLASS') {
      throw new Error(`${this.arrayClassName} arrays are not supported`);
    }
    if (this._headerOnly) {
      return;
    }

    this._unsafeInt64Count = 0;
    if (this.arrayClassName === 'mxSPARSE_CLASS') {
      this._readSparse(dv, tag.next, littleEndian, end);
    } else {
      tag = MatHeader._readTag(dv, tag.next, littleEndian, end);
      this.dview = this._readArrayValues(dv, tag, littleEndian, Values);
      this._checkCount(this.dview, this.size, 'real');
      if (this.complex) {
        tag = MatHeader._readTag(dv, tag.next, littleEndian, end);
        this.dviewImag = this._readArrayValues(dv, tag, littleEndian, Values);
        this._checkCount(this.dviewImag, this.size, 'imaginary');
      }
    }
    if (this._unsafeInt64Count) {
      console.warn(
        `${this._unsafeInt64Count} 64-bit integer values in ${this.arrayName} are too large for a JS number and were read as +/-Infinity.`,
      );
    }
  }

  /**
   * Reads the values of a non-sparse array, decoding UTF-8 char arrays to
   * the character codes that the dimensions count.
   *
   * @memberOf MatHeader
   * @private
   */
  _readArrayValues(dv, tag, littleEndian, Values) {
    if (
      this.arrayClassName === 'mxCHAR_CLASS' &&
      MatHeader._dataType(tag.type).name === 'miUTF8'
    ) {
      return MatHeader._decodeUtf8(
        new Uint8Array(dv.buffer, tag.data, tag.nbytes),
        this.size,
      );
    }
    return this._readValues(dv, tag, littleEndian, Values);
  }

  /**
   * Throws unless `values` holds exactly `expected` values.
   *
   * @memberOf MatHeader
   * @private
   */
  _checkCount(values, expected, part) {
    if (values.length !== expected) {
      throw new Error(
        `Invalid MAT-file: ${this.arrayName} has ${values.length} ${part} values but its dimensions [${this.dims}] need ${expected}`,
      );
    }
  }

  /**
   * Decodes UTF-8 bytes into character codes: UTF-16 code units, like
   * MATLAB's char, or code points if that is what `size` counts. scipy
   * writes dimensions in code points. The two differ only for characters
   * past U+FFFF, such as emoji.
   *
   * @memberOf MatHeader
   * @private
   * @param {Uint8Array} bytes
   * @param {number} size - number of characters in the array's dimensions
   * @returns {Uint16Array|Uint32Array}
   */
  static _decodeUtf8(bytes, size) {
    const points = new Uint32Array(bytes.length);
    let n = 0;
    let surrogates = 0;
    let i = 0;
    const invalid = () =>
      new Error(`Invalid MAT-file: bad UTF-8 in char data at byte ${i}`);
    while (i < bytes.length) {
      const b0 = bytes[i];
      let need;
      let cp;
      let min;
      if (b0 < 0x80) {
        points[n++] = b0;
        i++;
        continue;
      } else if (b0 >= 0xc2 && b0 < 0xe0) {
        need = 1;
        cp = b0 & 0x1f;
        min = 0x80;
      } else if (b0 >= 0xe0 && b0 < 0xf0) {
        need = 2;
        cp = b0 & 0x0f;
        min = 0x800;
      } else if (b0 >= 0xf0 && b0 < 0xf5) {
        need = 3;
        cp = b0 & 0x07;
        min = 0x10000;
      } else {
        throw invalid();
      }
      if (i + need >= bytes.length) {
        throw invalid();
      }
      for (let k = 1; k <= need; k++) {
        const b = bytes[i + k];
        if ((b & 0xc0) !== 0x80) {
          throw invalid();
        }
        cp = (cp << 6) | (b & 0x3f);
      }
      if (cp < min || cp > 0x10ffff || (cp >= 0xd800 && cp < 0xe000)) {
        throw invalid();
      }
      if (cp >= 0x10000) {
        surrogates++;
      }
      points[n++] = cp;
      i += need + 1;
    }
    if (surrogates && n === size) {
      return points.slice(0, n);
    }
    const units = new Uint16Array(n + surrogates);
    for (let j = 0, k = 0; j < n; j++) {
      const cp = points[j];
      if (cp >= 0x10000) {
        units[k++] = 0xd800 | ((cp - 0x10000) >> 10);
        units[k++] = 0xdc00 | ((cp - 0x10000) & 0x3ff);
      } else {
        units[k++] = cp;
      }
    }
    return units;
  }

  /**
   * Reads a sparse array (row indices, column offsets, then values) and
   * expands it into dense column-major arrays.
   *
   * @memberOf MatHeader
   * @private
   */
  _readSparse(dv, offset, littleEndian, end) {
    if (this.dims.length !== 2) {
      throw new Error(
        `Invalid MAT-file: sparse arrays must be 2-D, not [${this.dims}]`,
      );
    }
    const rows = this.dims[0];
    const cols = this.dims[1];
    const Values = this.logical ? Uint8Array : Float64Array;
    const denseCount = rows * cols * (this.complex ? 2 : 1);
    if (denseCount > MatHeader.MAX_DENSE_ELEMENTS) {
      throw new Error(
        `Sparse array ${this.arrayName} [${this.dims}] would expand to ${denseCount} values, more than MatHeader.MAX_DENSE_ELEMENTS (${MatHeader.MAX_DENSE_ELEMENTS})`,
      );
    }

    let tag = MatHeader._readTag(dv, offset, littleEndian, end);
    const ir = this._readValues(dv, tag, littleEndian, Int32Array);
    tag = MatHeader._readTag(dv, tag.next, littleEndian, end);
    const jc = this._readValues(dv, tag, littleEndian, Int32Array);
    const nnz = jc[cols];
    const valid =
      jc.length === cols + 1 &&
      jc[0] === 0 &&
      nnz <= ir.length &&
      jc.every((v, i) => i === 0 || v >= jc[i - 1]) &&
      ir.subarray(0, nnz).every((row) => row >= 0 && row < rows);
    if (!valid) {
      throw new Error(
        `Invalid MAT-file: sparse indices of ${this.arrayName} don't match its dimensions [${this.dims}]`,
      );
    }
    // Column `col` holds values jc[col] .. jc[col + 1] - 1, at rows ir[k]
    const densify = (values) => {
      const dense = new Values(rows * cols);
      for (let col = 0; col < cols; col++) {
        for (let k = jc[col]; k < jc[col + 1]; k++) {
          dense[ir[k] + col * rows] = values[k];
        }
      }
      return dense;
    };

    const readNonzeros = (part) => {
      tag = MatHeader._readTag(dv, tag.next, littleEndian, end);
      const values = this._readValues(dv, tag, littleEndian, Values);
      if (values.length < nnz) {
        throw new Error(
          `Invalid MAT-file: sparse array ${this.arrayName} has ${values.length} ${part} values but its indices need ${nnz}`,
        );
      }
      return densify(values);
    };
    this.dview = readNonzeros('real');
    if (this.complex) {
      this.dviewImag = readNonzeros('imaginary');
    }
  }

  /**
   * Reads the values of a numeric data element, converting them to
   * `Values` when given and MATLAB stored them in a different type.
   *
   * @memberOf MatHeader
   * @private
   */
  _readValues(dv, tag, littleEndian, Values) {
    const dataType = MatHeader._dataType(tag.type);
    if (dataType.size === null) {
      throw new Error(`Expected numeric data, found ${dataType.name}`);
    }
    if (tag.nbytes % dataType.size !== 0) {
      throw new Error(
        `Invalid MAT-file: ${tag.nbytes} bytes isn't a whole number of ${dataType.name} values`,
      );
    }
    const count = tag.nbytes / dataType.size;
    if (MatHeader._MAT_TO_TYPEDARRAY[dataType.name] === undefined) {
      // 64-bit integers; values too large for a JS number become +/-Infinity
      // and are counted so the caller can warn once
      const values = new (Values || Float64Array)(count);
      let unsafe = 0;
      for (let i = 0; i < count; i++) {
        values[i] = this.getDataWithType(
          dv,
          dataType.name,
          tag.data + i * dataType.size,
          littleEndian,
        );
        if (!isFinite(values[i])) {
          unsafe++;
        }
      }
      this._unsafeInt64Count = (this._unsafeInt64Count || 0) + unsafe;
      return values;
    }
    const values = this.createArray(
      dv.buffer,
      tag.data,
      count,
      dataType.name,
      littleEndian,
    );
    if (Values === undefined || values instanceof Values) {
      return values;
    }
    const converted = new Values(count);
    converted.set(values);
    return converted;
  }

  /**
   * Get a JS array from MATLAB array
   *
   * @memberOf MatHeader
   * @private
   * @param {ArrayBuffer | Array} buf - an Array is copied by value and
   *   ignores offset, length, and littleEndian, as typed arrays do
   * @param {number} offset - byte offset of the first value
   * @param {number} length - number of values; defaults to the rest of buf
   * @param {string} type - MAT data type name, e.g. 'miDOUBLE'
   * @param {boolean} [littleEndian] - byte order of the data; defaults to the host's
   */
  createArray(buf, offset, length, type, littleEndian) {
    const TypedArray = MatHeader._MAT_TO_TYPEDARRAY[type];
    if (TypedArray === undefined) {
      throw new Error(`unknown type ${type}`);
    }
    if (!isArrayBuffer(buf)) {
      return new TypedArray(buf);
    }
    const size = TypedArray.BYTES_PER_ELEMENT;

    if (offset === undefined) {
      offset = 0;
    }

    if (length === undefined) {
      length = Math.floor((buf.byteLength - offset) / size);
    }

    const hostLittleEndian = MatHeader.ARRAY_BUFFER_ENDIANNESS === 'LE';
    if (
      littleEndian !== undefined &&
      littleEndian !== hostLittleEndian &&
      size > 1
    ) {
      return new TypedArray(swapBytes(buf, offset, length, size));
    }
    if (offset % size !== 0) {
      // Typed array views must be aligned to their element size
      return new TypedArray(buf.slice(offset, offset + length * size));
    }
    return new TypedArray(buf, offset, length);
  }

  /**
   *
   * @memberOf MatHeader
   * @param dv
   * @param typeName
   * @param offset
   * @param littleEndian
   * @returns {*}
   */
  getDataWithType(dv, typeName, offset, littleEndian) {
    const typeFunc = MatHeader._MAT_TO_DATAVIEW[typeName];
    if (typeFunc === undefined) {
      throw new Error(`Type name ${typeName} is not supported`);
    }
    if (typeof typeFunc === 'function') {
      return typeFunc(dv, offset, littleEndian);
    }
    return dv[typeFunc](offset, littleEndian);
  }

  /**
   * Reads the numeric data element at the 1-based `currIndex` into dview.
   *
   * @memberOf MatHeader
   * @param   buf
   * @param   dvhdr
   * @param   currIndex
   * @param   littleEndian
   */
  setData(buf, dvhdr, currIndex, littleEndian) {
    const tag = MatHeader._readTag(
      dvhdr,
      currIndex - 1,
      littleEndian,
      buf.byteLength,
    );
    this.dview = this._readValues(dvhdr, tag, littleEndian);
    this.size = this.dview.length;
  }
}

class MatFileReader extends BaseFileReader {
  constructor(options) {
    super(MatHeader, options);
  }
}

export { MatHeader, MatFileReader };
