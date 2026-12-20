import BitArray from './bitarray';
import type {
  BlueFileReader,
  BlueHeader,
  BlueTypedArray,
  LazyBlueHeader,
  LazyReadOptions,
} from './bluefile';
import { ChunkedDataView } from './chunked-dataview';
import { endianness, parseURL } from './util';

const HOST_LITTLE_ENDIAN = endianness() === 'LE';

/** Reads bytes [start, end) of a file; reads past the end may be short. */
type RangeReader = (
  start: number,
  end: number,
  allowShort?: boolean,
) => Promise<ArrayBuffer>;

interface LazyState {
  signal?: AbortSignal;
}

type DataArrayConstructor = new (
  buf: ArrayBuffer,
  byteOffset?: number,
  length?: number,
) => BlueTypedArray;

function abortError(signal: AbortSignal): unknown {
  if (signal.reason !== undefined) return signal.reason;
  const err = new Error('The operation was aborted');
  err.name = 'AbortError';
  return err;
}

function checkAborted(signal: AbortSignal | undefined): void {
  if (signal?.aborted) throw abortError(signal);
}

/**
 * Settle with `promise` unless `signal` aborts first.
 * @private
 */
function raceAbort<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return promise;
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(abortError(signal));
    if (signal.aborted) {
      onAbort();
      return;
    }
    signal.addEventListener('abort', onAbort);
    const done = () => signal.removeEventListener('abort', onAbort);
    promise.then(
      (value) => {
        done();
        if (signal.aborted) onAbort();
        else resolve(value);
      },
      (err) => {
        done();
        reject(err);
      },
    );
  });
}

function readBlob(blob: Blob): Promise<ArrayBuffer> {
  if (typeof blob.arrayBuffer === 'function') return blob.arrayBuffer();
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as ArrayBuffer);
    reader.onerror = () => reject(reader.error);
    reader.readAsArrayBuffer(blob);
  });
}

/**
 * Read bytes [start, end) of a File or Blob. Reads past the end are short.
 * @private
 */
function blobRangeReader(blob: Blob, signal?: AbortSignal): RangeReader {
  return (start, end) => {
    checkAborted(signal);
    return raceAbort(readBlob(blob.slice(start, end)), signal);
  };
}

function rejectRange(response: Response, message: string): Promise<never> {
  const err: Error & { cause?: unknown } = new Error(message);
  const cancel =
    response.body && typeof response.body.cancel === 'function'
      ? response.body.cancel()
      : undefined;
  return Promise.resolve(cancel).then(
    () => {
      throw err;
    },
    (cause) => {
      err.cause = cause;
      throw err;
    },
  );
}

/**
 * Read bytes [start, end) of a URL with an HTTP Range request. The response
 * must be a 206 whose Content-Range covers exactly that range, except that
 * when `allowShort` is set it may end early at the reported end of file.
 * @private
 */
function httpRangeReader(href: string, signal?: AbortSignal): RangeReader {
  return async (start, end, allowShort) => {
    checkAborted(signal);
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
    const match = /^bytes (\d+)-(\d+)\/(\d+|\*)$/i.exec(contentRange || '');
    const first = match ? Number(match[1]) : NaN;
    const last = match ? Number(match[2]) : NaN;
    const total = match && match[3] !== '*' ? Number(match[3]) : undefined;
    if (
      first !== start ||
      !Number.isSafeInteger(last) ||
      last < first ||
      (total !== undefined &&
        (!Number.isSafeInteger(total) || last >= total)) ||
      (last !== end - 1 &&
        !(
          allowShort &&
          last < end - 1 &&
          total !== undefined &&
          last === total - 1
        ))
    ) {
      return rejectRange(
        response,
        `Invalid Content-Range for bytes=${start}-${end - 1}: ${contentRange}`,
      );
    }

    const buffer = await response.arrayBuffer();
    checkAborted(signal);
    if (buffer.byteLength !== last - first + 1) {
      throw new Error(
        'HTTP Range response byte length does not match Content-Range',
      );
    }
    return buffer;
  };
}

function swapBytesInPlace(u8: Uint8Array, size: number): void {
  for (let i = 0; i + size <= u8.length; i += size) {
    for (let lo = i, hi = i + size - 1; lo < hi; lo++, hi--) {
      const tmp = u8[lo]!;
      u8[lo] = u8[hi]!;
      u8[hi] = tmp;
    }
  }
}

/**
 * Copy `nbits` bits starting at bit `bitOffset` (0-7, MSB first) of `src`
 * into a new BitArray.
 * @private
 */
function extractBits(
  src: Uint8Array,
  bitOffset: number,
  nbits: number,
): BitArray {
  const out = new BitArray(nbits);
  const nbytes = Math.ceil(nbits / 8);
  for (let i = 0; i < nbytes; i++) {
    const hi = src[i]! << bitOffset;
    const lo =
      bitOffset && i + 1 < src.length ? src[i + 1]! >> (8 - bitOffset) : 0;
    out.u8[i] = (hi | lo) & 0xff;
  }
  if (nbits % 8) {
    out.u8[nbytes - 1]! &= 0xff << (8 - (nbits % 8));
  }
  return out;
}

/**
 * Fetch elements [elementStart, elementEnd) from the data section. An
 * element is `bpe` bytes: one atom for type 1000, one frame of `subsize`
 * atoms for type 2000. The result holds every scalar of those elements,
 * in host byte order.
 *
 * @param elementStart - first element (inclusive)
 * @param elementEnd - last element (exclusive); clamped to size
 */
async function getDataSlice(
  this: LazyBlueHeader,
  elementStart: number,
  elementEnd: number,
): Promise<BlueTypedArray> {
  const lazy = this._lazy;
  checkAborted(lazy.signal);
  if (
    !Number.isInteger(elementStart) ||
    !Number.isInteger(elementEnd) ||
    elementStart < 0 ||
    elementEnd < elementStart
  ) {
    throw new RangeError(
      `Invalid element range [${elementStart}, ${elementEnd})`,
    );
  }
  const code = this.format[1]!;
  // Through the constructor, so this module needn't import bluefile.ts
  const TypedArray = (this.constructor as typeof BlueHeader)._XM_TO_TYPEDARRAY[
    code
  ] as DataArrayConstructor | null | undefined;
  if (!TypedArray) {
    throw new Error(`Lazy reads don't support format ${this.format}`);
  }
  elementEnd = Math.max(
    elementStart,
    Math.min(elementEnd, Math.floor(this.size)),
  );
  const scalarsPerElement = this.spa * this.ape;
  const count = (elementEnd - elementStart) * scalarsPerElement;

  if ((TypedArray as unknown) === BitArray) {
    const bitStart = elementStart * scalarsPerElement;
    const byteStart = Math.floor(bitStart / 8);
    const byteEnd = Math.ceil((bitStart + count) / 8);
    const buf = await this._chunkedView.getRange(byteStart, byteEnd);
    checkAborted(lazy.signal);
    return extractBits(new Uint8Array(buf), bitStart % 8, count);
  }

  const buf = await this._chunkedView.getRange(
    elementStart * this.bpe,
    elementEnd * this.bpe,
  );
  checkAborted(lazy.signal);
  if (this.bps > 1 && this.littleEndianData !== HOST_LITTLE_ENDIAN) {
    // getRange returns a fresh buffer, so swap it in place
    swapBytesInPlace(new Uint8Array(buf), this.bps);
  }
  return new TypedArray(buf, 0, count);
}

/**
 * Discard cached data. Reads already in flight still settle but aren't cached.
 */
function clearCache(this: LazyBlueHeader): void {
  this._chunkedView.clearCache();
}

/**
 * Parse a BlueHeader from just its header and extended header, then attach
 * lazy data access.
 * @private
 */
async function openLazyBlue(
  reader: BlueFileReader,
  readRange: RangeReader,
  props: { file?: File | Blob; file_name?: string },
  signal?: AbortSignal,
): Promise<LazyBlueHeader> {
  const headerBuf = await readRange(0, 512, true);
  checkAborted(signal);
  const hdr = new reader.header_class(
    headerBuf,
    Object.assign({}, reader.options, { header_only: true }),
  ) as LazyBlueHeader;
  const extRange = hdr.pendingExtHeaderRange();
  if (extRange) {
    const extBuf = await readRange(extRange[0], extRange[1]);
    checkAborted(signal);
    hdr.setExtHeader(extBuf);
  }
  Object.assign(hdr, props);

  const dataStart = hdr.data_start;
  const lazy: LazyState = { signal };
  hdr._lazy = lazy;
  hdr._chunkedView = new ChunkedDataView({
    fetcher: (start, end) => readRange(dataStart + start, dataStart + end),
    totalByteLength: hdr.data_size,
  });
  hdr.getDataSlice = getDataSlice;
  hdr.clearCache = clearCache;
  return hdr;
}

/**
 * Lazily open a local File/Blob or a URL as a Bluefile.
 * @private
 */
function readLazyBlue(
  reader: BlueFileReader,
  source: File | Blob | string,
  onload: unknown,
  options: LazyReadOptions,
  isHttp: boolean,
): Promise<LazyBlueHeader> {
  if (onload !== null && onload !== undefined) {
    return Promise.reject(new TypeError('Lazy reads do not accept a callback'));
  }
  const signal = options.signal;
  return Promise.resolve().then(() => {
    checkAborted(signal);
    if (isHttp) {
      const href = source as string;
      return openLazyBlue(
        reader,
        httpRangeReader(href, signal),
        { file_name: parseURL(href).file },
        signal,
      );
    }
    const blob = source as File | Blob;
    return openLazyBlue(
      reader,
      blobRangeReader(blob, signal),
      { file: blob, file_name: (blob as File).name },
      signal,
    );
  });
}

export type { LazyState };
export { readLazyBlue };
