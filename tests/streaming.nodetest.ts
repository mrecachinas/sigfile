import { createServer, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { BlueFileReader, BlueHeader } from '../src/bluefile';
import { MatFileReader } from '../src/matfile';
import { readArrayBuffer, valuesOf } from './helpers';

// A Blob over `buf` that records each [start, end) it reads.
function countingBlob(buf: ArrayBuffer, name: string) {
  const blob = new Blob([buf]);
  const reads: Array<[number, number]> = [];
  const counting = {
    name,
    size: buf.byteLength,
    reads,
    slice(start: number, end: number) {
      const part = blob.slice(start, end);
      return {
        arrayBuffer: () => {
          reads.push([start, Math.min(end, buf.byteLength)]);
          return part.arrayBuffer();
        },
      };
    },
  };
  return counting as typeof counting & File;
}

async function fixture(name: string) {
  const buf = await readArrayBuffer(name);
  return { buf, eager: new BlueHeader(buf), blob: countingBlob(buf, name) };
}

// Serves `buf` with Range support; `respond` can override responses.
async function withServer(
  buf: ArrayBuffer,
  run: (url: string, ranges: Array<string | undefined>) => Promise<void>,
  respond?: (
    range: string | undefined,
    res: ServerResponse,
  ) => boolean | undefined,
): Promise<void> {
  const ranges: Array<string | undefined> = [];
  const server = createServer((req, res) => {
    res.setHeader('Connection', 'close');
    ranges.push(req.headers.range);
    if (respond && respond(req.headers.range, res) !== undefined) return;
    const m = /^bytes=(\d+)-(\d+)$/.exec(req.headers.range || '');
    if (!m) {
      res.end(Buffer.from(buf));
      return;
    }
    const start = Number(m[1]);
    const last = Math.min(Number(m[2]), buf.byteLength - 1);
    res.writeHead(206, {
      'Content-Range': `bytes ${start}-${last}/${buf.byteLength}`,
    });
    res.end(Buffer.from(buf.slice(start, last + 1)));
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  try {
    await run(
      `http://127.0.0.1:${(server.address() as AddressInfo).port}/dat/file.tmp`,
      ranges,
    );
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

// Byte-swap each `size`-byte scalar of the data, and mark the data big-endian.
function toBigEndianData(buf: ArrayBuffer, size: number) {
  const out = buf.slice(0);
  const hdr = new BlueHeader(buf);
  new Uint8Array(out).set([73, 69, 69, 69], 8); // datarep 'IEEE'
  const u8 = new Uint8Array(out, hdr.data_start, hdr.data_size);
  for (let i = 0; i < u8.length; i += size) {
    u8.subarray(i, i + size).reverse();
  }
  return out;
}

describe('BlueFileReader.read with { lazy: true }', () => {
  it('reads only the header and fetches data slices on demand', async () => {
    const { eager, blob } = await fixture('sin.tmp');
    const hdr = await new BlueFileReader().read(blob, null, { lazy: true });
    expect(hdr.type).to.equal(1000);
    expect(hdr.format).to.equal('SD');
    expect(hdr.file).to.equal(blob);
    expect(hdr.file_name).to.equal('sin.tmp');
    expect(hdr.size).to.equal(eager.size);
    expect(hdr.dview).to.be.undefined;
    expect(blob.reads).to.deep.equal([[0, 512]]);

    const slice = await hdr.getDataSlice(10, 20);
    expect(slice).to.be.instanceOf(Float64Array);
    expect(Array.from(slice)).to.deep.equal(
      Array.from(eager.dview!.subarray(10, 20)),
    );
    expect(blob.reads).to.deep.equal([
      [0, 512],
      [512, 512 + 32768],
    ]);
  });

  it('fetches an extended header stored after the data separately (penny.prm)', async () => {
    const { eager, blob } = await fixture('penny.prm');
    const hdr = await new BlueFileReader().read(blob, null, { lazy: true });
    expect(hdr.ext_header).to.deep.equal(eager.ext_header);
    expect(Object.keys(hdr.ext_header!)).to.have.length(4);
    expect(hdr.pendingExtHeaderRange()).to.be.null;
    // The header, then exactly [ext_start * 512, + ext_size); no data
    expect(blob.reads).to.deep.equal([
      [0, 512],
      [257 * 512, 257 * 512 + 320],
    ]);
  });

  it('addresses type-2000 data by frame (bpe bytes)', async () => {
    const { eager, blob } = await fixture('penny.prm');
    const hdr = await new BlueFileReader().read(blob, null, { lazy: true });
    expect(hdr.subsize).to.equal(128);
    expect(hdr.bpe).to.equal(1024);
    expect(hdr.size).to.equal(128);

    const frames = await hdr.getDataSlice(2, 4);
    expect(frames).to.be.instanceOf(Float64Array);
    expect(frames.length).to.equal(2 * 128);
    expect(Array.from(frames)).to.deep.equal(
      Array.from(eager.dview!.subarray(2 * 128, 4 * 128)),
    );
    // Past the end is clamped to whole frames
    expect((await hdr.getDataSlice(127, 1000)).length).to.equal(128);
  });

  it.each([
    'keyword_test_file.tmp',
    'lots_of_keywords.tmp',
  ])('parses keywords and keeps data_size 0 (%s)', async (name) => {
    const { eager, blob } = await fixture(name);
    const hdr = await new BlueFileReader({ ext_header_type: 'list' }).read(
      blob,
      null,
      { lazy: true },
    );
    const list = new BlueHeader(await readArrayBuffer(name), {
      ext_header_type: 'list',
    }).ext_header;
    expect(hdr.ext_header).to.deep.equal(list);
    expect(list).to.have.length(Object.keys(eager.ext_header!).length);
    expect(hdr.data_size).to.equal(0);
    expect(hdr.size).to.equal(0);
    expect(blob.reads).to.deep.equal([
      [0, 512],
      [512, 512 + eager.ext_size],
    ]);

    expect((await hdr.getDataSlice(0, 10)).length).to.equal(0);
    expect(blob.reads).to.have.length(2);
  });

  it('extracts packed bits at unaligned element boundaries (scalarpacked)', async () => {
    const { buf, blob } = await fixture('scalarpacked.tmp');
    // Expected bits come straight from the data bytes, MSB first
    const data = new Uint8Array(buf, 512, 128);
    const bitAt = (i: number) => (data[i >> 3]! >> (7 - (i & 7))) & 1;
    const hdr = await new BlueFileReader().read(blob, null, { lazy: true });
    expect(hdr.format).to.equal('SP');
    expect(hdr.size).to.equal(128 * 8);

    const expected = (start: number, end: number) =>
      Array.from({ length: end - start }, (_, i) => bitAt(start + i));
    const cases: Array<[number, number]> = [
      [0, 16],
      [3, 21],
      [8, 13],
      [5, 7],
      [1015, 1024],
    ];
    for (const [start, end] of cases) {
      const slice = await hdr.getDataSlice(start, end);
      expect(slice.length).to.equal(end - start);
      expect(valuesOf(slice)).to.deep.equal(expected(start, end));
    }
    // The data has both values, so the comparisons above are meaningful
    expect(new Set(expected(0, 1024)).size).to.equal(2);
  });

  it.each([
    ['sin.tmp', 8],
    ['ramp.tmp', 2],
    ['pulse_cx.tmp', 4],
  ])('converts big-endian data to host order (%s)', async (name, scalarSize) => {
    const buf = await readArrayBuffer(name);
    const eager = new BlueHeader(buf);
    const be = toBigEndianData(buf, scalarSize);
    const hdr = await new BlueFileReader().read(countingBlob(be, name), null, {
      lazy: true,
    });
    expect(hdr.littleEndianData).to.be.false;
    const end = Math.min(hdr.size, 50);
    const slice = await hdr.getDataSlice(1, end);
    expect(slice.constructor).to.equal(eager.dview!.constructor);
    expect(Array.from(slice)).to.deep.equal(
      Array.from(eager.dview!.subarray(hdr.spa, end * hdr.spa)),
    );
  });

  it('rejects invalid element ranges', async () => {
    const { blob } = await fixture('sin.tmp');
    const hdr = await new BlueFileReader().read(blob, null, { lazy: true });
    await expect(hdr.getDataSlice(-1, 2)).rejects.toThrow(RangeError);
    await expect(hdr.getDataSlice(4, 2)).rejects.toThrow(RangeError);
    await expect(hdr.getDataSlice(0.5, 2)).rejects.toThrow(RangeError);
  });

  it('does not read anything for an empty packed-bit slice', async () => {
    const { blob } = await fixture('scalarpacked.tmp');
    const hdr = await new BlueFileReader().read(blob, null, { lazy: true });
    const reads = blob.reads.length;
    expect((await hdr.getDataSlice(5, 5)).length).to.equal(0);
    expect(blob.reads).to.have.length(reads);
  });

  // sin.tmp with one header field changed
  async function patched(patch: (dv: DataView) => void) {
    const buf = await readArrayBuffer('sin.tmp');
    patch(new DataView(buf));
    return new BlueFileReader().read(new Blob([buf]), null, { lazy: true });
  }

  it.each([
    1001, 3000,
  ])('rejects slices of a type %i file, whose element size is unknown', async (type) => {
    const hdr = await patched((dv) => dv.setUint32(48, type, true));
    await expect(hdr.getDataSlice(0, 4)).rejects.toThrow(
      /type 1000 or 2000 .* not type/,
    );
  });

  it('rejects slices of data in an unknown representation', async () => {
    const hdr = await patched((dv) => dv.setUint32(8, 0x56415820)); // 'VAX '
    await expect(hdr.getDataSlice(0, 4)).rejects.toThrow(
      'Unsupported Bluefile data representation',
    );
  });

  it('rejects a file that ends before its data does', async () => {
    const buf = (await readArrayBuffer('sin.tmp')).slice(0, 1024);
    const expected = 'Truncated Bluefile: data ends at byte 33280';
    await expect(
      new BlueFileReader().read(new Blob([buf]), null, { lazy: true }),
    ).rejects.toThrow(expected);
    await withServer(buf, async (url) => {
      await expect(
        new BlueFileReader().read_http(url, null, { lazy: true }),
      ).rejects.toThrow(expected);
    });
  });

  it('rejects if aborted before opening', async () => {
    const { blob } = await fixture('sin.tmp');
    const controller = new AbortController();
    controller.abort();
    await expect(
      new BlueFileReader().read(blob, null, {
        lazy: true,
        signal: controller.signal,
      }),
    ).rejects.toMatchObject({ name: 'AbortError' });
    expect(blob.reads).to.deep.equal([]);
  });

  it.each([
    0, 512,
  ])('rejects promptly when aborted during a local read at byte %i', async (delayedStart) => {
    const { buf, blob } = await fixture('sin.tmp');
    // Only slice() and arrayBuffer() are used, so a partial Blob will do
    const target: { slice(start: number, end: number): unknown } = blob;
    const slice = blob.slice.bind(blob);
    let release: (buf: ArrayBuffer) => void = () => {};
    let notifyStarted: () => void = () => {};
    const started = new Promise<void>((resolve) => {
      notifyStarted = resolve;
    });
    target.slice = (start, end) => {
      if (start !== delayedStart) return slice(start, end);
      return {
        arrayBuffer: () => {
          notifyStarted();
          return new Promise<ArrayBuffer>((resolve) => {
            release = resolve;
          });
        },
      };
    };
    const controller = new AbortController();
    const open = new BlueFileReader().read(blob, null, {
      lazy: true,
      signal: controller.signal,
    });
    const hdr = delayedStart === 0 ? null : await open;
    const pending = hdr ? hdr.getDataSlice(0, 10) : open;
    await started;
    controller.abort();
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
    release(buf.slice(delayedStart, delayedStart + 32768));
    if (hdr) expect(hdr._chunkedView.cachedChunks).to.equal(0);
  });

  it('rejects cached reads after an abort', async () => {
    const { blob } = await fixture('sin.tmp');
    const controller = new AbortController();
    const hdr = await new BlueFileReader().read(blob, null, {
      lazy: true,
      signal: controller.signal,
    });
    await hdr.getDataSlice(0, 10);
    const pending = hdr.getDataSlice(0, 10);
    controller.abort();
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
    await expect(hdr.getDataSlice(0, 10)).rejects.toMatchObject({
      name: 'AbortError',
    });
  });

  it('clears the cache', async () => {
    const { blob } = await fixture('sin.tmp');
    const hdr = await new BlueFileReader().read(blob, null, { lazy: true });
    await hdr.getDataSlice(0, 10);
    expect(hdr._chunkedView.cachedChunks).to.be.greaterThan(0);
    hdr.clearCache();
    expect(hdr._chunkedView.cachedChunks).to.equal(0);
  });

  it('rejects a truncated extended header', async () => {
    const buf = (await readArrayBuffer('penny.prm')).slice(0, 257 * 512 + 100);
    await expect(
      new BlueFileReader().read(countingBlob(buf, 'p'), null, { lazy: true }),
    ).rejects.toThrow('Truncated Bluefile');
  });

  it('rejects callbacks in lazy mode', async () => {
    const reader = new BlueFileReader();
    await expect(
      // @ts-expect-error lazy reads don't take a callback
      reader.read(new Blob([]), () => {}, { lazy: true }),
    ).rejects.toThrow(TypeError);
    await expect(
      // @ts-expect-error lazy reads don't take a callback
      reader.read_http('', () => {}, { lazy: true }),
    ).rejects.toThrow(TypeError);
  });
});

describe('BlueFileReader.read_http with { lazy: true }', () => {
  it('reads the header and extended header with Range requests (penny.prm)', async () => {
    const buf = await readArrayBuffer('penny.prm');
    const eager = new BlueHeader(buf);
    await withServer(buf, async (url, ranges) => {
      const hdr = await new BlueFileReader().read_http(url, null, {
        lazy: true,
      });
      expect(hdr.file_name).to.equal('file.tmp');
      expect(hdr.ext_header).to.deep.equal(eager.ext_header);
      expect(ranges).to.deep.equal([
        'bytes=0-511',
        `bytes=${257 * 512}-${257 * 512 + 319}`,
      ]);

      const frame = await hdr.getDataSlice(5, 6);
      expect(Array.from(frame)).to.deep.equal(
        Array.from(eager.dview!.subarray(5 * 128, 6 * 128)),
      );
      expect(ranges).to.have.length(3);
      // Only the 64 KiB chunk holding frame 5
      expect(ranges[2]).to.equal('bytes=512-66047');
    });
  });

  it('accepts a header range shortened at the reported EOF', async () => {
    const buf = (await readArrayBuffer('keyword_test_file.tmp')).slice(0, 300);
    // Claim no extended header so the short header parses
    new DataView(buf).setInt32(28, 0, true);
    await withServer(buf, async (url) => {
      const hdr = await new BlueFileReader().read_http(url, null, {
        lazy: true,
      });
      expect(hdr.format).to.equal('SB');
    });
  });

  it('rejects a server that ignores Range', async () => {
    const buf = await readArrayBuffer('sin.tmp');
    await withServer(
      buf,
      async (url) => {
        await expect(
          new BlueFileReader().read_http(url, null, { lazy: true }),
        ).rejects.toThrow('expected 206, got 200');
      },
      (_, res) => {
        res.end(Buffer.from(buf));
        return true;
      },
    );
  });

  it.each([
    [200, null, 32768, 'expected 206, got 200'],
    [206, null, 32768, 'Invalid Content-Range'],
    [206, 'bytes 511-33278/33280', 32768, 'Invalid Content-Range'],
    [206, 'bytes 512-33278/33280', 32767, 'Invalid Content-Range'],
    [206, 'bytes 512-33279/33280', 32767, 'byte length'],
  ])('rejects and does not cache an invalid data response (%i, %s, %i bytes)', async (status, range, length, error) => {
    const buf = await readArrayBuffer('sin.tmp');
    await withServer(
      buf,
      async (url) => {
        const hdr = await new BlueFileReader().read_http(url, null, {
          lazy: true,
        });
        await expect(hdr.getDataSlice(0, 3)).rejects.toThrow(error);
        expect(hdr._chunkedView.cachedChunks).to.equal(0);
      },
      (requestRange, res) => {
        if (requestRange === 'bytes=0-511') return;
        res.writeHead(status, range ? { 'Content-Range': range } : {});
        res.end(Buffer.from(buf.slice(512, 512 + length)));
        return true;
      },
    );
  });
});

describe('BlueFileReader.read_http lazy reads of a changing file', () => {
  it.each([
    ['size', 'bytes 512-33279/40000', '"a"'],
    ['ETag', 'bytes 512-33279/33280', '"b"'],
  ])('rejects a data response whose %s changed', async (_, range, etag) => {
    const buf = await readArrayBuffer('sin.tmp');
    await withServer(
      buf,
      async (url) => {
        const hdr = await new BlueFileReader().read_http(url, null, {
          lazy: true,
        });
        await expect(hdr.getDataSlice(0, 3)).rejects.toThrow(
          'changed while it was being read',
        );
        expect(hdr._chunkedView.cachedChunks).to.equal(0);
      },
      (requestRange, res) => {
        res.setHeader('ETag', '"a"');
        if (requestRange === 'bytes=0-511') return;
        res.writeHead(206, { 'Content-Range': range, ETag: etag });
        res.end(Buffer.from(buf.slice(512)));
        return true;
      },
    );
  });
});

describe('BlueFileReader.read_http lazy read cancellation', () => {
  it('cancels one slice and its request, and leaves the header usable', async () => {
    const buf = await readArrayBuffer('sin.tmp');
    let stalled: (res: ServerResponse) => void = () => {};
    const requested = new Promise<ServerResponse>((resolve) => {
      stalled = resolve;
    });
    let first = true;
    await withServer(
      buf,
      async (url) => {
        const hdr = await new BlueFileReader().read_http(url, null, {
          lazy: true,
        });
        const controller = new AbortController();
        const slice = hdr.getDataSlice(0, 10, { signal: controller.signal });
        const res = await requested;
        const closed = new Promise((resolve) => res.on('close', resolve));
        controller.abort();
        await expect(slice).rejects.toMatchObject({ name: 'AbortError' });
        await closed;

        expect(Array.from(await hdr.getDataSlice(0, 10))).to.deep.equal(
          Array.from(new BlueHeader(buf).dview!.subarray(0, 10)),
        );
      },
      (requestRange, res) => {
        if (requestRange === 'bytes=0-511' || !first) return;
        first = false;
        stalled(res); // Never answered
        return true;
      },
    );
  });
});

describe('MatFileReader lazy reads', () => {
  it('rejects { lazy: true } without reading', async () => {
    const reader = new MatFileReader();
    const blob = countingBlob(await readArrayBuffer('sin.mat'), 'sin.mat');
    // @ts-expect-error only BlueFileReader supports lazy reads
    await expect(reader.read(blob, null, { lazy: true })).rejects.toThrow(
      'Lazy reads are only supported by BlueFileReader',
    );
    expect(blob.reads).to.deep.equal([]);
    await expect(
      // @ts-expect-error only BlueFileReader supports lazy reads
      reader.read_http('http://127.0.0.1:1/sin.mat', null, { lazy: true }),
    ).rejects.toThrow('Lazy reads are only supported by BlueFileReader');
  });
});
