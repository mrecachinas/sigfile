const MAX_CACHED_CHUNKS = 16;

/** Fetches bytes [byteStart, byteEnd) of the underlying data. */
export type RangeFetcher = (
  byteStart: number,
  byteEnd: number,
) => Promise<ArrayBuffer>;

export interface ChunkedDataViewOptions {
  /** Async function that fetches a byte range. */
  fetcher: RangeFetcher;
  /** Total size of the data in bytes. */
  totalByteLength: number;
  /** Size of each cached chunk in bytes (default 64 KiB). */
  chunkSize?: number;
}

interface ChunkRead {
  byteStart: number;
  buffer: Promise<ArrayBuffer>;
}

/**
 * ChunkedDataView provides lazy, range-based access to large file data
 * without loading the entire file into memory.
 *
 * Instead of holding all data in a single ArrayBuffer, it uses a
 * fetcher function to load data on demand and retains up to 16 chunks
 * (1 MiB at the default chunk size) in least-recently-used order.
 */
class ChunkedDataView {
  fetcher: RangeFetcher;
  totalByteLength: number;
  chunkSize: number;
  _cache: Map<number, ArrayBuffer>;
  _inFlight: Map<number, ChunkRead>;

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
   */
  async getRange(byteStart: number, byteEnd: number): Promise<ArrayBuffer> {
    byteEnd = Math.min(byteEnd, this.totalByteLength);
    if (byteStart >= byteEnd) {
      return new ArrayBuffer(0);
    }

    const endChunk = Math.floor((byteEnd - 1) / this.chunkSize);
    const result = new Uint8Array(byteEnd - byteStart);

    for (let offset = byteStart; offset < byteEnd; ) {
      const chunkIndex = Math.floor(offset / this.chunkSize);
      let start = chunkIndex * this.chunkSize;
      let buffer = this._cache.get(chunkIndex);
      if (buffer) {
        this._cache.delete(chunkIndex);
        this._cache.set(chunkIndex, buffer);
      } else {
        const read =
          this._inFlight.get(chunkIndex) ??
          this._fetchChunks(chunkIndex, endChunk);
        start = read.byteStart;
        buffer = await read.buffer;
      }
      const length = Math.min(
        byteEnd - offset,
        buffer.byteLength - (offset - start),
      );
      result.set(
        new Uint8Array(buffer, offset - start, length),
        offset - byteStart,
      );
      offset += length;
    }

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

  /** @private */
  _fetchChunks(firstChunk: number, endChunk: number): ChunkRead {
    const limit = Math.min(endChunk + 1, firstChunk + MAX_CACHED_CHUNKS);
    let nextChunk = firstChunk + 1;
    while (
      nextChunk < limit &&
      !this._cache.has(nextChunk) &&
      !this._inFlight.has(nextChunk)
    ) {
      nextChunk++;
    }

    const byteStart = firstChunk * this.chunkSize;
    const byteEnd = Math.min(nextChunk * this.chunkSize, this.totalByteLength);
    const release = () => {
      for (let i = firstChunk; i < nextChunk; i++) {
        if (this._inFlight.get(i) === read) this._inFlight.delete(i);
      }
    };
    const read: ChunkRead = {
      byteStart,
      buffer: Promise.resolve()
        .then(() => this.fetcher(byteStart, byteEnd))
        .then((buffer) => {
          if (buffer.byteLength !== byteEnd - byteStart) {
            throw new RangeError('Fetcher returned an incorrect byte length');
          }
          for (let i = firstChunk; i < nextChunk; i++) {
            if (this._inFlight.get(i) !== read) continue;
            const offset = (i - firstChunk) * this.chunkSize;
            // Copy each chunk so eviction can release its bytes independently.
            this._cache.set(i, buffer.slice(offset, offset + this.chunkSize));
            if (this._cache.size > MAX_CACHED_CHUNKS) {
              this._cache.delete(this._cache.keys().next().value as number);
            }
          }
          return buffer;
        })
        .then(
          (buffer) => {
            release();
            return buffer;
          },
          (err) => {
            release();
            throw err;
          },
        ),
    };
    for (let i = firstChunk; i < nextChunk; i++) {
      this._inFlight.set(i, read);
    }
    return read;
  }
}

export { ChunkedDataView };
