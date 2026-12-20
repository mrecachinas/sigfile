import { parseURL } from './util';
import { ChunkedDataView } from './chunked-dataview';

async function readBlobRange(blob, start, end, signal) {
  signal?.throwIfAborted();
  const read = blob.slice(start, end).arrayBuffer();
  if (!signal) return read;

  let onAbort;
  const aborted = new Promise((_, reject) => {
    onAbort = () => reject(signal.reason);
    signal.addEventListener('abort', onAbort, { once: true });
    if (signal.aborted) onAbort();
  });
  try {
    const buffer = await Promise.race([aborted, read]);
    signal.throwIfAborted();
    return buffer;
  } finally {
    signal.removeEventListener('abort', onAbort);
  }
}

async function rejectRange(response, message) {
  const error = new Error(message);
  try {
    await response.body?.cancel();
  } catch (cause) {
    error.cause = cause;
  }
  throw error;
}

async function fetchByteRange(href, start, end, signal, allowShortEOF = false) {
  signal?.throwIfAborted();
  const response = await fetch(href, {
    signal,
    headers: { Range: `bytes=${start}-${end - 1}` },
  });
  if (response.status !== 206) {
    return rejectRange(
      response,
      `HTTP Range request expected 206, got ${response.status}`,
    );
  }

  const contentRange = response.headers.get('Content-Range');
  const match = /^bytes (\d+)-(\d+)\/(\d+|\*)$/i.exec(contentRange ?? '');
  const first = Number(match?.[1]);
  const last = Number(match?.[2]);
  const total = match?.[3] === '*' ? undefined : Number(match?.[3]);
  if (
    first !== start ||
    !Number.isSafeInteger(last) ||
    last < first ||
    (total !== undefined && (!Number.isSafeInteger(total) || last >= total)) ||
    (last !== end - 1 &&
      !(allowShortEOF && last < end - 1 && last === total - 1))
  ) {
    return rejectRange(
      response,
      `Invalid Content-Range for bytes=${start}-${end - 1}: ${contentRange}`,
    );
  }

  const buffer = await response.arrayBuffer();
  signal?.throwIfAborted();
  if (buffer.byteLength !== last - first + 1) {
    throw new Error(
      'HTTP Range response byte length does not match Content-Range',
    );
  }
  return buffer;
}

/**
 * Attach lazy data access methods to a header object.
 * @private
 */
function _attachLazyAccess(hdr, chunkedView, signal) {
  hdr._chunkedView = chunkedView;

  /**
   * Fetch a slice of the file's data as a typed array.
   *
   * @param {number} elementStart - Start element index (inclusive)
   * @param {number} elementEnd - End element index (exclusive)
   * @returns {Promise<TypedArray>}
   */
  hdr.getDataSlice = async function (elementStart, elementEnd) {
    signal?.throwIfAborted();
    const bps = this.bps || 4;
    const spa = this.spa || 1;
    const bytesPerElement = bps * spa;
    const TypedArrayClass =
      this.dview?.constructor ||
      this.constructor._XM_TO_TYPEDARRAY?.[this.format?.[1]] ||
      Float32Array;
    const byteStart = elementStart * bytesPerElement;
    const byteEnd = elementEnd * bytesPerElement;
    const buf = await this._chunkedView.getRange(byteStart, byteEnd);
    signal?.throwIfAborted();
    return new TypedArrayClass(buf);
  };

  hdr.clearCache = function () {
    this._chunkedView.clearCache();
  };
}

/**
 * Abstract class that should be extended
 */
class BaseFileReader {
  /**
   * Constructs a file reader for specific file types
   *
   * @param {BlueFileHeader|MatFileHeader} header_class
   * @param {object} options
   * @returns {BaseFileReader}
   */
  constructor(header_class, options) {
    this.header_class = header_class;
    this.options = options;
  }

  /**
   * Internal method that will read a file or stop at the header
   *
   * @private
   * @memberof BaseFileReader
   * @param {File|Blob} theFile - a File or Blob object for the Bluefile or Matfile
   * @param {function} onload - callback when the header has been read
   * @param {boolean} justHeader - Whether or not to only read the header
   */
  _read(theFile, onload, justHeader) {
    const that = this;
    const blob = justHeader ? theFile.slice(0, 512) : theFile;

    blob
      .arrayBuffer()
      .then((raw) => {
        const hdr = new that.header_class(raw, that.options);
        hdr.file = theFile;
        hdr.file_name = theFile.name;
        onload(hdr);
      })
      .catch(() => {
        onload(null);
      });
  }

  /**
   * Read only the header from a local {Blue,Mat}file.
   *
   * @memberof BaseFileReader
   * @param {File} theFile - a File object for the Bluefile or Matfile
   * @param {function} onload - callback when the header has been read
   */
  readheader(theFile, onload) {
    this._read(theFile, onload, true);
  }

  /**
   * Read a local Bluefile or Matfile on disk.
   *
   * When called with `{ lazy: true }`, returns a Promise that resolves to
   * a header with only the 512-byte header loaded. Data is fetched on demand
   * via `hdr.getDataSlice(start, end)`.
   *
   * @memberof BaseFileReader
   * @param {File} theFile - a File object for the Bluefile or Matfile
   * @param {function|null|undefined} onload - callback in eager mode; omit or pass null in lazy mode
   * @param {object} [options] - read options
   * @param {boolean} [options.lazy=false] - if true, only load header; data fetched on demand
   * @param {AbortSignal} [options.signal] - AbortSignal for cancellation (lazy mode only)
   * @returns {void|Promise<object>} When lazy, returns a Promise; otherwise void
   */
  read(theFile, onload, options = {}) {
    if (!options.lazy) {
      this._read(theFile, onload, false);
      return;
    }

    if (onload !== null && onload !== undefined) {
      return Promise.reject(
        new TypeError('Lazy reads do not accept a callback'),
      );
    }

    const { signal } = options;
    return readBlobRange(theFile, 0, 512, signal).then((headerBuf) => {
      signal?.throwIfAborted();
      const hdr = new this.header_class(headerBuf, this.options);
      hdr.file = theFile;
      hdr.file_name = theFile.name;

      const dataStart = hdr.data_start || 512;
      const dataSize = hdr.data_size || theFile.size - dataStart;

      _attachLazyAccess(
        hdr,
        new ChunkedDataView({
          fetcher: (start, end) =>
            readBlobRange(theFile, dataStart + start, dataStart + end, signal),
          totalByteLength: dataSize,
        }),
        signal,
      );

      return hdr;
    });
  }

  /**
   * Read a Bluefile or Matfile from a URL.
   *
   * When called with `{ lazy: true }`, fetches only the 512-byte header
   * using an HTTP Range request. Data is fetched on demand via
   * `hdr.getDataSlice(start, end)` using subsequent Range requests.
   * The server must support byte ranges and expose Content-Range to cross-origin clients.
   *
   * @memberof BaseFileReader
   * @param {string} href - the URL for the Bluefile or Matfile
   * @param {function|null|undefined} onload - callback in eager mode; omit or pass null in lazy mode
   * @param {object} [options] - read options
   * @param {boolean} [options.lazy=false] - if true, only load header; data fetched on demand
   * @param {AbortSignal} [options.signal] - AbortSignal for cancellation
   * @returns {AbortController|Promise<object>} When lazy, returns a Promise; otherwise AbortController
   */
  read_http(href, onload, options = {}) {
    if (!options.lazy) {
      const that = this;
      const controller = new AbortController();
      const signal = options.signal || controller.signal;
      fetch(href, { signal })
        .then((response) => {
          if (!response.ok) {
            onload(null);
            return;
          }
          return response.arrayBuffer();
        })
        .then((arrayBuffer) => {
          if (!arrayBuffer) return;
          const hdr = new that.header_class(arrayBuffer, that.options);
          const fileUrl = parseURL(href);
          hdr.file_name = fileUrl.file;
          onload(hdr);
        })
        .catch(() => {
          onload(null);
        });
      return controller;
    }

    if (onload !== null && onload !== undefined) {
      return Promise.reject(
        new TypeError('Lazy reads do not accept a callback'),
      );
    }

    const { signal } = options;
    return fetchByteRange(href, 0, 512, signal, true).then((headerBuf) => {
      signal?.throwIfAborted();
      const hdr = new this.header_class(headerBuf, this.options);
      const fileUrl = parseURL(href);
      hdr.file_name = fileUrl.file;

      const dataStart = hdr.data_start || 512;
      const dataSize = hdr.data_size || 0;

      _attachLazyAccess(
        hdr,
        new ChunkedDataView({
          fetcher: (start, end) =>
            fetchByteRange(href, dataStart + start, dataStart + end, signal),
          totalByteLength: dataSize,
        }),
        signal,
      );

      return hdr;
    });
  }
}

export { BaseFileReader };
