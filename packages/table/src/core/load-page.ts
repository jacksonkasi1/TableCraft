// ** import types
import type { DataAdapter, QueryParams, QueryResult } from "../types";

// ** import utils
import { mapWithConcurrency } from "../utils/concurrency";

/** Rows fetched first, so a large page paints as fast as a small one. */
export const FIRST_BATCH_SIZE = 100;
/** Background requests in flight at once: leaves connections free for the rest of the app. */
const MAX_PARALLEL_REQUESTS = 3;
/** Largest number of parts tried when looking for an even split. */
const MAX_REQUESTS = 100;
/** How long to wait for metadata; the limit is still noticed from the responses without it. */
const METADATA_TIMEOUT_MS = 3000;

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
  /** Used to drop rows that two requests both returned; `undefined` keeps the row. */
  getRowId: (row: T) => string | undefined;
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

/** An even split when there is one; otherwise the limit, with the overlapping rows cut off. */
function pickRequestSize(pageSize: number, limit: number): number {
  return fitRequestSize(pageSize, limit) ?? limit;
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
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const timeout = new Promise<undefined>((resolve) => {
      timer = setTimeout(() => resolve(undefined), METADATA_TIMEOUT_MS);
    });
    const metadata = await Promise.race([adapter.meta?.(), timeout]);
    const max = metadata?.capabilities?.pagination?.maxPageSize;
    if (max && max > 0) learnLimit(adapter, max);
  } catch {
    // No metadata: a limit is still noticed from the response.
  } finally {
    clearTimeout(timer);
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
  const headSize = pickRequestSize(pageSize, Math.min(FIRST_BATCH_SIZE, knownLimit));

  const fetchBlock = async (size: number, index: number) => {
    const firstPage = Math.floor(offset / size) + 1;
    const block = await adapter.query(
      { ...params, page: firstPage + index, pageSize: size },
      { signal },
    );
    // More rows than asked for means the adapter ignores paging, not that it clamped.
    if (block.data.length <= size) assertNotClamped(adapter, block, size);
    return block;
  };
  /** The rows of this page in consecutive blocks: the first block can start before the page. */
  const trim = (rows: T[], size: number) => {
    const skip = offset % size;
    return skip === 0 && rows.length <= pageSize ? rows : rows.slice(skip, skip + pageSize);
  };

  const head = await fetchBlock(headSize, 0);
  // An adapter that ignores paging already returned everything.
  if (head.data.length > headSize) return head;
  const headRows = trim(head.data, headSize);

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

  const isLastBatch = headRows.length === pageSize || (expected !== null
    ? expected <= headRows.length
    : head.data.length < headSize);
  if (isLastBatch || head.data.length === 0) return toResult(headRows);

  let isActive = true;
  const publish = (data: T[]) => {
    // A request still in flight after a failure must not change the rows of the next attempt.
    if (!isActive || signal.aborted) return;
    onPartial({
      result: toResult(data),
      pendingRows: expected === null ? 0 : Math.max(0, expected - data.length),
    });
  };
  publish(headRows);

  const limit = await readMaxPageSize(adapter);
  const blockSize = Math.max(headSize, pickRequestSize(pageSize, limit));
  const blocks: Array<T[] | undefined> = blockSize === headSize ? [head.data] : [];
  const blockCount = Math.ceil(((offset % blockSize) + (expected ?? pageSize)) / blockSize);
  let shown = headRows.length;
  let reachedEnd = false;

  /** Rows of every block up to the first one still missing. */
  const readyRows = (): T[] => {
    const firstMissing = Array.from({ length: blockCount }, (_, i) => i)
      .find((index) => blocks[index] === undefined) ?? blockCount;
    const rows = trim(blocks.slice(0, firstMissing).flatMap((block) => block ?? []), blockSize);
    if (blockCount === 1) return rows;
    const seen = new Set<string>();
    return rows.filter((row) => {
      const id = getRowId(row);
      // Without an id there is no telling whether two rows are the same one.
      if (id === undefined) return true;
      if (seen.has(id)) return false;
      seen.add(id);
      return true;
    });
  };

  const missing = Array.from({ length: blockCount }, (_, i) => i).filter((i) => !blocks[i]);
  try {
    await mapWithConcurrency(missing, MAX_PARALLEL_REQUESTS, async (index) => {
      signal.throwIfAborted();
      if (reachedEnd) {
        blocks[index] = [];
        return;
      }
      const block = await fetchBlock(blockSize, index);
      signal.throwIfAborted();
      blocks[index] = block.data;
      if (expected === null && block.data.length < blockSize) reachedEnd = true;
      const rows = readyRows();
      if (rows.length > shown) {
        shown = rows.length;
        publish(rows);
      }
    });
  } finally {
    isActive = false;
  }

  const rows = readyRows();
  const loaded = trim(blocks.flatMap((block) => block ?? []), blockSize).length;
  if (rows.length < loaded) {
    console.warn(
      `[TableCraft] ${loaded - rows.length} rows came back twice while loading a large page, so ` +
      "others may be missing. Sort by a unique column, or raise the backend's page size limit.",
    );
  }
  return toResult(rows);
}
