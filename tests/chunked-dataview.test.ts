import { ChunkedDataView } from '../src/chunked-dataview';

describe('ChunkedDataView', () => {
  // Helper: create a fetcher backed by an ArrayBuffer
  function bufferFetcher(sourceBuf) {
    return (start, end) => {
      return Promise.resolve(sourceBuf.slice(start, end));
    };
  }

  function createTestBuffer(size) {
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

  it('bounds retained bytes and evicts the least recently used chunk', async () => {
    const calls = [];
    const source = createTestBuffer(515);
    const cdv = new ChunkedDataView({
      fetcher: (start, end) => {
        calls.push([start, end]);
        return bufferFetcher(source)(start, end);
      },
      totalByteLength: source.byteLength,
      chunkSize: 16,
    });

    expect(await cdv.getRange(0, 512)).to.deep.equal(source.slice(0, 512));
    expect(calls).to.deep.equal([
      [0, 256],
      [256, 512],
    ]);
    expect(cdv.cachedChunks).to.equal(16);
    expect(
      [...cdv._cache.values()].reduce(
        (bytes, chunk) => bytes + chunk.byteLength,
        0,
      ),
    ).to.equal(256);

    await cdv.getRange(256, 257); // Refresh the oldest retained chunk.
    expect(await cdv.getRange(512, 515)).to.deep.equal(source.slice(512));
    await cdv.getRange(256, 257);
    await cdv.getRange(272, 273); // Evicted instead of the refreshed chunk.
    expect(calls.slice(2)).to.deep.equal([
      [512, 515],
      [272, 288],
    ]);
    expect(cdv.cachedChunks).to.equal(16);
  });

  it('coalesces consecutive misses without refetching a cached chunk between them', async () => {
    const calls = [];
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
    const calls = [];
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
    expect(calls).to.deep.equal([[0, 48]]);
    expect(cdv.cachedChunks).to.equal(0);

    expect(await Promise.all(readBoth())).to.deep.equal([
      source.slice(2, 43),
      source.slice(17, 54),
    ]);
    expect(calls).to.deep.equal([
      [0, 48],
      [0, 48],
      [48, 64],
    ]);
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
