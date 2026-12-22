function abortReason(signal: AbortSignal): unknown {
  if (signal.reason !== undefined) return signal.reason;
  const err = new Error('The operation was aborted');
  err.name = 'AbortError';
  return err;
}

/**
 * Throw if any of `signals` has aborted.
 * @private
 */
function checkAborted(signals: AbortSignal[]): void {
  const aborted = signals.find((signal) => signal.aborted);
  if (aborted) throw abortReason(aborted);
}

/**
 * Settle with `promise` unless one of `signals` aborts first.
 * @private
 */
function raceAbort<T>(promise: Promise<T>, signals: AbortSignal[]): Promise<T> {
  if (signals.length === 0) return promise;
  return new Promise<T>((resolve, reject) => {
    const cleanUp = () => {
      for (const s of signals) s.removeEventListener('abort', onAbort);
    };
    const onAbort = () => {
      cleanUp();
      reject(abortReason(signals.find((s) => s.aborted)!));
    };
    for (const s of signals) s.addEventListener('abort', onAbort);
    promise.then(
      (value) => {
        cleanUp();
        resolve(value);
      },
      (err) => {
        cleanUp();
        reject(err);
      },
    );
    if (signals.some((s) => s.aborted)) onAbort();
  });
}

export { checkAborted, raceAbort };
