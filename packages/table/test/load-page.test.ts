// ** import types
import type { DataAdapter, QueryParams, QueryResult } from "../src/types";

// ** import core packages
import { afterEach, describe, expect, it, vi } from "vitest";

// ** import utils
import { fitRequestSize, loadPage, type PartialPage } from "../src/core/load-page";
import { mapWithConcurrency } from "../src/utils/concurrency";

interface TestRow extends Record<string, unknown> {
  id: number;
}

interface ServerOptions {
  total: number;
  maxPageSize?: number;
  /** Report the limit through `meta()`; otherwise it only shows in the response. */
  announceLimit?: boolean;
  countMode?: "exact" | "estimated";
}

const PARAMS: QueryParams = {
  page: 1,
  pageSize: 1000,
  search: "",
  sort: "",
  sortOrder: "desc",
  filters: {},
  dateRange: { from: "", to: "" },
};

/** Behaves like the engine: clamps the page size and works out the offset from the clamped size. */
function createServer({ total, maxPageSize = Infinity, announceLimit, countMode }: ServerOptions) {
  const requests: Array<{ page: number; pageSize: number }> = [];
  const load = { current: 0, peak: 0 };
  const adapter: DataAdapter<TestRow> = {
    async query({ page, pageSize }): Promise<QueryResult<TestRow>> {
      requests.push({ page, pageSize });
      load.current += 1;
      load.peak = Math.max(load.peak, load.current);
      await new Promise((resolve) => setTimeout(resolve, 0));
      load.current -= 1;
      const size = Math.min(pageSize, maxPageSize);
      const start = (page - 1) * size;
      const count = Math.max(0, Math.min(size, total - start));
      const isUnknown = countMode === "estimated";
      return {
        data: Array.from({ length: count }, (_, i) => ({ id: start + i })),
        meta: {
          total: isUnknown ? null : total,
          page,
          pageSize: size,
          totalPages: isUnknown ? null : Math.ceil(total / size),
          countMode,
        },
      };
    },
  };
  if (announceLimit) {
    adapter.meta = vi.fn().mockResolvedValue({ capabilities: { pagination: { maxPageSize } } });
  }
  return { adapter, requests, load };
}

function load(adapter: DataAdapter<TestRow>, params: Partial<QueryParams> = {}) {
  const partials: PartialPage<TestRow>[] = [];
  const result = loadPage<TestRow>({
    adapter,
    params: { ...PARAMS, ...params },
    signal: new AbortController().signal,
    getRowId: (row) => String(row.id),
    onPartial: (partial) => partials.push(partial),
  });
  return { partials, result };
}

const range = (start: number, count: number) =>
  Array.from({ length: count }, (_, index) => start + index);

afterEach(() => {
  vi.restoreAllMocks();
});

describe("loadPage", () => {
  it("shows the first 100 rows, then loads the page in one request", async () => {
    const { adapter, requests } = createServer({ total: 5000 });
    const { partials, result } = load(adapter, { page: 2 });
    const page = await result;
    expect(partials[0]?.result.data.map((row) => row.id)).toEqual(range(1000, 100));
    expect(partials[0]?.pendingRows).toBe(900);
    expect(page.data.map((row) => row.id)).toEqual(range(1000, 1000));
    expect(page.meta).toMatchObject({ total: 5000, page: 2, pageSize: 1000, totalPages: 5 });
    expect(requests).toEqual([{ page: 11, pageSize: 100 }, { page: 2, pageSize: 1000 }]);
  });

  it("splits the page when the backend announces a limit", async () => {
    const server = createServer({ total: 5000, maxPageSize: 100, announceLimit: true });
    const { partials, result } = load(server.adapter);
    expect((await result).data.map((row) => row.id)).toEqual(range(0, 1000));
    expect(server.requests).toHaveLength(10);
    expect(server.load.peak).toBeLessThanOrEqual(3);
    for (const partial of partials) {
      expect(partial.result.data.map((row) => row.id))
        .toEqual(range(0, partial.result.data.length));
    }
  });

  it.each([250, 60, 300])("recovers when the backend silently clamps to %i", async (limit) => {
    const { adapter } = createServer({ total: 5000, maxPageSize: limit });
    const page = await load(adapter, { page: 2 }).result;
    expect(page.data.map((row) => row.id)).toEqual(range(1000, 1000));
  });

  it("makes one request when the first rows are the whole page", async () => {
    const { adapter, requests } = createServer({ total: 40 });
    const { partials, result } = load(adapter);
    expect((await result).data).toHaveLength(40);
    expect(partials).toHaveLength(0);
    expect(requests).toHaveLength(1);
  });

  it("stops at the last rows when the total is unknown", async () => {
    const { adapter } = createServer({
      total: 230,
      maxPageSize: 100,
      announceLimit: true,
      countMode: "estimated",
    });
    const { partials, result } = load(adapter);
    expect((await result).data.map((row) => row.id)).toEqual(range(0, 230));
    expect(partials.every((partial) => partial.pendingRows === 0)).toBe(true);
  });

  it("drops rows that two requests both returned", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const { adapter } = createServer({ total: 200, maxPageSize: 100, announceLimit: true });
    const query = adapter.query.bind(adapter);
    adapter.query = async (params, options) => {
      const result = await query(params, options);
      if (params.page === 2) result.data[0] = { id: 99 };
      return result;
    };
    const ids = (await load(adapter, { pageSize: 200 }).result).data.map((row) => row.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(console.warn).toHaveBeenCalledOnce();
  });

  it("reports nothing more after it is aborted", async () => {
    const { adapter, requests } = createServer({
      total: 5000,
      maxPageSize: 100,
      announceLimit: true,
    });
    const controller = new AbortController();
    const onPartial = vi.fn(() => controller.abort());
    await expect(loadPage<TestRow>({
      adapter,
      params: PARAMS,
      signal: controller.signal,
      getRowId: (row) => String(row.id),
      onPartial,
    })).rejects.toThrow();
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(onPartial).toHaveBeenCalledOnce();
    expect(requests.length).toBeLessThan(10);
  });
});

describe("request helpers", () => {
  it("picks the largest size that splits the page evenly", () => {
    expect(fitRequestSize(1000, Infinity)).toBe(1000);
    expect(fitRequestSize(1000, 300)).toBe(250);
    expect(fitRequestSize(1009, 100)).toBeNull();
  });

  it("keeps the order and starts nothing new after a failure", async () => {
    const double = async (value: number) => value * 2;
    expect(await mapWithConcurrency([1, 2, 3], 2, double)).toEqual([2, 4, 6]);
    const task = vi.fn().mockRejectedValue(new Error("down"));
    await expect(mapWithConcurrency([1, 2, 3, 4], 1, task)).rejects.toThrow("down");
    expect(task).toHaveBeenCalledOnce();
  });
});
