const MAX_CACHED_CHUNKS = 16;

/**
 * ChunkedDataView provides lazy, range-based access to large file data
 * without loading the entire file into memory.
 *
 * Instead of holding all data in a single ArrayBuffer, it uses a
 * fetcher function to load data on demand and retains up to 16 chunks
 * (1 MiB at the default chunk size) in least-recently-used order.
 */
class ChunkedDataView {
  /**
   * @param {object} options
   * @param {function(number, number): Promise<ArrayBuffer>} options.fetcher -
   *   Async function that fetches a byte range: fetcher(byteStart, byteEnd)
   *   Returns an ArrayBuffer for the requested range.
   * @param {number} options.totalByteLength - Total size of the data in bytes
   * @param {number} [options.chunkSize=65536] - Size of each cached chunk in bytes (default 64KB)
   */
  constructor({ fetcher, totalByteLength, chunkSize = 65536 }) {
    this.fetcher = fetcher;
    this.totalByteLength = totalByteLength;
    this.chunkSize = chunkSize;
    /** @type {Map<number, ArrayBuffer>} */
    this._cache = new Map();
    /** @type {Map<number, { byteStart: number, buffer: Promise<ArrayBuffer> }>} */
    this._inFlight = new Map();
  }

  /**
   * Total byte length of the data
   * @returns {number}
   */
  get byteLength() {
    return this.totalByteLength;
  }

  /**
   * Fetch a range of bytes as an ArrayBuffer.
   *
   * @param {number} byteStart - Start byte offset (inclusive)
   * @param {number} byteEnd - End byte offset (exclusive)
   * @returns {Promise<ArrayBuffer>} The requested data
   */
  async getRange(byteStart, byteEnd) {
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
   * @template {Int8ArrayConstructor|Uint8ArrayConstructor|Int16ArrayConstructor|Uint16ArrayConstructor|Int32ArrayConstructor|Uint32ArrayConstructor|Float32ArrayConstructor|Float64ArrayConstructor} T
   * @param {T} TypedArrayClass - The TypedArray constructor to use
   * @param {number} elementStart - Start element index (inclusive)
   * @param {number} elementEnd - End element index (exclusive)
   * @returns {Promise<InstanceType<T>>} The requested data as a typed array
   */
  async getTypedRange(TypedArrayClass, elementStart, elementEnd) {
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
  clearCache() {
    this._cache.clear();
    this._inFlight.clear();
  }

  /**
   * Get the number of cached chunks.
   * @returns {number}
   */
  get cachedChunks() {
    return this._cache.size;
  }

  /**
   * @private
   * @param {number} firstChunk
   * @param {number} endChunk
   * @returns {{ byteStart: number, buffer: Promise<ArrayBuffer> }}
   */
  _fetchChunks(firstChunk, endChunk) {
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
    const read = {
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
              this._cache.delete(this._cache.keys().next().value);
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
