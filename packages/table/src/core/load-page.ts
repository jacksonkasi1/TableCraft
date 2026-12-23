// ** import types
import type { DataAdapter, QueryParams, QueryResult } from "../types";

// ** import utils
import { mapWithConcurrency } from "../utils/concurrency";

/** Rows fetched first, so a large page paints as fast as a small one. */
export const FIRST_BATCH_SIZE = 100;
/** Background requests in flight at once: leaves connections free for the rest of the app. */
const MAX_PARALLEL_REQUESTS = 3;
/** A page is never split into more requests than this. */
const MAX_REQUESTS = 100;

/** Page size limits the backend reported or was seen to apply. */
const pageSizeLimits = new WeakMap<object, number>();

class PageSizeClampedError extends Error {}

export interface PartialPage<T> {
  result: QueryResult<T>;
  /** Rows of this page that are still loading; 0 when the total is unknown. */
  pendingRows: number;
}

interface LoadPageOptions<T> {
  adapter: DataAdapter<T>;
  params: QueryParams;
  signal: AbortSignal;
  /** Used to drop rows that two requests both returned. */
  getRowId: (row: T) => string;
  /** Called with the first rows, and again whenever more rows are ready to show. */
  onPartial: (page: PartialPage<T>) => void;
}

/** The largest size within `limit` that splits the page evenly, so request pages line up. */
export function fitRequestSize(pageSize: number, limit: number): number | null {
  for (let parts = 1; parts <= MAX_REQUESTS; parts++) {
    if (pageSize % parts === 0 && pageSize / parts <= limit) return pageSize / parts;
  }
  return null;
}

function learnLimit(adapter: object, limit: number): void {
  pageSizeLimits.set(adapter, Math.min(limit, pageSizeLimits.get(adapter) ?? Infinity));
}

/** Throws when the backend applied a smaller page size than requested: its offset is then wrong. */
function assertNotClamped<T>(adapter: object, result: QueryResult<T>, size: number): void {
  const served = result.meta.pageSize;
  if (served > 0 && served < size) {
    learnLimit(adapter, served);
    throw new PageSizeClampedError();
  }
}

async function readMaxPageSize<T>(adapter: DataAdapter<T>): Promise<number> {
  try {
    const max = (await adapter.meta?.())?.capabilities?.pagination?.maxPageSize;
    if (max && max > 0) learnLimit(adapter, max);
  } catch {
    // No metadata: a limit is still noticed from the response.
  }
  return pageSizeLimits.get(adapter) ?? Infinity;
}

/**
 * Load one large page: the first rows at once, the rest in the background. The rest is one
 * request when the backend allows that page size, otherwise as few requests as its limit permits.
 */
export async function loadPage<T>(options: LoadPageOptions<T>): Promise<QueryResult<T>> {
  for (;;) {
    try {
      return await loadPageOnce(options);
    } catch (error) {
      // The limit just learned is strictly smaller, so this ends.
      if (!(error instanceof PageSizeClampedError) || options.signal.aborted) throw error;
    }
  }
}

async function loadPageOnce<T>({
  adapter,
  params,
  signal,
  getRowId,
  onPartial,
}: LoadPageOptions<T>): Promise<QueryResult<T>> {
  const { page, pageSize } = params;
  const offset = (page - 1) * pageSize;
  const knownLimit = pageSizeLimits.get(adapter) ?? Infinity;
  const headSize = fitRequestSize(pageSize, Math.min(FIRST_BATCH_SIZE, knownLimit));
  if (headSize === null || headSize === pageSize) return adapter.query(params, { signal });

  const fetchBlock = (size: number, index: number) =>
    adapter.query({ ...params, page: offset / size + 1 + index, pageSize: size }, { signal });

  const head = await fetchBlock(headSize, 0);
  // An adapter that ignores paging already returned everything.
  if (head.data.length > headSize) return head;
  assertNotClamped(adapter, head, headSize);

  const { total, countMode, totalPages } = head.meta;
  const isTotalExact = total !== null && total !== undefined && countMode !== "estimated";
  const expected = isTotalExact ? Math.min(pageSize, Math.max(0, total - offset)) : null;
  const toResult = (data: T[]): QueryResult<T> => ({
    data,
    meta: {
      ...head.meta,
      page,
      pageSize,
      totalPages: isTotalExact
        ? Math.ceil(total / pageSize)
        : totalPages && Math.ceil((totalPages * headSize) / pageSize),
    },
  });

  const isLastBatch = expected !== null
    ? expected <= head.data.length
    : head.data.length < headSize;
  if (isLastBatch || head.data.length === 0) return toResult(head.data);

  const publish = (data: T[]) => {
    if (signal.aborted) return;
    onPartial({
      result: toResult(data),
      pendingRows: expected === null ? 0 : Math.max(0, expected - data.length),
    });
  };
  publish(head.data);

  const limit = await readMaxPageSize(adapter);
  const blockSize = Math.max(headSize, fitRequestSize(pageSize, limit) ?? headSize);
  const blocks: Array<T[] | undefined> = blockSize === headSize ? [head.data] : [];
  const blockCount = Math.ceil((expected ?? pageSize) / blockSize);
  let shown = head.data.length;
  let reachedEnd = false;

  /** Rows of every block up to the first one still missing. */
  const readyRows = (): T[] => {
    const firstMissing = Array.from({ length: blockCount }, (_, i) => i)
      .find((index) => blocks[index] === undefined) ?? blockCount;
    const rows = blocks.slice(0, firstMissing).flatMap((block) => block ?? []);
    if (blockCount === 1) return rows;
    const byId = new Map<string, T>();
    for (const row of rows) {
      const id = getRowId(row);
      if (!byId.has(id)) byId.set(id, row);
    }
    if (byId.size === rows.length) return rows;
    return [...byId.values()];
  };

  const missing = Array.from({ length: blockCount }, (_, i) => i).filter((i) => !blocks[i]);
  await mapWithConcurrency(missing, MAX_PARALLEL_REQUESTS, async (index) => {
    signal.throwIfAborted();
    if (reachedEnd) {
      blocks[index] = [];
      return;
    }
    const block = await fetchBlock(blockSize, index);
    signal.throwIfAborted();
    assertNotClamped(adapter, block, blockSize);
    blocks[index] = block.data;
    if (expected === null && block.data.length < blockSize) reachedEnd = true;
    const rows = readyRows();
    if (rows.length > shown) {
      shown = rows.length;
      publish(rows);
    }
  });

  const rows = readyRows();
  const fetched = blocks.reduce((count, block) => count + (block?.length ?? 0), 0);
  if (rows.length < fetched) {
    console.warn(
      `[TableCraft] ${fetched - rows.length} rows came back twice while loading a large page, so ` +
      "others may be missing. Sort by a unique column, or raise the backend's page size limit.",
    );
  }
  return toResult(rows);
}
