/** Bounded document-only scheduling. Every source index appears once; callers
 * scatter vectors to these indices. Sorting never crosses a fixed window, so
 * longer inputs cannot starve and memory does not grow with repository size. */
export function* documentBatches<T>(items: Iterable<T>, tokenCount: (item: T) => number, options: {batchSize?: number; maxBatch?: number; windowSize?: number; lengthAware?: boolean; signal?: AbortSignal} = {}) {
  const maxBatch = options.maxBatch ?? 4;
  const batch = options.batchSize ?? 2, window = options.windowSize ?? 64;
  if (!Number.isSafeInteger(maxBatch) || maxBatch < 1 || maxBatch > 16 || !Number.isSafeInteger(batch) || batch < 1 || batch > maxBatch || !Number.isSafeInteger(window) || window < batch || window > 256) throw Error('Invalid batch limits');
  let buffer: {item: T; index: number; tokens: number}[] = [], index = 0;
  function* emit() {
    if (options.lengthAware) buffer.sort((a,b) => a.tokens-b.tokens || a.index-b.index);
    for (let i=0;i<buffer.length;i+=batch) { options.signal?.throwIfAborted(); yield buffer.slice(i,i+batch); }
    buffer = [];
  }
  for (const item of items) {
    options.signal?.throwIfAborted();
    const tokens = tokenCount(item);
    if (!Number.isSafeInteger(tokens) || tokens < 2 || tokens > 1024) throw Error('Invalid model token count');
    buffer.push({item,index:index++,tokens}); if (buffer.length === window) yield* emit();
  }
  yield* emit();
}
