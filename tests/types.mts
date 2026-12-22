// Type-level tests for types/*.d.ts, resolved through package.json "exports".
// Checked by `npm run typecheck`; never executed.
import { bluefile, matfile, version } from "sigfile";
import { BlueFileReader, BlueHeader } from "sigfile/bluefile";
import { MatFileReader, MatHeader } from "sigfile/matfile";

const v: string = version;

const bfr: BlueFileReader = new bluefile.BlueFileReader({
  ext_header_type: "list",
});
const xhr: XMLHttpRequest = bfr.read_http("x.tmp", (hdr, err) => {
  if (hdr === null) {
    const e: unknown = err;
    return;
  }
  const h: BlueHeader = hdr;
  const size: number = h.size;
  // @ts-expect-error dview is undefined after readheader()
  const len: number = h.dview.length;
});
xhr.abort();

const samples = new BlueHeader(null).dview;
if (samples && "getBit" in samples) {
  const bit: 0 | 1 | undefined = samples.getBit(0);
  const indexedBit: 0 | 1 | undefined = samples[0];
  // @ts-expect-error packed bit reads can be out of bounds
  const requiredBit: 0 | 1 = samples[0];
}

const mfr: MatFileReader = new matfile.MatFileReader();
mfr.read(new Blob([]), (hdr) => {
  if (hdr) {
    const m: MatHeader = hdr;
    const data: Uint32Array | Float64Array | Int8Array =
      m.dview as Float64Array;
    const n: number = m.size;
    // @ts-expect-error dview is undefined after readheader()
    const first: number = m.dview[0];
    const shape: number[] = m.dims;
    const name: string = m.arrayName;
    if (m.complex) {
      // @ts-expect-error dviewImag is only present for complex arrays
      const imag: Float64Array = m.dviewImag;
    }
  }
});

// SigPlot plots in-memory data with new BlueHeader(null) + setData(data)
const mem = new BlueHeader(null);
mem.format = "SF";
mem.setData(new Float32Array([1, 2, 3]));
mem.setData([1, 2, 3]);
mem.setData([new Float32Array(2), new Float32Array(2)]);
mem.setData([
  [1, 2],
  [3, 4],
]);
mem.setData(new ArrayBuffer(8));
mem.setData(new ArrayBuffer(16), 0, 8, true);
const ext: [number, number] | null = mem.pendingExtHeaderRange();
// @ts-expect-error setData doesn't accept strings
mem.setData("abc");

async function lazy(file: File) {
  const hdr = await bfr.read(file, null, { lazy: true });
  const slice = await hdr.getDataSlice(0, 10, {
    signal: new AbortController().signal,
  });
  const n: number = slice.length;
  if ("getBit" in slice) {
    const bit: 0 | 1 | undefined = slice.getBit(0);
  }
  // @ts-expect-error lazy headers have no dview
  const len: number = hdr.dview.length;
  hdr.clearCache();
  const remote = await bfr.read_http("x.tmp", undefined, {
    lazy: true,
    signal: new AbortController().signal,
  });
  const range: [number, number] | null = remote.pendingExtHeaderRange();
  // @ts-expect-error lazy reads don't take a callback
  bfr.read(file, () => {}, { lazy: true });
  // @ts-expect-error only BlueFileReader supports lazy reads
  mfr.read(file, null, { lazy: true });
  // @ts-expect-error only BlueFileReader supports lazy reads
  mfr.read_http("x.mat", null, { lazy: true });
}

// @ts-expect-error unknown ext_header_type
new BlueHeader(null, { ext_header_type: "xml" });
