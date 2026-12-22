/**
 * @license apache-2.0
 * @file util.js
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
/**
 * @namespace util
 */

/**
 * Returns the endianness of the browser
 *
 * @example
 * // returns true
 * const whichEndian = endianness();
 * whichEndian === "LE"
 *
 * @memberof util
 * @private
 * @returns {string} "LE" for Little Endian and "BE" for Big Endian
 * @throws {Error} Throws Error if endianness is unknown
 * @see {@link https://gist.github.com/TooTallNate/4750953}
 */
function endianness() {
  const b = new ArrayBuffer(4);
  const a = new Uint32Array(b);
  const c = new Uint8Array(b);
  a[0] = 0xdeadbeef;
  if (c[0] === 0xef) {
    return 'LE';
  } else if (c[0] === 0xde) {
    return 'BE';
  } else {
    throw new Error('unknown endianness');
  }
}

/**
 * JS implementation of Python's dict.update method.
 * This updates object `dst` with the properties in `src`.
 *
 * Note: This has been deprecated in v0.1.4 in favor
 * of the faster `Object.assign(target, source)`.
 *
 * @deprecated since v0.1.4
 *
 * @example <caption>Update object</caption>
 * // returns {a: 1, b: 2, c: 1, d: 3}
 * const d1 = {a: 1, b: 2};
 * const d2 = {c: 1, d: 3};
 * update(d1, d2) // d1 is now `{a: 1, b: 2, c: 1, d: 3}`
 *
 * @memberOf util
 * @param {object} dst - The object that will be updated
 * @param {object} src - The object whose properties will be added to `dst`
 * @returns {object} The updated `dst`. This is only returned for chaining.
 */
function update(dst, src) {
  for (let prop in src) {
    if (Object.prototype.hasOwnProperty.call(src, prop)) {
      const val = src[prop];
      if (typeof val === 'object') {
        // recursive
        if (dst[prop] === undefined) {
          dst[prop] = {};
        }
        update(dst[prop], val);
      } else {
        dst[prop] = val;
      }
    }
  }
  return dst; // return dst to allow method chaining
}

/**
 * Whether `buf` is an ArrayBuffer or SharedArrayBuffer. Doesn't use
 * instanceof, which fails for buffers from another realm (iframes, jsdom).
 *
 * @private
 * @param {*} buf
 * @returns {boolean}
 */
function isArrayBuffer(buf) {
  const type = Object.prototype.toString.call(buf);
  return (
    type === '[object ArrayBuffer]' || type === '[object SharedArrayBuffer]'
  );
}

/**
 * Clamp a 64-bit integer value to what a JS number can represent exactly,
 * returning +/-Infinity when it doesn't fit. Callers that read many values
 * count the infinite results and warn once, rather than once per value.
 *
 * @private
 * @param {number} value
 * @returns {number}
 */
function toSafeNumber(value) {
  const MAX_INT = Math.pow(2, 53);
  if (value >= MAX_INT || value <= -MAX_INT) {
    return value > 0 ? Infinity : -Infinity;
  }
  return value;
}

/**
 * Returns the 64-bit integer from the data buffer at
 * the requested offset.
 *
 * @memberOf util
 * @param {DataView} dataView - Data buffer
 * @param {number} index - The byte offset into the data buffer
 * @param {boolean} littleEndian - The endianness of the data
 * @returns {number} The 64-bit integer from the `dataView`
 */
function getInt64(dataView, index, littleEndian) {
  const [highIndex, lowIndex] = littleEndian ? [4, 0] : [0, 4];
  const high = dataView.getInt32(index + highIndex, littleEndian);
  const low = dataView.getUint32(index + lowIndex, littleEndian);
  return toSafeNumber(low + pow2(32) * high);
}

/**
 * Returns the unsigned 64-bit integer from the data buffer at
 * the requested offset.
 *
 * @memberOf util
 * @param {DataView} dataView - Data buffer
 * @param {number} index - The byte offset into the data buffer
 * @param {boolean} littleEndian - The endianness of the data
 * @returns {number} The unsigned 64-bit integer from the `dataView`
 */
function getUint64(dataView, index, littleEndian) {
  const [highIndex, lowIndex] = littleEndian ? [4, 0] : [0, 4];
  const high = dataView.getUint32(index + highIndex, littleEndian);
  const low = dataView.getUint32(index + lowIndex, littleEndian);
  return toSafeNumber(low + pow2(32) * high);
}

/**
 * Copy `count` elements of `width` bytes each, starting at byte `offset`
 * of `buf`, into a new ArrayBuffer with the byte order of every element
 * reversed. Used to read data whose endianness differs from the host's.
 *
 * @memberOf util
 * @param {ArrayBuffer} buf - Source buffer
 * @param {number} offset - Byte offset of the first element
 * @param {number} count - Number of elements; a partial element is dropped,
 *   as typed array constructors do
 * @param {number} width - Bytes per element (2, 4, or 8)
 * @returns {ArrayBuffer} A new buffer holding the byte-swapped elements
 */
function swapBytes(buf, offset, count, width) {
  const byteLength = Math.floor(count) * width;
  const src = new DataView(buf, offset, byteLength);
  const out = new ArrayBuffer(byteLength);
  const dst = new DataView(out);
  // Reading little-endian and writing big-endian reverses each word's bytes
  if (width === 2) {
    for (let i = 0; i < byteLength; i += 2) {
      dst.setUint16(i, src.getUint16(i, true), false);
    }
  } else if (width === 4) {
    for (let i = 0; i < byteLength; i += 4) {
      dst.setUint32(i, src.getUint32(i, true), false);
    }
  } else if (width === 8) {
    for (let i = 0; i < byteLength; i += 8) {
      dst.setUint32(i, src.getUint32(i + 4, true), false);
      dst.setUint32(i + 4, src.getUint32(i, true), false);
    }
  } else {
    throw new Error(`Cannot byte-swap ${width}-byte elements`);
  }
  return out;
}

/**
 * Determine whether `String.fromCharCode.apply` supports
 * typed arrays as input.
 *
 * @example
 * // returns true
 * applySupportsTypedArray()
 *
 * @memberOf util
 * @returns {boolean} Whether `String.fromCharCode.apply` supports typed arrays
 */
function applySupportsTypedArray() {
  try {
    const uintbuf = new Uint8Array(new ArrayBuffer(4));
    uintbuf[0] = 66;
    uintbuf[1] = 76;
    uintbuf[2] = 85;
    uintbuf[3] = 69;
    const test = String.fromCharCode.apply(null, uintbuf);
    if (test !== 'BLUE') {
      return false;
    }
  } catch {
    return false;
  }
  return true;
}

/**
 * Convert an ArrayBuffer to a string
 *
 * @memberOf util
 * @param   {ArrayBuffer | Array} buf - Data buffer
 * @param   {boolean} [apply=undefined] - whether or not apply supports typed arrays
 * @returns {string} The string representation of the data buffer
 */
function ab2str(buf, apply) {
  const uintbuf = new Uint8Array(buf);
  // Set `_applySupportsTypedArray` as static variable
  if (typeof ab2str._applySupportsTypedArray == 'undefined') {
    // It has not... perform the initialization
    if (apply !== undefined) {
      ab2str._applySupportsTypedArray = apply;
    } else {
      ab2str._applySupportsTypedArray = applySupportsTypedArray();
    }
  }
  // Firefox 3.6 nor iOS devices can use ArrayBuffers with .apply
  // the maximum size of uintbuf will be limited by the stack size
  // https://stackoverflow.com/questions/49123222/converting-array-buffer-to-string-maximum-call-stack-size-exceeded
  // so we may want to convert to TextDecoder or some other method down the road
  if (ab2str._applySupportsTypedArray) {
    return String.fromCharCode.apply(null, uintbuf);
  } else {
    return uintbuf.reduce((prev, curr) => {
      return prev + String.fromCharCode(curr);
    }, '');
  }
}

/**
 * Convert a string to an ArrayBuffer
 *
 * @memberOf util
 * @param {string} str - The string being turning into an ArrayBuffer
 * @returns {ArrayBuffer} The ArrayBuffer representation of the string
 */
function str2ab(str) {
  const buf = new ArrayBuffer(str.length * 2); // 2 bytes for each char
  const bufView = new Uint16Array(buf);
  for (let i = 0, strLen = str.length; i < strLen; i++) {
    bufView[i] = str.charCodeAt(i);
  }
  return buf;
}

/**
 * Calculate $2^n$
 *
 * If 31 > n >= 0 then a left-shift is used, otherwise Math.pow is used.
 *
 * @example
 * const result = pow2(5); // == 32
 *
 * @memberOf util
 * @param {number} n - The exponent that we're raising 2 to -- i.e., 2^n
 * @returns {number} The result of 2^n
 */
function pow2(n) {
  return n >= 0 && n < 31 ? 1 << n : pow2[n] || (pow2[n] = Math.pow(2, n));
}

/**
 * Internal method to create a new anchor element and uses location
 * properties (inherent) to get the desired URL data. Some String
 * operations are used (to normalize results across browsers).
 *
 * @memberOf util
 * @param   {string} url - Properly formatted URL
 * @returns {object} Object containing URL pieces parsed out
 *
 * @see {@link http://james.padolsey.com/javascript/parsing-urls-with-the-dom/}
 */
function parseURL(url) {
  const parsed = new URL(url, 'http://localhost/');
  return {
    source: url,
    protocol: parsed.protocol.replace(':', ''),
    host: parsed.hostname,
    port: parsed.port,
    query: parsed.search,
    params: (function () {
      const ret = {};
      for (const [key, value] of parsed.searchParams) {
        ret[key] = value;
      }
      return ret;
    })(),
    file: (parsed.pathname.match(/\/([^/?#]+)$/i) || [null, ''])[1],
    hash: parsed.hash.replace('#', ''),
    path: parsed.pathname.replace(/^([^/])/, '/$1'),
    relative: (parsed.href.match(/tps?:\/\/[^/]+(.+)/) || [null, ''])[1],
    segments: parsed.pathname.replace(/^\//, '').split('/'),
  };
}

export {
  applySupportsTypedArray,
  endianness,
  update,
  getInt64,
  getUint64,
  swapBytes,
  isArrayBuffer,
  ab2str,
  str2ab,
  pow2,
  parseURL,
};
