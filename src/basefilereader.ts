import { parseURL } from './util';

/**
 * Called exactly once per read: with the parsed header on success, or with
 * null and the error on failure. Failures include parse errors, aborts
 * (`err.name === 'AbortError'`), and timeouts (`'TimeoutError'`).
 */
export type OnLoadCallback<T> = (hdr: T | null, err?: unknown) => void;

/** Options that the readers add for a header-only parse. */
export interface HeaderOnlyOptions {
  header_only?: boolean;
}

export type HeaderConstructor<T, O> = new (
  buf: ArrayBuffer | null,
  options?: O & HeaderOnlyOptions,
) => T;

/** Read options accepted by every reader. */
export interface EagerReadOptions {
  lazy?: false;
}

/** Read options as the readers receive them at runtime. */
export interface ReadOptions {
  lazy?: boolean;
  signal?: AbortSignal;
}

interface HeaderBase {
  file?: File | Blob | null;
  file_name?: string | null;
  /** Byte range of an extended header a header-only parse couldn't reach. */
  pendingExtHeaderRange?(): [number, number] | null;
  setExtHeader?(extBuf: ArrayBuffer): void;
}

interface HeaderProps {
  file?: File | Blob;
  file_name?: string;
}

/**
 * Abstract class that should be extended
 */
class BaseFileReader<T extends HeaderBase, O extends object = object> {
  header_class: HeaderConstructor<T, O>;
  options: O | undefined;

  /**
   * Constructs a file reader for specific file types
   *
   * @param header_class - BlueHeader or MatHeader
   * @param options - options passed to the header constructor
   */
  constructor(header_class: HeaderConstructor<T, O>, options?: O) {
    this.header_class = header_class;
    this.options = options;
  }

  /**
   * Internal method that parses a buffer and invokes onload exactly once.
   * Errors thrown by onload itself are not caught.
   *
   * @private
   */
  _parse(
    buf: ArrayBuffer,
    onload: OnLoadCallback<T>,
    props: HeaderProps,
  ): void {
    let hdr: T;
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
   */
  _read(
    theFile: File | Blob,
    onload: OnLoadCallback<T>,
    justHeader: boolean,
  ): void {
    const props: HeaderProps = {
      file: theFile,
      file_name: (theFile as File).name,
    };
    if (!justHeader) {
      this._readBlob(theFile, onload, (buf) => {
        this._parse(buf, onload, props);
      });
      return;
    }
    this._readBlob(theFile.slice(0, 512), onload, (buf) => {
      let hdr: T;
      let extRange: [number, number] | null | undefined;
      try {
        hdr = new this.header_class(
          buf,
          Object.assign({}, this.options, { header_only: true }),
        );
        extRange = hdr.pendingExtHeaderRange?.();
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
            hdr.setExtHeader!(extBuf);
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
   */
  _readBlob(
    blob: Blob,
    onload: OnLoadCallback<T>,
    next: (buf: ArrayBuffer) => void,
  ): void {
    const reader = new FileReader();
    reader.onload = () => {
      next(reader.result as ArrayBuffer);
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
   * @param theFile - a File or Blob for the Bluefile or Matfile
   * @param onload - callback when the header has been read
   */
  readheader(theFile: File | Blob, onload: OnLoadCallback<T>): void {
    this._read(theFile, onload, true);
  }

  /**
   * Read a local Bluefile or Matfile on disk.
   *
   * @param theFile - a File or Blob for the Bluefile or Matfile
   * @param onload - callback when the file has been read
   */
  read(
    theFile: File | Blob,
    onload: OnLoadCallback<T>,
    options?: EagerReadOptions,
  ): void;
  read(
    theFile: File | Blob,
    onload: OnLoadCallback<T> | null | undefined,
    options?: ReadOptions,
  ): Promise<unknown> | undefined {
    if (options?.lazy) {
      return this._readLazy(theFile, onload, options, false);
    }
    this._read(theFile, onload as OnLoadCallback<T>, false);
  }

  /**
   * Read a Bluefile or Matfile from a URL, including file:// URLs where
   * the environment allows XMLHttpRequest to read them. Calling `abort()`
   * on the returned request calls onload with an error named 'AbortError'.
   *
   * @param href - the URL for the Bluefile or Matfile
   * @param onload - callback when the file has been read
   * @returns the in-flight request
   */
  read_http(
    href: string,
    onload: OnLoadCallback<T>,
    options?: EagerReadOptions,
  ): XMLHttpRequest;
  read_http(
    href: string,
    onload: OnLoadCallback<T> | null | undefined,
    options?: ReadOptions,
  ): XMLHttpRequest | Promise<unknown> {
    if (options?.lazy) {
      return this._readLazy(href, onload, options, true);
    }
    return this._readHttp(href, onload as OnLoadCallback<T>);
  }

  /** @private */
  _readHttp(href: string, onload: OnLoadCallback<T>): XMLHttpRequest {
    const xhr = new XMLHttpRequest();
    xhr.open('GET', href, true);
    xhr.responseType = 'arraybuffer';
    xhr.onload = () => {
      // file:// URLs report success with status 0
      if ((xhr.status === 200 || xhr.status === 0) && xhr.response) {
        this._parse(xhr.response as ArrayBuffer, onload, {
          file_name: parseURL(href).file,
        });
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
   */
  _readLazy(
    _source: File | Blob | string,
    _onload: unknown,
    _options: ReadOptions,
    _isHttp: boolean,
  ): Promise<unknown> {
    return Promise.reject(
      new Error('Lazy reads are only supported by BlueFileReader'),
    );
  }
}

export { BaseFileReader };
