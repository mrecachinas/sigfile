import { ChunkedDataView } from '../src/chunked-dataview';

describe('ChunkedDataView', () => {
  // Helper: create a fetcher backed by an ArrayBuffer
  function bufferFetcher(sourceBuf: ArrayBuffer) {
    return (start: number, end: number) => {
      return Promise.resolve(sourceBuf.slice(start, end));
    };
  }

  function createTestBuffer(size: number) {
    const buf = new ArrayBuffer(size);
    const u8 = new Uint8Array(buf);
    for (let i = 0; i < size; i++) {
      u8[i] = i & 0xff;
    }
    return buf;
  }

  it('should report correct byteLength', () => {
    const cdv = new ChunkedDataView({
      fetcher: bufferFetcher(new ArrayBuffer(1000)),
      totalByteLength: 1000,
    });
    expect(cdv.byteLength).to.equal(1000);
  });

  it('should fetch a single-chunk range', async () => {
    const source = createTestBuffer(256);
    const cdv = new ChunkedDataView({
      fetcher: bufferFetcher(source),
      totalByteLength: 256,
      chunkSize: 256,
    });
    const result = await cdv.getRange(0, 10);
    const u8 = new Uint8Array(result);
    expect(u8.length).to.equal(10);
    expect(u8[0]).to.equal(0);
    expect(u8[9]).to.equal(9);
  });

  it('should fetch a multi-chunk range', async () => {
    const source = createTestBuffer(256);
    const cdv = new ChunkedDataView({
      fetcher: bufferFetcher(source),
      totalByteLength: 256,
      chunkSize: 64,
    });
    // This range spans chunks 0 and 1
    const result = await cdv.getRange(60, 70);
    const u8 = new Uint8Array(result);
    expect(u8.length).to.equal(10);
    expect(u8[0]).to.equal(60);
    expect(u8[9]).to.equal(69);
  });

  it('should cache chunks and reuse them', async () => {
    let fetchCount = 0;
    const source = createTestBuffer(256);
    const cdv = new ChunkedDataView({
      fetcher: (start, end) => {
        fetchCount++;
        return Promise.resolve(source.slice(start, end));
      },
      totalByteLength: 256,
      chunkSize: 64,
    });

    await cdv.getRange(0, 10);
    expect(fetchCount).to.equal(1);
    expect(cdv.cachedChunks).to.equal(1);

    // Same chunk — should not re-fetch
    await cdv.getRange(10, 20);
    expect(fetchCount).to.equal(1);
    expect(cdv.cachedChunks).to.equal(1);
  });

  // A view of `size` bytes in 16-byte chunks that records its fetches
  function recordingView(size: number) {
    const source = createTestBuffer(size);
    const calls: Array<[number, number]> = [];
    const view = new ChunkedDataView({
      fetcher: (start, end) => {
        calls.push([start, end]);
        return bufferFetcher(source)(start, end);
      },
      totalByteLength: size,
      chunkSize: 16,
    });
    return { source, calls, view };
  }

  it('evicts the least recently used chunk', async () => {
    const { source, calls, view } = recordingView(515);
    expect(await view.getRange(0, 256)).to.deep.equal(source.slice(0, 256));
    expect(view.cachedChunks).to.equal(16);

    await view.getRange(0, 1); // Refresh the oldest retained chunk.
    expect(await view.getRange(512, 515)).to.deep.equal(source.slice(512));
    await view.getRange(0, 1);
    await view.getRange(16, 17); // Evicted instead of the refreshed chunk.
    expect(calls).to.deep.equal([
      [0, 256],
      [512, 515],
      [16, 32],
    ]);
    expect(view.cachedChunks).to.equal(16);
  });

  it('fetches a range larger than the cache in one uncached read', async () => {
    const { source, calls, view } = recordingView(515);
    await view.getRange(0, 1);
    expect(await view.getRange(3, 500)).to.deep.equal(source.slice(3, 500));
    expect(calls.slice(1)).to.deep.equal([[3, 500]]);
    expect(view.cachedChunks).to.equal(1);
  });

  it('fetches an unaligned range the size of the cache in one read', async () => {
    const { source, calls, view } = recordingView(515);
    expect(await view.getRange(8, 264)).to.deep.equal(source.slice(8, 264));
    expect(calls).to.deep.equal([[0, 272]]);
    expect(view.cachedChunks).to.equal(16);
  });

  it('coalesces consecutive misses without refetching a cached chunk between them', async () => {
    const calls: Array<[number, number]> = [];
    const source = createTestBuffer(80);
    const cdv = new ChunkedDataView({
      fetcher: (start, end) => {
        calls.push([start, end]);
        return bufferFetcher(source)(start, end);
      },
      totalByteLength: source.byteLength,
      chunkSize: 16,
    });

    await cdv.getRange(32, 48);
    expect(await cdv.getRange(4, 77)).to.deep.equal(source.slice(4, 77));
    expect(calls).to.deep.equal([
      [32, 48],
      [0, 32],
      [48, 80],
    ]);
  });

  it('shares overlapping reads in flight and retries a failed batch', async () => {
    const calls: Array<[number, number]> = [];
    const source = createTestBuffer(64);
    const error = new Error('Read failed');
    const cdv = new ChunkedDataView({
      fetcher: (start, end) => {
        calls.push([start, end]);
        return calls.length === 1
          ? Promise.reject(error)
          : bufferFetcher(source)(start, end);
      },
      totalByteLength: source.byteLength,
      chunkSize: 16,
    });

    const readBoth = () => [cdv.getRange(2, 43), cdv.getRange(17, 54)];
    const failures = await Promise.allSettled(readBoth());
    expect(failures).to.deep.equal([
      { status: 'rejected', reason: error },
      { status: 'rejected', reason: error },
    ]);
    // The second call's own miss, [48, 64), starts without waiting
    expect(calls).to.deep.equal([
      [0, 48],
      [48, 64],
    ]);
    expect(cdv.cachedChunks).to.equal(1);

    expect(await Promise.all(readBoth())).to.deep.equal([
      source.slice(2, 43),
      source.slice(17, 54),
    ]);
    expect(calls.slice(2)).to.deep.equal([[0, 48]]);
  });

  it('cancels a shared fetch only once every caller has aborted', async () => {
    const source = createTestBuffer(16);
    const fetches: Array<{ signal: AbortSignal; finish: () => void }> = [];
    const cdv = new ChunkedDataView({
      fetcher: (_start, _end, signal) =>
        new Promise((resolve, reject) => {
          fetches.push({ signal, finish: () => resolve(source.slice()) });
          signal.addEventListener('abort', () => reject(signal.reason));
        }),
      totalByteLength: 16,
      chunkSize: 16,
    });
    const read = () => {
      const controller = new AbortController();
      return { controller, result: cdv.getRange(0, 16, [controller.signal]) };
    };
    const aborted = { name: 'AbortError' };

    const [a, b] = [read(), read()];
    a.controller.abort();
    await expect(a.result).rejects.toMatchObject(aborted);
    expect(fetches).to.have.length(1);
    expect(fetches[0]!.signal.aborted).to.be.false;
    b.controller.abort();
    await expect(b.result).rejects.toMatchObject(aborted);
    expect(fetches[0]!.signal.aborted).to.be.true;

    // A later read starts over instead of joining the cancelled fetch
    const c = read();
    await Promise.resolve();
    expect(fetches).to.have.length(2);
    fetches[1]!.finish();
    expect(await c.result).to.deep.equal(source);
  });

  it('retries after the fetcher returns the wrong byte length', async () => {
    const source = createTestBuffer(32);
    let calls = 0;
    const cdv = new ChunkedDataView({
      fetcher: (start, end) => {
        calls++;
        return Promise.resolve(
          source.slice(start, calls === 1 ? end - 1 : end),
        );
      },
      totalByteLength: source.byteLength,
      chunkSize: 16,
    });

    await expect(cdv.getRange(0, 8)).rejects.toThrow(RangeError);
    expect(cdv.cachedChunks).to.equal(0);
    expect(await cdv.getRange(0, 8)).to.deep.equal(source.slice(0, 8));
    expect(calls).to.equal(2);
  });

  it('does not repopulate the cache from a read that was pending when cleared', async () => {
    let completeRead: (buf: ArrayBuffer) => void = () => {};
    const cdv = new ChunkedDataView({
      fetcher: () =>
        new Promise((resolve) => {
          completeRead = resolve;
        }),
      totalByteLength: 16,
      chunkSize: 16,
    });

    const pending = cdv.getRange(0, 16);
    await Promise.resolve();
    cdv.clearCache();
    const source = createTestBuffer(16);
    completeRead(source);
    expect(await pending).to.deep.equal(source);
    expect(cdv.cachedChunks).to.equal(0);
  });

  it('should clear cache', async () => {
    const source = createTestBuffer(256);
    const cdv = new ChunkedDataView({
      fetcher: bufferFetcher(source),
      totalByteLength: 256,
      chunkSize: 64,
    });
    await cdv.getRange(0, 10);
    expect(cdv.cachedChunks).to.equal(1);
    cdv.clearCache();
    expect(cdv.cachedChunks).to.equal(0);
  });

  it('should return empty buffer for empty range', async () => {
    const cdv = new ChunkedDataView({
      fetcher: bufferFetcher(new ArrayBuffer(100)),
      totalByteLength: 100,
    });
    const result = await cdv.getRange(50, 50);
    expect(result.byteLength).to.equal(0);
  });

  it('should clamp range to totalByteLength', async () => {
    const source = createTestBuffer(100);
    const cdv = new ChunkedDataView({
      fetcher: bufferFetcher(source),
      totalByteLength: 100,
      chunkSize: 64,
    });
    const result = await cdv.getRange(90, 200);
    expect(new Uint8Array(result).length).to.equal(10);
  });

  it('should return typed array via getTypedRange', async () => {
    const source = new ArrayBuffer(40);
    const f32 = new Float32Array(source);
    for (let i = 0; i < f32.length; i++) {
      f32[i] = i * 1.5;
    }

    const cdv = new ChunkedDataView({
      fetcher: bufferFetcher(source),
      totalByteLength: 40,
      chunkSize: 64,
    });

    const result = await cdv.getTypedRange(Float32Array, 0, 5);
    expect(result.length).to.equal(5);
    expect(result[0]).to.equal(0);
    expect(result[1]).to.be.closeTo(1.5, 0.001);
    expect(result[4]).to.be.closeTo(6.0, 0.001);
  });

  it('should handle range spanning 3+ chunks', async () => {
    const source = createTestBuffer(256);
    const cdv = new ChunkedDataView({
      fetcher: bufferFetcher(source),
      totalByteLength: 256,
      chunkSize: 32,
    });
    // Spans chunks 1, 2, 3 (bytes 32-127)
    const result = await cdv.getRange(40, 110);
    const u8 = new Uint8Array(result);
    expect(u8.length).to.equal(70);
    expect(u8[0]).to.equal(40);
    expect(u8[69]).to.equal(109);
  });
});
