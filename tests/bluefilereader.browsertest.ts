// @vitest-environment jsdom

import { pathToFileURL } from 'node:url';
import type { BlueHeader } from '../src/bluefile';
import { bluefile } from '../src/index';
import { DATA_DIR, onloadArgs, readArrayBuffer } from './helpers';

const BASE_URL = 'http://127.0.0.1:3000/tests/dat';

describe('bluefile.BlueFileReader', () => {
  beforeEach(() => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });
  it('should fail gracefully', async () => {
    const bfr = new bluefile.BlueFileReader();
    const [hdr] = await onloadArgs<BlueHeader>((onload) => {
      bfr.read_http('foo/bar/baz', onload);
    });
    expect(hdr).to.be.null;
  });
  it('should return the XMLHttpRequest', () => {
    const bfr = new bluefile.BlueFileReader();
    const xhr = bfr.read_http(`${BASE_URL}/sin.tmp`, () => {});
    expect(xhr).to.be.instanceOf(XMLHttpRequest);
    xhr.abort();
  });
  it('should pass HTTP errors to onload', async () => {
    const bfr = new bluefile.BlueFileReader();
    const [hdr, err] = await onloadArgs<BlueHeader>((onload) => {
      bfr.read_http(`${BASE_URL}/missing.tmp`, onload);
    });
    expect(hdr).to.be.null;
    expect(err.message).to.contain('HTTP 404');
  });
  it('should pass network errors to onload', async () => {
    const bfr = new bluefile.BlueFileReader();
    const [hdr, err] = await onloadArgs<BlueHeader>((onload) => {
      // Port 1 is reserved and nothing listens on it
      bfr.read_http('http://127.0.0.1:1/sin.tmp', onload);
    });
    expect(hdr).to.be.null;
    expect(err.message).to.contain('Network error');
  });
  it('should call onload once with an AbortError after abort', async () => {
    const bfr = new bluefile.BlueFileReader();
    const onload = vi.fn();
    bfr.read_http(`${BASE_URL}/sin.tmp`, onload).abort();
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(onload).toHaveBeenCalledTimes(1);
    const [hdr, err] = onload.mock.calls[0]!;
    expect(hdr).to.be.null;
    expect(err.name).to.equal('AbortError');
  });
  it('should call onload once with a TimeoutError after a timeout', async () => {
    vi.stubGlobal(
      'XMLHttpRequest',
      class {
        ontimeout?: () => void;
        open() {}
        send() {
          setTimeout(() => this.ontimeout!());
        }
      },
    );
    try {
      const [hdr, err] = await onloadArgs<BlueHeader>((onload) => {
        new bluefile.BlueFileReader().read_http(`${BASE_URL}/sin.tmp`, onload);
      });
      expect(hdr).to.be.null;
      expect(err.name).to.equal('TimeoutError');
    } finally {
      vi.unstubAllGlobals();
    }
  });
  it('should call onload once and report errors it throws', async () => {
    const onload = vi.fn(() => {
      throw new Error('boom');
    });
    const error = await new Promise<Error>((resolve) => {
      window.addEventListener(
        'error',
        (e) => {
          e.preventDefault();
          resolve(e.error);
        },
        { once: true },
      );
      new bluefile.BlueFileReader().read_http(`${BASE_URL}/sin.tmp`, onload);
    });
    expect(error.message).to.equal('boom');
    expect(onload).toHaveBeenCalledTimes(1);
  });
  it('should read file:// URLs', async () => {
    const url = pathToFileURL(`${DATA_DIR}/sin.tmp`).href;
    const [hdr] = await onloadArgs<BlueHeader>((onload) => {
      new bluefile.BlueFileReader().read_http(url, onload);
    });
    expect(hdr.file_name).to.equal('sin.tmp');
    expect(hdr.size).to.equal(4096);
  });
  it('should treat status 0 as success, as browsers do for file:// URLs', async () => {
    const response = await readArrayBuffer('sin.tmp');
    vi.stubGlobal(
      'XMLHttpRequest',
      class {
        status = 0;
        response = response;
        onload?: () => void;
        open() {}
        send() {
          setTimeout(() => this.onload!());
        }
      },
    );
    try {
      const [hdr] = await onloadArgs<BlueHeader>((onload) => {
        new bluefile.BlueFileReader().read_http('file:///data/sin.tmp', onload);
      });
      expect(hdr.file_name).to.equal('sin.tmp');
      expect(hdr.size).to.equal(4096);
    } finally {
      vi.unstubAllGlobals();
    }
  });
  it('should parse type 1000 double data', async () => {
    const bfr = new bluefile.BlueFileReader();
    const [hdr] = await onloadArgs<BlueHeader>((onload) => {
      bfr.read_http(`${BASE_URL}/sin.tmp`, onload);
    });
    expect(hdr).to.not.be.null;
    expect(hdr.buf!.byteLength).to.equal(33280);
    expect(hdr.dview!.length).to.equal(4096);
    expect(hdr.file_name).to.equal('sin.tmp');
    expect(hdr.version).to.equal('BLUE');
    expect(hdr.headrep).to.equal('EEEI');
    expect(hdr.datarep).to.equal('EEEI');
    expect(hdr.timecode).to.equal(0);
    expect(hdr.type).to.equal(1000);
    expect(hdr.class).to.equal(1);
    expect(hdr.format).to.equal('SD');
    expect(hdr.spa).to.equal(1);
    expect(hdr.bps).to.equal(8);
    expect(hdr.bpa).to.equal(8);
    expect(hdr.ape).to.equal(1);
    expect(hdr.bpe).to.equal(8);
    expect(hdr.size).to.equal(4096);
    expect(hdr.xstart).to.equal(0.0);
    expect(hdr.xdelta).to.equal(1.0);
    expect(hdr.xunits).to.equal(0);
    expect(hdr.subsize).to.equal(1);
    expect(hdr.ystart).to.equal(undefined);
    expect(hdr.ydelta).to.equal(undefined);
    expect(hdr.yunits).to.equal(0);
    expect(hdr.data_start).to.equal(512.0);
    expect(hdr.data_size).to.equal(32768);
    expect(hdr.dview![0]).to.equal(1);
    expect(hdr.dview![1]).to.equal(0.9980267284282716);
    expect(hdr.dview![2]).to.equal(0.9921147013144778);
    expect(hdr.dview![4093]).to.equal(0.9048270524660175);
    expect(hdr.dview![4094]).to.equal(0.9297764858882493);
    expect(hdr.dview![4095]).to.equal(0.9510565162951516);
  });
  it('should load type 2000 SD data correctly from buffer', async () => {
    const bfr = new bluefile.BlueFileReader();
    const [hdr] = await onloadArgs<BlueHeader>((onload) => {
      bfr.read_http(`${BASE_URL}/penny.prm`, onload);
    });
    expect(hdr).to.not.be.null;
    expect(hdr.type).to.equal(2000);
    expect(hdr.format).to.equal('SD');
    expect(hdr.size).to.equal(128);
    expect(hdr.ext_start).to.equal(257);
    expect(hdr.ext_size).to.equal(320);
    expect(hdr.data_start).to.equal(512);
    expect(hdr.data_size).to.equal(131072);
  });
  it('should parse complex float data', async () => {
    const bfr = new bluefile.BlueFileReader();
    const [hdr] = await onloadArgs<BlueHeader>((onload) => {
      bfr.read_http(`${BASE_URL}/pulse_cx.tmp`, onload);
    });
    expect(hdr).to.not.be.null;
    expect(hdr.buf!.byteLength).to.equal(131584);
    expect(hdr.dview!.length).to.equal(400);
    expect(hdr.file_name).to.equal('pulse_cx.tmp');
    expect(hdr.version).to.equal('BLUE');
    expect(hdr.headrep).to.equal('EEEI');
    expect(hdr.datarep).to.equal('EEEI');
    expect(hdr.timecode).to.equal(0);
    expect(hdr.type).to.equal(1000);
    expect(hdr.class).to.equal(1);
    expect(hdr.format).to.equal('CF');
    expect(hdr.spa).to.equal(2);
    expect(hdr.bps).to.equal(4);
    expect(hdr.bpa).to.equal(8);
    expect(hdr.ape).to.equal(1);
    expect(hdr.bpe).to.equal(8);
    expect(hdr.size).to.equal(200);
    expect(hdr.xstart).to.equal(0.0);
    expect(hdr.xdelta).to.equal(1.0);
    expect(hdr.xunits).to.equal(1);
    expect(hdr.subsize).to.equal(1);
    expect(hdr.ystart).to.equal(undefined);
    expect(hdr.ydelta).to.equal(undefined);
    expect(hdr.yunits).to.equal(0);
    expect(hdr.data_start).to.equal(512.0);
    expect(hdr.data_size).to.equal(1600);
  });
  it('should read bluefile ascii keywords from HTTP', async () => {
    const bfr = new bluefile.BlueFileReader();
    const [hdr] = await onloadArgs<BlueHeader>((onload) => {
      bfr.read_http(`${BASE_URL}/lots_of_keywords.tmp`, onload);
    });
    expect(hdr).to.not.equal(null);
    let i = 1;
    let strpad = '';
    while (i <= 100) {
      if (i <= 100) {
        strpad = '                                ';
      }
      if (i <= 30) {
        strpad = '                ';
      }
      if (i <= 20) {
        strpad = '';
      }
      const str = `${i}`;
      const keypad = '000';
      const ans = keypad.substring(0, keypad.length - str.length) + str;
      const key = `KEYWORD_${ans}`;
      let value = `[value___${ans}${strpad}]`;
      if (i > 50 && i <= 100) {
        value += ' ';
      }
      expect(hdr.ext_header).to.have.property(key, value);
      i++;
    }
  });
  it('should read all keywords as JSON (default) from HTTP', async () => {
    const bfr = new bluefile.BlueFileReader(); //defaults are to use dict
    const [hdr] = await onloadArgs<BlueHeader>((onload) => {
      bfr.read_http(`${BASE_URL}/keyword_test_file.tmp`, onload);
    });
    expect(hdr).to.not.equal(null);
    const keywords = {
      B_TEST: 123,
      I_TEST: 1337,
      L_TEST: 113355,
      X_TEST: 987654321,
      F_TEST: 0.12345000356435776,
      D_TEST: 9.87654321,
      O_TEST: 255,
      STRING_TEST: 'Hello World',
      B_TEST2: 99,
      STRING_TEST2: 'Goodbye World',
    };
    expect(hdr.ext_header).to.include(keywords);
  });
  it('should read all keywords as JSON (json) from HTTP', async () => {
    const bfr = new bluefile.BlueFileReader({
      ext_header_type: 'json',
    });
    const [hdr] = await onloadArgs<BlueHeader>((onload) => {
      bfr.read_http(`${BASE_URL}/keyword_test_file.tmp`, onload);
    });
    expect(hdr).to.not.equal(null);
    const keywords = {
      B_TEST: 123,
      I_TEST: 1337,
      L_TEST: 113355,
      X_TEST: 987654321,
      F_TEST: 0.12345000356435776,
      D_TEST: 9.87654321,
      O_TEST: 255,
      STRING_TEST: 'Hello World',
      B_TEST2: 99,
      STRING_TEST2: 'Goodbye World',
    };
    expect(hdr.ext_header).to.include(keywords);
  });
  it('should read all keywords as JSON (dict) from HTTP', async () => {
    const bfr = new bluefile.BlueFileReader({
      ext_header_type: 'dict',
    });
    const [hdr] = await onloadArgs<BlueHeader>((onload) => {
      bfr.read_http(`${BASE_URL}/keyword_test_file.tmp`, onload);
    });
    expect(hdr).to.not.equal(null);
    const keywords = {
      B_TEST: 123,
      I_TEST: 1337,
      L_TEST: 113355,
      X_TEST: 987654321,
      F_TEST: 0.12345000356435776,
      D_TEST: 9.87654321,
      O_TEST: 255,
      STRING_TEST: 'Hello World',
      B_TEST2: 99,
      STRING_TEST2: 'Goodbye World',
    };
    expect(hdr.ext_header).to.include(keywords);
  });
  it('should read all keywords as JSON ({}) from HTTP', async () => {
    const bfr = new bluefile.BlueFileReader({
      ext_header_type: {},
    });
    const [hdr] = await onloadArgs<BlueHeader>((onload) => {
      bfr.read_http(`${BASE_URL}/keyword_test_file.tmp`, onload);
    });
    expect(hdr).to.not.equal(null);
    const keywords = {
      B_TEST: 123,
      I_TEST: 1337,
      L_TEST: 113355,
      X_TEST: 987654321,
      F_TEST: 0.12345000356435776,
      D_TEST: 9.87654321,
      O_TEST: 255,
      STRING_TEST: 'Hello World',
      B_TEST2: 99,
      STRING_TEST2: 'Goodbye World',
    };
    expect(hdr.ext_header).to.include(keywords);
  });
  it('should read all keywords as Array (list) from HTTP', async () => {
    const bfr = new bluefile.BlueFileReader({
      ext_header_type: 'list',
    });
    const [hdr] = await onloadArgs<BlueHeader>((onload) => {
      bfr.read_http(`${BASE_URL}/keyword_test_file.tmp`, onload);
    });
    expect(hdr).to.not.equal(null);
    const keywords = [
      {
        tag: 'B_TEST',
        value: 123,
      },
      {
        tag: 'I_TEST',
        value: 1337,
      },
      {
        tag: 'L_TEST',
        value: 113355,
      },
      {
        tag: 'X_TEST',
        value: 987654321,
      },
      {
        tag: 'F_TEST',
        value: 0.12345000356435776,
      },
      {
        tag: 'D_TEST',
        value: 9.87654321,
      },
      {
        tag: 'O_TEST',
        value: 255,
      },
      {
        tag: 'STRING_TEST',
        value: 'Hello World',
      },
      {
        tag: 'B_TEST2',
        value: 99,
      },
      {
        tag: 'STRING_TEST2',
        value: 'Goodbye World',
      },
    ];
    expect(hdr.ext_header).to.eql(keywords);
  });
  it('should parse scalar packed data', async () => {
    const bfr = new bluefile.BlueFileReader();
    const [hdr] = await onloadArgs<BlueHeader>((onload) => {
      bfr.read_http(`${BASE_URL}/scalarpacked.tmp`, onload);
    });
    expect(hdr).to.not.equal(null);
    expect(hdr.buf!.byteLength).to.eql(1024);
    expect(hdr.dview!.length).to.eql(1024);
    expect(hdr.file_name).to.eql('scalarpacked.tmp');
    expect(hdr.version).to.eql('BLUE');
    expect(hdr.headrep).to.eql('EEEI');
    expect(hdr.datarep).to.eql('EEEI');
    expect(hdr.timecode).to.eql(0);
    expect(hdr.type).to.eql(1000);
    expect(hdr.class).to.eql(1);
    expect(hdr.format).to.eql('SP');
    expect(hdr.spa).to.eql(1);
    expect(hdr.bps).to.eql(0.125);
    expect(hdr.bpa).to.eql(0.125);
    expect(hdr.ape).to.eql(1);
    expect(hdr.bpe).to.eql(0.125);
    expect(hdr.size).to.eql(1024);
    expect(hdr.xstart).to.eql(0.0);
    expect(hdr.xdelta).to.eql(1.0);
    expect(hdr.xunits).to.eql(1);
    expect(hdr.subsize).to.eql(1);
    expect(hdr.ystart).to.be.undefined;
    expect(hdr.ydelta).to.be.undefined;
    expect(hdr.yunits).to.eql(0);
    expect(hdr.data_start).to.eql(512.0);
    expect(hdr.data_size).to.eql(128);
    // First data byte (at data_start) is 0b11000111
    expect(hdr.dview!.subarray(0, 8)).to.eql([1, 1, 0, 0, 0, 1, 1, 1]);
  });
});
