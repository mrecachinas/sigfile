import { parseURL } from './util';

/**
 * Abstract class that should be extended
 */
class BaseFileReader {
  /**
   * Constructs a file reader for specific file types
   *
   * @param {BlueFileHeader|MatFileHeader} header_class
   * @param {object} options
   * @returns {BaseFileReader}
   */
  constructor(header_class, options) {
    this.header_class = header_class;
    this.options = options;
  }

  /**
   * @callback onload
   * @param {BlueHeader|MatHeader|null} hdr - the parsed header, or null on failure
   * @param {*} [err] - the error that caused the failure, when hdr is null
   */

  /**
   * Internal method that parses a buffer and invokes onload exactly once.
   * Errors thrown by onload itself are not caught.
   *
   * @private
   * @memberof BaseFileReader
   * @param {ArrayBuffer} buf - the raw file contents
   * @param {onload} onload - callback when the header has been parsed
   * @param {object} props - extra properties to set on the parsed header
   */
  _parse(buf, onload, props) {
    let hdr;
    try {
      hdr = new this.header_class(buf, this.options);
    } catch (err) {
      onload(null, err);
      return;
    }
    Object.assign(hdr, props);
    onload(hdr);
  }

  /**
   * Internal method that will read a file or stop at the header
   *
   * @private
   * @memberof BaseFileReader
   * @param {File|Blob} theFile - a File or Blob object for the Bluefile or Matfile
   * @param {onload} onload - callback when the header has been read
   * @param {boolean} justHeader - Whether or not to only read the header
   */
  _read(theFile, onload, justHeader) {
    const props = { file: theFile, file_name: theFile.name };
    if (!justHeader) {
      this._readBlob(theFile, onload, (buf) => {
        this._parse(buf, onload, props);
      });
      return;
    }
    this._readBlob(theFile.slice(0, 512), onload, (buf) => {
      let hdr;
      let extRange;
      try {
        hdr = new this.header_class(
          buf,
          Object.assign({}, this.options, { header_only: true }),
        );
        extRange = hdr.pendingExtHeaderRange && hdr.pendingExtHeaderRange();
      } catch (err) {
        onload(null, err);
        return;
      }
      Object.assign(hdr, props);
      if (!extRange) {
        onload(hdr);
        return;
      }
      // The extended header lies outside the first 512 bytes; read just it
      this._readBlob(
        theFile.slice(extRange[0], extRange[1]),
        onload,
        (extBuf) => {
          try {
            hdr.setExtHeader(extBuf);
          } catch (err) {
            onload(null, err);
            return;
          }
          onload(hdr);
        },
      );
    });
  }

  /**
   * Internal method that reads a Blob into an ArrayBuffer with FileReader.
   * Read errors go to onload; success goes to next.
   *
   * @private
   * @memberof BaseFileReader
   * @param {Blob} blob - the bytes to read
   * @param {onload} onload - callback that receives read errors
   * @param {function(ArrayBuffer)} next - called with the bytes on success
   */
  _readBlob(blob, onload, next) {
    const reader = new FileReader();
    reader.onload = () => {
      next(reader.result);
    };
    reader.onerror = () => {
      onload(null, reader.error);
    };
    reader.readAsArrayBuffer(blob);
  }

  /**
   * Read only the header from a local {Blue,Mat}file. The header reports
   * size but has no dview. A Bluefile extended header stored after the
   * data is read separately, without reading the data.
   *
   * @memberof BaseFileReader
   * @param {File} theFile - a File object for the Bluefile or Matfile
   * @param {onload} onload - callback when the header has been read
   */
  readheader(theFile, onload) {
    this._read(theFile, onload, true);
  }

  /**
   * Read a local Bluefile or Matfile on disk.
   *
   * @memberof BaseFileReader
   * @param {File} theFile - a File object for the Bluefile or Matfile
   * @param {onload} onload - callback when the file has been read
   * @param {object} [options] - read options
   * @param {boolean} [options.lazy=false] - BlueFileReader only: read just
   *       the header and return a Promise; see {@link BlueFileReader#read}
   * @returns {void|Promise<never>} a rejected Promise if lazy is requested
   *       from a reader that doesn't support it
   */
  read(theFile, onload, options) {
    if (options && options.lazy) {
      return this._readLazy(theFile, onload, options, false);
    }
    this._read(theFile, onload, false);
  }

  /**
   * Read a Bluefile or Matfile from a URL, including file:// URLs where
   * the environment allows XMLHttpRequest to read them. Calling `abort()`
   * on the returned request calls onload with an error named 'AbortError'.
   *
   * @memberof BaseFileReader
   * @param {string} href - the URL for the Bluefile or Matfile
   * @param {onload} onload - callback when the header has been read
   * @param {object} [options] - read options
   * @param {boolean} [options.lazy=false] - BlueFileReader only: read just
   *       the header with HTTP Range requests and return a Promise; see
   *       {@link BlueFileReader#read_http}
   * @returns {XMLHttpRequest|Promise<never>} the in-flight request, or a
   *       rejected Promise if lazy is requested from a reader that doesn't
   *       support it
   */
  read_http(href, onload, options) {
    if (options && options.lazy) {
      return this._readLazy(href, onload, options, true);
    }
    const xhr = new XMLHttpRequest();
    xhr.open('GET', href, true);
    xhr.responseType = 'arraybuffer';
    xhr.onload = () => {
      // file:// URLs report success with status 0
      if ((xhr.status === 200 || xhr.status === 0) && xhr.response) {
        this._parse(xhr.response, onload, { file_name: parseURL(href).file });
      } else {
        onload(null, new Error(`Failed to load ${href} (HTTP ${xhr.status})`));
      }
    };
    xhr.onerror = () => {
      onload(null, new Error(`Network error loading ${href}`));
    };
    // Callers can set xhr.timeout on the returned request
    xhr.ontimeout = () => {
      const err = new Error(`Timed out loading ${href}`);
      err.name = 'TimeoutError';
      onload(null, err);
    };
    xhr.onabort = () => {
      const err = new Error(`Request aborted: ${href}`);
      err.name = 'AbortError';
      onload(null, err);
    };
    xhr.send();
    return xhr;
  }

  /**
   * Internal method for lazy reads. Readers that support them override it.
   *
   * @private
   * @memberof BaseFileReader
   * @returns {Promise<never>}
   */
  _readLazy() {
    return Promise.reject(
      new Error('Lazy reads are only supported by BlueFileReader'),
    );
  }
}

export { BaseFileReader };
