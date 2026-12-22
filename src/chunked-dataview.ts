import { raceAbort } from './abort';

const MAX_CACHED_CHUNKS = 16;

/**
 * Fetches bytes [byteStart, byteEnd) of the underlying data into a new
 * ArrayBuffer. The signal aborts once every caller waiting for the range
 * has aborted.
 */
export type RangeFetcher = (
  byteStart: number,
  byteEnd: number,
  signal: AbortSignal,
) => Promise<ArrayBuffer>;

export interface ChunkedDataViewOptions {
  /** Async function that fetches a byte range. */
  fetcher: RangeFetcher;
  /** Total size of the data in bytes. */
  totalByteLength: number;
  /** Size of each cached chunk in bytes (default 64 KiB). */
  chunkSize?: number;
}

interface PendingRead {
  byteStart: number;
  buffer: Promise<ArrayBuffer>;
  controller: AbortController;
  /** Callers that still want the result. */
  waiters: number;
  /** The chunks this read fills, [firstChunk, endChunk); none if uncached. */
  firstChunk: number;
  endChunk: number;
}

/**
 * ChunkedDataView provides lazy, range-based access to large file data
 * without loading the entire file into memory.
 *
 * Instead of holding all data in a single ArrayBuffer, it uses a
 * fetcher function to load data on demand and retains up to 16 chunks
 * (1 MiB at the default chunk size) in least-recently-used order. A range
 * larger than that is fetched in one piece and not cached.
 */
class ChunkedDataView {
  fetcher: RangeFetcher;
  totalByteLength: number;
  chunkSize: number;
  _cache: Map<number, ArrayBuffer>;
  /** Pending reads by chunk index; one read can cover several chunks. */
  _inFlight: Map<number, PendingRead>;

  constructor({
    fetcher,
    totalByteLength,
    chunkSize = 65536,
  }: ChunkedDataViewOptions) {
    this.fetcher = fetcher;
    this.totalByteLength = totalByteLength;
    this.chunkSize = chunkSize;
    this._cache = new Map();
    this._inFlight = new Map();
  }

  /** Total byte length of the data. */
  get byteLength(): number {
    return this.totalByteLength;
  }

  /**
   * Fetch a range of bytes as a new ArrayBuffer.
   *
   * @param byteStart - Start byte offset (inclusive)
   * @param byteEnd - End byte offset (exclusive); clamped to the data size
   * @param signals - Any of these rejects this call. A fetch shared with
   *   other callers continues until they have all aborted.
   */
  async getRange(
    byteStart: number,
    byteEnd: number,
    signals: AbortSignal[] = [],
  ): Promise<ArrayBuffer> {
    byteEnd = Math.min(byteEnd, this.totalByteLength);
    if (byteStart >= byteEnd) {
      return new ArrayBuffer(0);
    }
    if (byteEnd - byteStart > MAX_CACHED_CHUNKS * this.chunkSize) {
      return this._wait(this._startRead(byteStart, byteEnd), signals);
    }

    // Start every fetch before waiting, so separate misses load in parallel
    const lastChunk = Math.floor((byteEnd - 1) / this.chunkSize);
    const parts: Array<{
      byteStart: number;
      buffer: ArrayBuffer | Promise<ArrayBuffer>;
    }> = [];
    let chunk = Math.floor(byteStart / this.chunkSize);
    while (chunk <= lastChunk) {
      const cached = this._cache.get(chunk);
      if (cached) {
        this._cache.delete(chunk);
        this._cache.set(chunk, cached);
        parts.push({ byteStart: chunk * this.chunkSize, buffer: cached });
        chunk++;
      } else {
        const read =
          this._inFlight.get(chunk) ?? this._fetchChunks(chunk, lastChunk);
        parts.push({
          byteStart: read.byteStart,
          buffer: this._wait(read, signals),
        });
        chunk = read.endChunk;
      }
    }

    const buffers = await Promise.all(parts.map((part) => part.buffer));
    const result = new Uint8Array(byteEnd - byteStart);
    buffers.forEach((buffer, i) => {
      const partStart = parts[i]!.byteStart;
      const start = Math.max(byteStart, partStart);
      const end = Math.min(byteEnd, partStart + buffer.byteLength);
      result.set(
        new Uint8Array(buffer, start - partStart, end - start),
        start - byteStart,
      );
    });
    return result.buffer;
  }

  /**
   * Fetch a range of data and return it as a typed array.
   *
   * @param TypedArrayClass - The TypedArray constructor to use
   * @param elementStart - Start element index (inclusive)
   * @param elementEnd - End element index (exclusive)
   */
  async getTypedRange<T extends ArrayBufferView>(
    TypedArrayClass: { new (buf: ArrayBuffer): T; BYTES_PER_ELEMENT: number },
    elementStart: number,
    elementEnd: number,
  ): Promise<T> {
    const bytesPerElement = TypedArrayClass.BYTES_PER_ELEMENT;
    const byteStart = elementStart * bytesPerElement;
    const byteEnd = elementEnd * bytesPerElement;
    const buf = await this.getRange(byteStart, byteEnd);
    return new TypedArrayClass(buf);
  }

  /**
   * Clear cached chunks and prevent outstanding fetches from refilling them.
   * Outstanding fetches still finish.
   */
  clearCache(): void {
    this._cache.clear();
    this._inFlight.clear();
  }

  /** Number of retained chunks (at most 16). */
  get cachedChunks(): number {
    return this._cache.size;
  }

  /**
   * Start fetching bytes [byteStart, byteEnd).
   *
   * @private
   */
  _startRead(byteStart: number, byteEnd: number): PendingRead {
    const controller = new AbortController();
    const buffer = Promise.resolve()
      .then(() => this.fetcher(byteStart, byteEnd, controller.signal))
      .then((buf) => {
        if (buf.byteLength !== byteEnd - byteStart) {
          throw new RangeError('Fetcher returned an incorrect byte length');
        }
        return buf;
      });
    return {
      byteStart,
      buffer,
      controller,
      waiters: 0,
      firstChunk: 0,
      endChunk: 0,
    };
  }

  /**
   * Wait for a read, and cancel it if everyone waiting for it gives up.
   *
   * @private
   */
  _wait(read: PendingRead, signals: AbortSignal[]): Promise<ArrayBuffer> {
    read.waiters++;
    return raceAbort(read.buffer, signals).catch((err) => {
      read.waiters--;
      if (read.waiters === 0) {
        this._forget(read);
        read.controller.abort();
      }
      throw err;
    });
  }

  /**
   * Stop sharing a read, so later calls fetch its chunks again.
   *
   * @private
   */
  _forget(read: PendingRead): void {
    for (let i = read.firstChunk; i < read.endChunk; i++) {
      if (this._inFlight.get(i) === read) this._inFlight.delete(i);
    }
  }

  /**
   * Fetch `firstChunk` and the missing chunks that follow it, up to
   * `lastChunk`, in one read that fills the cache.
   *
   * @private
   */
  _fetchChunks(firstChunk: number, lastChunk: number): PendingRead {
    let endChunk = firstChunk + 1;
    while (
      endChunk <= lastChunk &&
      !this._cache.has(endChunk) &&
      !this._inFlight.has(endChunk)
    ) {
      endChunk++;
    }

    const read = this._startRead(
      firstChunk * this.chunkSize,
      Math.min(endChunk * this.chunkSize, this.totalByteLength),
    );
    read.firstChunk = firstChunk;
    read.endChunk = endChunk;
    read.buffer = read.buffer.then(
      (buffer) => {
        for (let i = firstChunk; i < endChunk; i++) {
          if (this._inFlight.get(i) !== read) continue;
          const offset = (i - firstChunk) * this.chunkSize;
          // Copy each chunk so eviction can release its bytes independently.
          this._cache.set(i, buffer.slice(offset, offset + this.chunkSize));
          if (this._cache.size > MAX_CACHED_CHUNKS) {
            this._cache.delete(this._cache.keys().next().value!);
          }
        }
        this._forget(read);
        return buffer;
      },
      (err) => {
        this._forget(read);
        throw err;
      },
    );
    for (let i = firstChunk; i < endChunk; i++) {
      this._inFlight.set(i, read);
    }
    return read;
  }
}

export { ChunkedDataView };
