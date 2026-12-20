import { readFile } from 'fs/promises';
import { createServer } from 'node:http';
import { BaseFileReader } from '../src/basefilereader';
import { BlueFileReader } from '../src/bluefile';

const DATA_DIR = './tests/dat';

// Helper to create a Blob-like object from a Node.js Buffer
function bufferToBlob(buffer, name) {
  const arrayBuffer = buffer.buffer.slice(
    buffer.byteOffset,
    buffer.byteOffset + buffer.byteLength,
  );
  return {
    name,
    size: buffer.byteLength,
    slice(start, end) {
      const sliced = buffer.subarray(start, end);
      return {
        arrayBuffer() {
          return Promise.resolve(
            sliced.buffer.slice(
              sliced.byteOffset,
              sliced.byteOffset + sliced.byteLength,
            ),
          );
        },
      };
    },
    arrayBuffer() {
      return Promise.resolve(arrayBuffer);
    },
  };
}

describe('BaseFileReader.read with { lazy: true }', () => {
  it('should parse header without loading full file', async () => {
    const data = await readFile(`${DATA_DIR}/sin.tmp`);
    const blob = bufferToBlob(data, 'sin.tmp');
    const reader = new BlueFileReader();

    const hdr = await reader.read(blob, null, { lazy: true });
    expect(hdr.type).to.equal(1000);
    expect(hdr.format).to.equal('SD');
    expect(hdr.file_name).to.equal('sin.tmp');
    expect(typeof hdr.getDataSlice).to.equal('function');
    expect(typeof hdr.clearCache).to.equal('function');
  });

  it('should lazily fetch data slices', async () => {
    const data = await readFile(`${DATA_DIR}/sin.tmp`);
    const blob = bufferToBlob(data, 'sin.tmp');
    const reader = new BlueFileReader();

    const hdr = await reader.read(blob, null, { lazy: true });
    const slice = await hdr.getDataSlice(0, 10);

    expect(slice.length).to.equal(10);
    expect(slice instanceof Float64Array).to.be.true;
  });

  it('should support AbortSignal', async () => {
    const data = await readFile(`${DATA_DIR}/sin.tmp`);
    const blob = bufferToBlob(data, 'sin.tmp');
    const reader = new BlueFileReader();

    const controller = new AbortController();
    controller.abort();

    await expect(
      reader.read(blob, null, { lazy: true, signal: controller.signal }),
    ).rejects.toMatchObject({ name: 'AbortError' });
  });

  it.each([0, 512])(
    'rejects promptly when aborted during a local read at byte %i',
    async (delayedStart) => {
      const data = await readFile(`${DATA_DIR}/sin.tmp`);
      const blob = bufferToBlob(data, 'sin.tmp');
      const slice = blob.slice.bind(blob);
      let release;
      let notifyStarted;
      const started = new Promise((resolve) => {
        notifyStarted = resolve;
      });
      blob.slice = (start, end) => {
        if (start !== delayedStart) return slice(start, end);
        return {
          arrayBuffer: () => {
            notifyStarted();
            return new Promise((resolve) => {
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
      release(await slice(delayedStart, delayedStart + 512).arrayBuffer());
      if (hdr) expect(hdr._chunkedView.cachedChunks).to.equal(0);
    },
  );

  it('rejects a cached read if aborted before it resolves', async () => {
    const data = await readFile(`${DATA_DIR}/sin.tmp`);
    const controller = new AbortController();
    const hdr = await new BlueFileReader().read(
      bufferToBlob(data, 'sin.tmp'),
      null,
      {
        lazy: true,
        signal: controller.signal,
      },
    );
    await hdr.getDataSlice(0, 10);

    const pending = hdr.getDataSlice(0, 10);
    controller.abort();
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
    await expect(hdr.getDataSlice(0, 10)).rejects.toMatchObject({
      name: 'AbortError',
    });
  });

  it('should clear cache', async () => {
    const data = await readFile(`${DATA_DIR}/sin.tmp`);
    const blob = bufferToBlob(data, 'sin.tmp');
    const reader = new BlueFileReader();

    const hdr = await reader.read(blob, null, { lazy: true });
    await hdr.getDataSlice(0, 10);
    expect(hdr._chunkedView.cachedChunks).to.be.greaterThan(0);
    hdr.clearCache();
    expect(hdr._chunkedView.cachedChunks).to.equal(0);
  });

  it('should still work in non-lazy mode with callback', async () => {
    const data = await readFile(`${DATA_DIR}/sin.tmp`);
    const blob = bufferToBlob(data, 'sin.tmp');
    const reader = new BlueFileReader();

    const hdr = await new Promise((resolve) => {
      reader.read(blob, resolve);
    });
    expect(hdr.type).to.equal(1000);
    expect(hdr.dview).to.not.be.undefined;
    expect(hdr.dview.length).to.be.greaterThan(0);
  });
});

describe('BaseFileReader.read_http with { lazy: true }', () => {
  const source = Buffer.alloc(524);
  new Float32Array(source.buffer, source.byteOffset + 512, 3).set([1, 2, 3]);

  class TestHeader {
    constructor(buffer) {
      this.headerByteLength = buffer.byteLength;
      this.data_start = 512;
      this.data_size = source.byteLength - 512;
    }
  }

  async function withServer(respond, run) {
    const server = createServer((req, res) => {
      res.setHeader('Connection', 'close');
      respond(req.headers.range, res);
    });
    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', resolve);
    });
    try {
      await run(`http://127.0.0.1:${server.address().port}/sample`);
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  }

  function sendHeader(res) {
    res.writeHead(206, { 'Content-Range': 'bytes 0-511/524' });
    res.end(source.subarray(0, 512));
  }

  it('validates the header and final data range and returns the requested samples', async () => {
    const calls = [];
    await withServer(
      (range, res) => {
        calls.push(range);
        if (range === 'bytes=0-511') return sendHeader(res);
        res.writeHead(206, { 'Content-Range': 'bytes 512-523/524' });
        res.end(source.subarray(512));
      },
      async (url) => {
        const hdr = await new BaseFileReader(TestHeader).read_http(url, null, {
          lazy: true,
        });
        expect(hdr.headerByteLength).to.equal(512);
        expect(await hdr.getDataSlice(1, 3)).to.deep.equal(
          new Float32Array([2, 3]),
        );
        expect(await hdr.getDataSlice(0, 3)).to.deep.equal(
          new Float32Array([1, 2, 3]),
        );
      },
    );
    expect(calls).to.deep.equal(['bytes=0-511', 'bytes=512-523']);
  });

  it('accepts a header range shortened at the reported EOF', async () => {
    await withServer(
      (_, res) => {
        res.writeHead(206, { 'Content-Range': 'bytes 0-63/64' });
        res.end(source.subarray(0, 64));
      },
      async (url) => {
        const hdr = await new BaseFileReader(TestHeader).read_http(url, null, {
          lazy: true,
        });
        expect(hdr.headerByteLength).to.equal(64);
      },
    );
  });

  it('rejects a server that ignores Range but leaves the eager request working', async () => {
    await withServer(
      (_, res) => res.end(source),
      async (url) => {
        const reader = new BaseFileReader(TestHeader);
        await expect(
          reader.read_http(url, null, { lazy: true }),
        ).rejects.toThrow('expected 206, got 200');
        const hdr = await new Promise((resolve) =>
          reader.read_http(url, resolve),
        );
        expect(hdr.headerByteLength).to.equal(source.byteLength);
      },
    );
  });

  it.each([
    [200, null, 12, 'expected 206, got 200'],
    [206, null, 12, 'Invalid Content-Range'],
    [206, 'bytes 511-522/524', 12, 'Invalid Content-Range'],
    [206, 'bytes 512-522/524', 11, 'Invalid Content-Range'],
    [206, 'bytes 512-523/524', 11, 'byte length'],
  ])(
    'rejects and does not cache an invalid data response (%i, %s, %i bytes)',
    async (status, range, length, error) => {
      await withServer(
        (requestRange, res) => {
          if (requestRange === 'bytes=0-511') return sendHeader(res);
          res.writeHead(status, range ? { 'Content-Range': range } : {});
          res.end(source.subarray(512, 512 + length));
        },
        async (url) => {
          const hdr = await new BaseFileReader(TestHeader).read_http(
            url,
            null,
            { lazy: true },
          );
          await expect(hdr.getDataSlice(0, 3)).rejects.toThrow(error);
          expect(hdr._chunkedView.cachedChunks).to.equal(0);
        },
      );
    },
  );

  it('rejects callbacks instead of silently ignoring them in either lazy overload', async () => {
    const reader = new BaseFileReader(TestHeader);
    const callback = () => {};
    await expect(reader.read(null, callback, { lazy: true })).rejects.toThrow(
      TypeError,
    );
    await expect(
      reader.read_http('', callback, { lazy: true }),
    ).rejects.toThrow(TypeError);
  });
});
