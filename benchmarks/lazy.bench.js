import { afterAll, bench, describe } from 'vitest';
import { ChunkedDataView } from '../src/chunked-dataview';

// Simulated round-trip time per fetcher call, like one HTTP Range request
const RTT_MS = 2;
const MiB = 1 << 20;
const source = new Uint8Array(64 * MiB);
for (let i = 0; i < source.length; i += 4096) source[i] = i & 0xff;

const stats = {};

function makeView(name, totalByteLength) {
  const s = stats[name] || (stats[name] = { runs: 0, fetches: 0, bytes: 0 });
  s.runs++;
  const view = new ChunkedDataView({
    totalByteLength,
    fetcher: async (start, end) => {
      s.fetches++;
      s.bytes += end - start;
      await new Promise((resolve) => setTimeout(resolve, RTT_MS));
      return source.buffer.slice(start, end);
    },
  });
  s.view = view;
  return view;
}

function cachedBytes(view) {
  let total = 0;
  for (const chunk of view._cache.values()) total += chunk.byteLength;
  return total;
}

afterAll(() => {
  for (const [name, s] of Object.entries(stats)) {
    const retained = (cachedBytes(s.view) / MiB).toFixed(2);
    console.log(
      `${name}: ${(s.fetches / s.runs).toFixed(1)} fetches/run, ` +
        `${(s.bytes / s.runs / MiB).toFixed(2)} MiB fetched/run, ` +
        `${retained} MiB cached after last run`,
    );
  }
});

const opts = { iterations: 10, warmupIterations: 1 };

describe(`ChunkedDataView, ${RTT_MS} ms simulated RTT, 64 KiB chunks`, () => {
  bench(
    'one 4 MiB getRange',
    async () => {
      const view = makeView('one 4 MiB getRange', 4 * MiB);
      await view.getRange(0, 4 * MiB);
    },
    opts,
  );

  bench(
    'one 64 MiB getRange',
    async () => {
      const view = makeView('one 64 MiB getRange', 64 * MiB);
      await view.getRange(0, 64 * MiB);
    },
    { iterations: 3, warmupIterations: 0 },
  );

  bench(
    '8 concurrent getRange of the same 1 MiB',
    async () => {
      const view = makeView('8 concurrent 1 MiB', 4 * MiB);
      await Promise.all(Array.from({ length: 8 }, () => view.getRange(0, MiB)));
    },
    opts,
  );

  bench(
    'sequential 1 MiB reads across 64 MiB',
    async () => {
      const view = makeView('64 x 1 MiB sequential', 64 * MiB);
      for (let o = 0; o < 64 * MiB; o += MiB) {
        await view.getRange(o, o + MiB);
      }
    },
    { iterations: 3, warmupIterations: 0 },
  );
});
