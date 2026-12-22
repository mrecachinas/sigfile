import { checkAborted, raceAbort } from './abort';
import BitArray from './bitarray';
import type {
  BlueFileReader,
  BlueHeader,
  BlueTypedArray,
  DataSliceOptions,
  LazyBlueHeader,
  LazyReadOptions,
} from './bluefile';
import { ChunkedDataView } from './chunked-dataview';
import { endianness, parseURL, swapBytes } from './util';

const HOST_LITTLE_ENDIAN = endianness() === 'LE';

interface ByteSource {
  /** The file's size in bytes, or undefined until it is known. */
  size: number | undefined;
  /** Read bytes [start, end). Only a header read may come back short. */
  read(
    start: number,
    end: number,
    signal?: AbortSignal,
    allowShort?: boolean,
  ): Promise<ArrayBuffer>;
}

interface LazyState {
  signal?: AbortSignal;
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

function blobSource(blob: Blob): ByteSource {
  return {
    size: blob.size,
    // Blob reads can't be cancelled, so this ignores the signal
    read: (start, end) => readBlob(blob.slice(start, end)),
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
 * Whether two values are both known and differ.
 * @private
 */
function changed<T>(before: T | null | undefined, after: T | null | undefined) {
  return before != null && after != null && before !== after;
}

/**
 * A source that reads a URL with HTTP Range requests. Each response must be
 * a 206 whose Content-Range covers exactly the requested range, except that
 * when `allowShort` is set it may end early at the reported end of file.
 * Reads fail if the file's size or ETag changes, since the bytes would come
 * from different files.
 * @private
 */
function httpSource(href: string): ByteSource {
  const source: ByteSource = { size: undefined, read };
  let etag: string | undefined;

  async function read(
    start: number,
    end: number,
    signal?: AbortSignal,
    allowShort?: boolean,
  ): Promise<ArrayBuffer> {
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

    // Cross-origin, ETag is null unless the server exposes it
    const newEtag = response.headers.get('ETag');
    if (changed(source.size, total) || changed(etag, newEtag)) {
      return rejectRange(response, `${href} changed while it was being read`);
    }
    source.size = total ?? source.size;
    etag = newEtag ?? etag;

    const buffer = await response.arrayBuffer();
    if (buffer.byteLength !== last - first + 1) {
      throw new Error(
        'HTTP Range response byte length does not match Content-Range',
      );
    }
    return buffer;
  }

  return source;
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
  const dst = out.u8; // once, not per byte: `out` is a Proxy
  const nbytes = Math.ceil(nbits / 8);
  for (let i = 0; i < nbytes; i++) {
    const hi = src[i]! << bitOffset;
    const lo =
      bitOffset && i + 1 < src.length ? src[i + 1]! >> (8 - bitOffset) : 0;
    dst[i] = (hi | lo) & 0xff;
  }
  if (nbits % 8) {
    dst[nbytes - 1]! &= 0xff << (8 - (nbits % 8));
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
 * @param options.signal - cancels just this read
 */
async function getDataSlice(
  this: LazyBlueHeader,
  elementStart: number,
  elementEnd: number,
  options?: DataSliceOptions,
): Promise<BlueTypedArray> {
  const signals = [this._lazy.signal, options?.signal].filter(
    (signal) => signal != null,
  );
  checkAborted(signals);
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
  this._checkDataRep();
  // Through the constructor, so this module needn't import bluefile.ts
  const TypedArray = (this.constructor as typeof BlueHeader)._XM_TO_TYPEDARRAY[
    this.format[1]!
  ];
  if (!TypedArray) {
    throw new Error(`Lazy reads don't support format ${this.format}`);
  }
  if (!(this.bpe > 0)) {
    throw new Error(
      `Lazy reads need a type 1000 or 2000 Bluefile with a known element size, not type ${this.type}`,
    );
  }
  elementEnd = Math.min(elementEnd, Math.floor(this.size));
  const scalarsPerElement = this.spa * this.ape;
  const count = (elementEnd - elementStart) * scalarsPerElement;
  if (count <= 0) {
    return new TypedArray(0);
  }

  if ((TypedArray as unknown) === BitArray) {
    const bitStart = elementStart * scalarsPerElement;
    const buf = await this._chunkedView.getRange(
      Math.floor(bitStart / 8),
      Math.ceil((bitStart + count) / 8),
      signals,
    );
    checkAborted(signals);
    return extractBits(new Uint8Array(buf), bitStart % 8, count);
  }

  const buf = await this._chunkedView.getRange(
    elementStart * this.bpe,
    elementEnd * this.bpe,
    signals,
  );
  checkAborted(signals);
  const swap = this.bps > 1 && this.littleEndianData !== HOST_LITTLE_ENDIAN;
  return new TypedArray(swap ? swapBytes(buf, 0, count, this.bps) : buf);
}

/**
 * Discard cached data. Reads already in flight still settle but aren't cached.
 */
function clearCache(this: LazyBlueHeader): void {
  this._chunkedView.clearCache();
}

/**
 * Throw if the file is known to end before byte `end`.
 * @private
 */
function checkEnd(source: ByteSource, end: number, what: string): void {
  if (source.size !== undefined && end > source.size) {
    throw new Error(
      `Truncated Bluefile: ${what} ends at byte ${end} but the file has ${source.size} bytes`,
    );
  }
}

/**
 * Parse a BlueHeader from just its header and extended header, then attach
 * lazy data access.
 * @private
 */
async function openLazyBlue(
  reader: BlueFileReader,
  source: ByteSource,
  props: { file?: File | Blob; file_name?: string },
  signal?: AbortSignal,
): Promise<LazyBlueHeader> {
  const signals = signal ? [signal] : [];
  checkAborted(signals);
  const headerBuf = await raceAbort(source.read(0, 512, signal, true), signals);
  const hdr = new reader.header_class(
    headerBuf,
    Object.assign({}, reader.options, { header_only: true }),
  ) as LazyBlueHeader;
  const dataStart = hdr.data_start;
  if (hdr.data_size > 0) {
    checkEnd(source, dataStart + hdr.data_size, 'data');
  }
  const extRange = hdr.pendingExtHeaderRange();
  if (extRange) {
    checkEnd(source, extRange[1], 'extended header');
    hdr.setExtHeader(
      await raceAbort(source.read(extRange[0], extRange[1], signal), signals),
    );
  }
  Object.assign(hdr, props);

  hdr._lazy = { signal };
  hdr._chunkedView = new ChunkedDataView({
    fetcher: (start, end, readSignal) =>
      source.read(dataStart + start, dataStart + end, readSignal),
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
async function readLazyBlue(
  reader: BlueFileReader,
  source: File | Blob | string,
  onload: unknown,
  options: LazyReadOptions,
  isHttp: boolean,
): Promise<LazyBlueHeader> {
  if (onload !== null && onload !== undefined) {
    throw new TypeError('Lazy reads do not accept a callback');
  }
  if (isHttp) {
    const href = source as string;
    return openLazyBlue(
      reader,
      httpSource(href),
      { file_name: parseURL(href).file },
      options.signal,
    );
  }
  const blob = source as File | Blob;
  return openLazyBlue(
    reader,
    blobSource(blob),
    { file: blob, file_name: (blob as File).name },
    options.signal,
  );
}

export type { LazyState };
export { readLazyBlue };
