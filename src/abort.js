function abortReason(signal) {
  if (signal.reason !== undefined) return signal.reason;
  const err = new Error('The operation was aborted');
  err.name = 'AbortError';
  return err;
}

/**
 * Throw if any of `signals` has aborted.
 * @private
 * @param {AbortSignal[]} signals
 */
function checkAborted(signals) {
  const aborted = signals.find((signal) => signal.aborted);
  if (aborted) throw abortReason(aborted);
}

/**
 * Settle with `promise` unless one of `signals` aborts first.
 * @private
 * @param {Promise} promise
 * @param {AbortSignal[]} signals
 * @returns {Promise}
 */
function raceAbort(promise, signals) {
  if (signals.length === 0) return promise;
  return new Promise((resolve, reject) => {
    const settle = (callback) => (value) => {
      signals.forEach((s) => s.removeEventListener('abort', onAbort));
      callback(value);
    };
    const onAbort = settle(() => {
      reject(abortReason(signals.find((s) => s.aborted)));
    });
    signals.forEach((s) => s.addEventListener('abort', onAbort));
    promise.then(settle(resolve), settle(reject));
    if (signals.some((s) => s.aborted)) onAbort();
  });
}

export { checkAborted, raceAbort };
