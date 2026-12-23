import { useState, useEffect, useCallback, useMemo, useRef } from "react";
import type { DataAdapter, QueryParams, QueryResult, TableConfig } from "../types";
import { createConditionalStateHook } from "./use-conditional-state";
import { preprocessSearch } from "../utils/search";
import { FIRST_BATCH_SIZE, loadPage } from "./load-page";

export interface UseTableDataReturn<T> {
  /** Current page data */
  data: T[];
  /** Pagination metadata */
  meta: {
    total: number | null;
    page: number;
    pageSize: number;
    totalPages: number | null;
  };
  /** Loading state */
  isLoading: boolean;
  /** Error state */
  isError: boolean;
  /** Error object */
  error: Error | null;
  /** Rows of the current page that are still loading in the background; 0 when the total is unknown. */
  pendingRows: number;
  /** False while only part of the current page is loaded. */
  isPageComplete: boolean;
  /** Set when the first rows are shown but the rest of the page failed to load. */
  loadMoreError: Error | null;
  /** Load the page again after `loadMoreError`, keeping the rows already shown. */
  retryLoad: () => void;
  /** Resolves with every row of the current page once background loading is done. */
  getPageData: () => Promise<T[]>;

  // ─── State values ───
  page: number;
  pageSize: number;
  search: string;
  sortBy: string;
  sortOrder: "asc" | "desc";
  dateRange: { from: string; to: string };
  columnVisibility: Record<string, boolean>;
  columnFilters: Array<{ id: string; value: unknown }>;

  // ─── State setters ───
  setPage: (value: number | ((prev: number) => number)) => void;
  setPageSize: (value: number | ((prev: number) => number)) => void;
  setSearch: (value: string | ((prev: string) => string)) => void;
  setSortBy: (value: string | ((prev: string) => string)) => void;
  setSortOrder: (value: "asc" | "desc" | ((prev: "asc" | "desc") => "asc" | "desc")) => void;
  setDateRange: (
    value:
      | { from: string; to: string }
      | ((prev: { from: string; to: string }) => { from: string; to: string })
  ) => void;
  setColumnVisibility: (
    value:
      | Record<string, boolean>
      | ((prev: Record<string, boolean>) => Record<string, boolean>)
  ) => void;
  resetColumnVisibility: () => void;
  setColumnFilters: (
    value:
      | Array<{ id: string; value: unknown }>
      | ((prev: Array<{ id: string; value: unknown }>) => Array<{ id: string; value: unknown }>)
  ) => void;
}

export interface UseTableDataOptions<T> {
  /** Show the first rows of a large page at once and load the rest in the background. */
  progressive?: boolean;
  /** Field that identifies a row. Default `id`. */
  idField?: keyof T;
}

/**
 * Core data hook — manages all table state and data fetching.
 * This is the brain of the DataTable component.
 */
export function useTableData<T extends Record<string, unknown>>(
  adapter: DataAdapter<T>,
  config: TableConfig,
  { progressive = false, idField = "id" as keyof T }: UseTableDataOptions<T> = {}
): UseTableDataReturn<T> {
  const useConditionalState = createConditionalStateHook(config.enableUrlState);

  // ─── URL-synced state ───
  const [page, setPage] = useConditionalState("page", 1);
  const [pageSize, setPageSize] = useConditionalState(
    "pageSize",
    config.defaultPageSize ?? 10
  );
  const [search, setSearch] = useConditionalState("search", "");
  const [sortBy, setSortBy] = useConditionalState(
    "sortBy",
    config.defaultSortBy || ""
  );
  const [sortOrder, setSortOrder] = useConditionalState<"asc" | "desc">(
    "sortOrder",
    config.defaultSortOrder || "desc"
  );
  const [dateRange, setDateRange] = useConditionalState<{
    from: string;
    to: string;
  }>("dateRange", { from: "", to: "" });
  const visibilityStorageKey =
    config.persistColumnVisibility &&
    config.columnResizingTableId
      ? `tablecraft-column-visibility-${config.columnResizingTableId}`
      : null;
  const initialColumnVisibility = useMemo<Record<string, boolean>>(() => {
    const fallback = config.defaultColumnVisibility ?? {};
    if (!visibilityStorageKey) return fallback;
    try {
      const saved = JSON.parse(localStorage.getItem(visibilityStorageKey) ?? "null");
      return saved && typeof saved === "object" && !Array.isArray(saved) ? saved : fallback;
    } catch {
      return fallback;
    }
  }, [visibilityStorageKey]);
  const [columnVisibility, setColumnVisibility] = useConditionalState<
    Record<string, boolean>
  >("columnVisibility", initialColumnVisibility, { immediate: Boolean(visibilityStorageKey) });
  // The state above is only seeded once, so reload visibility when the storage key changes
  // (e.g. columnResizingTableId changes without a remount).
  const lastVisibilityKeyRef = useRef(visibilityStorageKey);
  useEffect(() => {
    if (lastVisibilityKeyRef.current === visibilityStorageKey) return;
    lastVisibilityKeyRef.current = visibilityStorageKey;
    if (visibilityStorageKey) setColumnVisibility(initialColumnVisibility);
  }, [visibilityStorageKey, initialColumnVisibility, setColumnVisibility]);
  const [columnFilters, setColumnFilters] = useConditionalState<
    Array<{ id: string; value: unknown }>
  >("columnFilters", []);

  // ─── Internal state ───
  const [isLoading, setIsLoading] = useState(true);
  const [isError, setIsError] = useState(false);
  const [error, setError] = useState<Error | null>(null);
  const [result, setResult] = useState<QueryResult<T> | null>(null);
  const [adapterRevision, setAdapterRevision] = useState(0);
  const [pendingRows, setPendingRows] = useState(0);
  const [isPageComplete, setIsPageComplete] = useState(true);
  const [loadMoreError, setLoadMoreError] = useState<Error | null>(null);
  const [retryCount, setRetryCount] = useState(0);
  const lastRetryRef = useRef(retryCount);
  const shownParamsRef = useRef<QueryParams | null>(null);
  const pageDataRef = useRef<Promise<T[]>>(Promise.resolve([]));

  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    if (!adapter.subscribe) return;
    return adapter.subscribe(() => setAdapterRevision((revision) => revision + 1));
  }, [adapter]);

  // ─── Build query params ───
  const queryParams = useMemo<QueryParams>(
    () => ({
      page,
      pageSize,
      search: preprocessSearch(search),
      sort: sortBy,
      sortOrder,
      filters: columnFilters.reduce((acc, curr) => {
        acc[curr.id] = { operator: "eq", value: curr.value };
        return acc;
      }, {} as Record<string, any>),
      dateRange: { from: dateRange.from, to: dateRange.to },
    }),
    [page, pageSize, search, sortBy, sortOrder, dateRange, columnFilters]
  );

  // ─── Fetch data on param change ───
  useEffect(() => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    const isRetry = lastRetryRef.current !== retryCount;
    lastRetryRef.current = retryCount;
    // Refreshing the rows on screen: swap them once complete instead of shrinking to the first few.
    const keepRows = Boolean(result) && shownParamsRef.current === queryParams &&
      (isRetry || Boolean(config.keepPreviousData));

    const fetchData = async (): Promise<T[]> => {
      let hasPartial = keepRows && isRetry;
      try {
        // When keepPreviousData is on and we already have rows, skip the
        // skeleton flash — render the prior data until the new query resolves.
        if (!(result && (config.keepPreviousData || isRetry))) {
          setIsLoading(true);
        }
        setLoadMoreError(null);
        const loaded = progressive && queryParams.pageSize > FIRST_BATCH_SIZE
          ? await loadPage<T>({
            adapter,
            params: queryParams,
            signal: controller.signal,
            getRowId: (row) => {
              const id = row[idField];
              return id === undefined || id === null ? undefined : String(id);
            },
            onPartial: (partial) => {
              if (keepRows) return;
              hasPartial = true;
              shownParamsRef.current = queryParams;
              setResult(partial.result);
              setPendingRows(partial.pendingRows);
              setIsPageComplete(false);
              setIsError(false);
              setError(null);
              setIsLoading(false);
            },
          })
          : await adapter.query(queryParams, { signal: controller.signal });
        // Stale-response guard: if this effect was superseded (param changed,
        // unmount, etc.) while the await was pending, drop the result so it
        // can't overwrite newer table state. Adapters that honour the signal
        // will already have thrown AbortError; this catches the rest.
        if (controller.signal.aborted) return loaded.data;
        shownParamsRef.current = queryParams;
        setResult(loaded);
        setPendingRows(0);
        setIsPageComplete(true);
        setIsError(false);
        setError(null);
        return loaded.data;
      } catch (err) {
        const failure = err instanceof Error ? err : new Error("Unknown error");
        if (failure.name !== "AbortError" && !controller.signal.aborted) {
          if (hasPartial) {
            // Keep the rows already shown; the table offers a retry for the rest.
            setLoadMoreError(failure);
          } else {
            setIsError(true);
            setError(failure);
          }
        }
        throw failure;
      } finally {
        if (!controller.signal.aborted) {
          setIsLoading(false);
        }
      }
    };

    const pageData = fetchData();
    // Errors are already in state; this only stops an "unhandled rejection" when nobody exports.
    pageData.catch(() => undefined);
    pageDataRef.current = pageData;

    return () => {
      controller.abort();
      if (abortRef.current === controller) {
        abortRef.current = null;
      }
    };
  }, [adapter, adapterRevision, queryParams, progressive, idField, retryCount]);

  const retryLoad = useCallback(() => setRetryCount((count) => count + 1), []);
  const getPageData = useCallback(() => pageDataRef.current, []);

  // ─── Validate page when total pages changes ───
  useEffect(() => {
    const totalPages = result?.meta.totalPages ?? 0;
    const countMode = result?.meta?.countMode;
    // Don't auto-reset page if we are in estimated mode or if totalPages is 0 (which might mean unknown)
    if (countMode !== 'estimated' && totalPages > 0 && page > totalPages) {
      setPage(1);
    }
  }, [result?.meta.totalPages, result?.meta?.countMode, page, setPage]);

  // ─── Reset to page 1 when filters change ───
  const prevFiltersRef = useRef(columnFilters);
  useEffect(() => {
    const changed =
      JSON.stringify(prevFiltersRef.current) !== JSON.stringify(columnFilters);
    if (changed && page !== 1) {
      setPage(1);
    }
    prevFiltersRef.current = columnFilters;
  }, [columnFilters, page, setPage]);

  // ─── Memoized return ───
  const data = useMemo(() => result?.data ?? [], [result]);
  const meta = useMemo(() => {
    if (!result?.meta) {
      return { total: 0, page: 1, pageSize: 10, totalPages: 0 };
    }

    const m = result.meta;
    let totalPages = m.totalPages ?? 0;

    // Calculate total pages from total count if available
    if ((m.total ?? 0) > 0 && m.pageSize > 0) {
      const calculated = Math.ceil((m.total ?? 0) / m.pageSize);
      if (calculated > totalPages) {
        totalPages = calculated;
      }
    }

    // If countMode is estimated and totalPages is 0, use -1 to indicate unknown total pages.
    // This enables the "Next" button in the pagination controls.
    if (m.countMode === "estimated" && totalPages === 0) {
      totalPages = -1;
    }

    return {
      ...m,
      totalPages,
    };
  }, [result]);

  // Wrapper setters that cast away the Promise return type for simpler consumer API
  const wrappedSetPage = useCallback(
    (v: number | ((prev: number) => number)) => { setPage(v); },
    [setPage]
  );
  const wrappedSetPageSize = useCallback(
    (v: number | ((prev: number) => number)) => { setPageSize(v); },
    [setPageSize]
  );
  const wrappedSetSearch = useCallback(
    (v: string | ((prev: string) => string)) => { setSearch(v); if (config.resetPageOnFilterChange) setPage(1); },
    [setSearch, setPage, config.resetPageOnFilterChange]
  );
  const wrappedSetSortBy = useCallback(
    (v: string | ((prev: string) => string)) => { setSortBy(v); },
    [setSortBy]
  );
  const wrappedSetSortOrder = useCallback(
    (v: "asc" | "desc" | ((prev: "asc" | "desc") => "asc" | "desc")) => { setSortOrder(v); },
    [setSortOrder]
  );
  const wrappedSetDateRange = useCallback(
    (v: { from: string; to: string } | ((prev: { from: string; to: string }) => { from: string; to: string })) => { setDateRange(v); if (config.resetPageOnFilterChange) setPage(1); },
    [setDateRange, setPage, config.resetPageOnFilterChange]
  );
  const wrappedSetColumnVisibility = useCallback(
    (v: Record<string, boolean> | ((prev: Record<string, boolean>) => Record<string, boolean>)) => {
      const next = typeof v === "function" ? v(columnVisibility) : v;
      setColumnVisibility(next);
      if (!visibilityStorageKey) return;
      try {
        localStorage.setItem(visibilityStorageKey, JSON.stringify(next));
      } catch {
        // The table still works when storage is unavailable.
      }
    },
    [columnVisibility, setColumnVisibility, visibilityStorageKey]
  );
  const resetColumnVisibility = useCallback(() => {
    const fallback = config.defaultColumnVisibility ?? {};
    setColumnVisibility(fallback);
    if (!config.columnResizingTableId) return;
    try {
      localStorage.removeItem(
        `tablecraft-column-visibility-${config.columnResizingTableId}`
      );
    } catch {
      // The table still works when storage is unavailable.
    }
  }, [setColumnVisibility, config.defaultColumnVisibility, config.columnResizingTableId]);
  const wrappedSetColumnFilters = useCallback(
    (v: Array<{ id: string; value: unknown }> | ((prev: Array<{ id: string; value: unknown }>) => Array<{ id: string; value: unknown }>)) => { setColumnFilters(v); },
    [setColumnFilters]
  );

  return {
    data,
    meta,
    isLoading,
    isError,
    error,
    pendingRows,
    isPageComplete,
    loadMoreError,
    retryLoad,
    getPageData,
    page,
    pageSize,
    search,
    sortBy,
    sortOrder,
    dateRange,
    columnVisibility,
    columnFilters,
    setPage: wrappedSetPage,
    setPageSize: wrappedSetPageSize,
    setSearch: wrappedSetSearch,
    setSortBy: wrappedSetSortBy,
    setSortOrder: wrappedSetSortOrder,
    setDateRange: wrappedSetDateRange,
    setColumnVisibility: wrappedSetColumnVisibility,
    resetColumnVisibility,
    setColumnFilters: wrappedSetColumnFilters,
  };
}
