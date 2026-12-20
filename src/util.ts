/**
 * @license apache-2.0
 * @file util.ts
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

export interface ParsedURL {
  source: string;
  protocol: string;
  host: string;
  port: string;
  query: string;
  params: Record<string, string>;
  file: string;
  hash: string;
  path: string;
  relative: string;
  segments: string[];
}

function endianness(): 'LE' | 'BE' {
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
 * Clamp a 64-bit integer value to what a JS number can represent exactly,
 * returning +/-Infinity when it doesn't fit. Callers that read many values
 * count the infinite results and warn once, rather than once per value.
 *
 * @private
 */
function toSafeNumber(value: number): number {
  const MAX_INT = 2 ** 53;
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
 * @param dataView - Data buffer
 * @param index - The byte offset into the data buffer
 * @param littleEndian - The endianness of the data
 * @returns The 64-bit integer from the `dataView`, or +/-Infinity if it
 *   is too large for a JS number
 */
function getInt64(
  dataView: DataView,
  index: number,
  littleEndian: boolean,
): number {
  const highIndex = littleEndian ? 4 : 0;
  const lowIndex = littleEndian ? 0 : 4;
  const high = dataView.getInt32(index + highIndex, littleEndian);
  // The low word carries no sign
  const low = dataView.getUint32(index + lowIndex, littleEndian);
  return toSafeNumber(low + pow2(32) * high);
}

/**
 * Returns the unsigned 64-bit integer from the data buffer at
 * the requested offset.
 *
 * @memberOf util
 * @param dataView - Data buffer
 * @param index - The byte offset into the data buffer
 * @param littleEndian - The endianness of the data
 * @returns The unsigned 64-bit integer from the `dataView`, or Infinity if
 *   it is too large for a JS number
 */
function getUint64(
  dataView: DataView,
  index: number,
  littleEndian: boolean,
): number {
  const highIndex = littleEndian ? 4 : 0;
  const lowIndex = littleEndian ? 0 : 4;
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
 * @param buf - Source buffer
 * @param offset - Byte offset of the first element
 * @param count - Number of elements
 * @param width - Bytes per element (2, 4, or 8)
 * @returns A new buffer holding the byte-swapped elements
 */
function swapBytes(
  buf: ArrayBuffer,
  offset: number,
  count: number,
  width: number,
): ArrayBuffer {
  const byteLength = count * width;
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
 * @deprecated since v0.1.4 in favor of Object.assign(target, source)
 */
function update(
  dst: Record<string, unknown>,
  src: Record<string, unknown>,
): Record<string, unknown> {
  for (const prop in src) {
    if (Object.hasOwn(src, prop)) {
      const val = src[prop];
      if (typeof val === 'object') {
        if (dst[prop] === undefined) {
          dst[prop] = {};
        }
        update(
          dst[prop] as Record<string, unknown>,
          val as Record<string, unknown>,
        );
      } else {
        dst[prop] = val;
      }
    }
  }
  return dst;
}

function applySupportsTypedArray(): boolean {
  try {
    const uintbuf = new Uint8Array(new ArrayBuffer(4));
    uintbuf[0] = 66;
    uintbuf[1] = 76;
    uintbuf[2] = 85;
    uintbuf[3] = 69;
    const test = String.fromCharCode.apply(
      null,
      uintbuf as unknown as number[],
    );
    if (test !== 'BLUE') {
      return false;
    }
  } catch {
    return false;
  }
  return true;
}

let _applySupportsTypedArray: boolean | undefined;

// Bytes per String.fromCharCode.apply call; larger arguments can overflow
// the stack.
const AB2STR_CHUNK = 8192;

function ab2str(buf: ArrayBuffer | ArrayLike<number>, apply?: boolean): string {
  const uintbuf = new Uint8Array(buf as ArrayBuffer);
  if (typeof _applySupportsTypedArray === 'undefined') {
    if (apply !== undefined) {
      _applySupportsTypedArray = apply;
    } else {
      _applySupportsTypedArray = applySupportsTypedArray();
    }
  }
  let result = '';
  if (_applySupportsTypedArray) {
    for (let i = 0; i < uintbuf.length; i += AB2STR_CHUNK) {
      result += String.fromCharCode.apply(
        null,
        uintbuf.subarray(i, i + AB2STR_CHUNK) as unknown as number[],
      );
    }
  } else {
    for (let i = 0; i < uintbuf.length; i++) {
      result += String.fromCharCode(uintbuf[i]!);
    }
  }
  return result;
}

// Expose the internal flag for testing
Object.defineProperty(ab2str, '_applySupportsTypedArray', {
  get(): boolean | undefined {
    return _applySupportsTypedArray;
  },
  set(val: boolean | undefined) {
    _applySupportsTypedArray = val;
  },
});

function str2ab(str: string): ArrayBuffer {
  const buf = new ArrayBuffer(str.length * 2);
  const bufView = new Uint16Array(buf);
  for (let i = 0, strLen = str.length; i < strLen; i++) {
    bufView[i] = str.charCodeAt(i);
  }
  return buf;
}

const _pow2Cache: Record<number, number> = {};

function pow2(n: number): number {
  if (n >= 0 && n < 31) {
    return 1 << n;
  }
  if (_pow2Cache[n] === undefined) {
    _pow2Cache[n] = 2 ** n;
  }
  return _pow2Cache[n];
}

function parseURL(url: string): ParsedURL {
  const parsed = new URL(url, 'http://localhost/');
  return {
    source: url,
    protocol: parsed.protocol.replace(':', ''),
    host: parsed.hostname,
    port: parsed.port,
    query: parsed.search,
    params: (() => {
      const ret: Record<string, string> = {};
      for (const [key, value] of parsed.searchParams) {
        ret[key] = value;
      }
      return ret;
    })(),
    file: (parsed.pathname.match(/\/([^/?#]+)$/i) || [null, ''])[1] as string,
    hash: parsed.hash.replace('#', ''),
    path: parsed.pathname.replace(/^([^/])/, '/$1'),
    relative: (parsed.href.match(/tps?:\/\/[^/]+(.+)/) || [
      null,
      '',
    ])[1] as string,
    segments: parsed.pathname.replace(/^\//, '').split('/'),
  };
}

export {
  ab2str,
  applySupportsTypedArray,
  endianness,
  getInt64,
  getUint64,
  parseURL,
  pow2,
  str2ab,
  swapBytes,
  update,
};
