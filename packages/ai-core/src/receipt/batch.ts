/** One FIFO limit across uploads and single-file retries. Transfer the slot before waking a waiter. */
export function createReceiptPool(limit: number) {
  if (!Number.isSafeInteger(limit) || limit < 1) throw new RangeError('limit');
  const waiting: (() => void)[] = [];
  let active = 0;
  return async function run<T>(job: () => Promise<T>): Promise<T> {
    if (active < limit) active++;
    else await new Promise<void>(resolve => waiting.push(resolve));
    try { return await job(); }
    finally {
      const next = waiting.shift();
      if (next) next();
      else active--;
    }
  };
}
