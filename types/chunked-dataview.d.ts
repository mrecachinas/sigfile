export declare class ChunkedDataView {
  constructor(options: {
    fetcher: (
      byteStart: number,
      byteEnd: number,
      signal: AbortSignal,
    ) => Promise<ArrayBuffer>;
    totalByteLength: number;
    chunkSize?: number;
  });

  readonly byteLength: number;
  /** Number of retained chunks (at most 16). */
  readonly cachedChunks: number;

  getRange(
    byteStart: number,
    byteEnd: number,
    signals?: AbortSignal[],
  ): Promise<ArrayBuffer>;
  getTypedRange<T extends ArrayBufferView>(
    TypedArrayClass: new (buf: ArrayBuffer) => T,
    elementStart: number,
    elementEnd: number,
  ): Promise<T>;
  /** Discard cached chunks without cancelling outstanding fetches or retaining their results. */
  clearCache(): void;
}
