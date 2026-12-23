import type {
  Row,
  ColumnDef,
  ColumnResizeMode,
  ColumnSizingState,
  SortingState,
  ColumnFiltersState,
  VisibilityState,
  ColumnPinningState,
  ExpandedState,
  GroupingState,
} from "@tanstack/react-table-v8";
import {
  flexRender,
  getCoreRowModel,
  getFilteredRowModel,
  getPaginationRowModel,
  getSortedRowModel,
  getFacetedRowModel,
  getFacetedUniqueValues,
  getExpandedRowModel,
  getGroupedRowModel,
  useReactTable,
} from "@tanstack/react-table-v8";
import React, { useEffect, useCallback, useMemo, useRef, useState } from "react";
import { AlertCircle } from "lucide-react";
import { Checkbox } from "./components/checkbox";
import { ExpandIcon, GroupRowChevron, GroupRowBadge } from "./expand-icon";
import { cn } from "./utils/cn";

import type { DataTableProps, ExportableData, TableContext, ExportConfig } from "./types";
import { useTableConfig } from "./core/table-config";
import { useTableData } from "./core/use-table-data";
import { useTableColumnResize } from "./core/use-column-resize";
import { useAutoColumns } from "./auto/use-auto-columns";
import { DataTablePagination } from "./pagination";
import { DataTableToolbar } from "./toolbar";
import { DataTableResizer } from "./resizer";
import { LoadStatus } from "./load-status";
import {
  BodyRows,
  resolveVirtualization,
  skeletonRowCount,
  type VirtualRowProps,
} from "./virtual-rows";
import {
  applyPinningChange,
  getPinnedCellProps,
  isActionsColumnId,
  isSystemColumnId,
  orderedVisibleDataIds,
  pinUserChoice,
  readUserPins,
  releaseUserPin,
  resolveColumnPinning,
  writeUserPins,
  type UserPins,
} from "./utils/column-pinning";
import {
  extractDefaultColumnSizes,
  initializeColumnSizes,
  trackColumnResizing,
  cleanupColumnResizing,
} from "./utils/column-sizing";

const SYSTEM_COLUMN_IDS = new Set(["__expand", "select", "__actions"]);

function getColumnDefId<T>(col: ColumnDef<T, unknown>): string | undefined {
  if (typeof col.id === "string" && col.id.length > 0) return col.id;
  const accessorKey = (col as { accessorKey?: unknown }).accessorKey;
  if (typeof accessorKey === "string" && accessorKey.length > 0) {
    return accessorKey.replace(/\./g, "_");
  }
  // TanStack falls back to the header string when an accessorFn column has no id.
  const header = (col as { header?: unknown }).header;
  if (typeof header === "string" && header.length > 0) return header;
  return undefined;
}

function isPendingColumnsOnly(ids: readonly string[]): boolean {
  return ids.length === 0 || (ids.length === 1 && ids[0] === "__pending");
}

function reconcileColumnOrder(
  candidateOrder: readonly string[],
  dataColumnIds: readonly string[],
  flags: { hasExpand: boolean; hasSelect: boolean; hasActions: boolean },
): string[] {
  const hasRealColumns = !isPendingColumnsOnly(dataColumnIds);
  const validSet = new Set(dataColumnIds);
  const seen = new Set<string>();
  const dataOrder: string[] = [];

  for (const id of candidateOrder) {
    if (SYSTEM_COLUMN_IDS.has(id) || seen.has(id)) continue;
    if (hasRealColumns && !validSet.has(id)) continue;
    seen.add(id);
    dataOrder.push(id);
  }

  if (hasRealColumns) {
    for (const id of dataColumnIds) {
      if (!seen.has(id)) {
        seen.add(id);
        dataOrder.push(id);
      }
    }
  }

  if (dataOrder.length === 0) {
    return [];
  }

  const result: string[] = [];
  if (flags.hasExpand) result.push("__expand");
  if (flags.hasSelect) result.push("select");
  result.push(...dataOrder);
  if (flags.hasActions) result.push("__actions");
  return result;
}

/**
 * Applies a partial order (e.g. from the View menu, which only lists hideable
 * accessor columns) to the full current order. Columns that are not part of the
 * partial order keep their current slots instead of being moved to the end.
 */
function applyPartialColumnOrder(
  currentOrder: string[],
  partialOrder: string[]
): string[] {
  if (currentOrder.length === 0 || partialOrder.length === 0) return partialOrder;
  const currentSet = new Set(currentOrder);
  if (!partialOrder.every((id) => currentSet.has(id))) return partialOrder;
  const partialSet = new Set(partialOrder);
  if (partialSet.size === currentSet.size) return partialOrder;
  let next = 0;
  return currentOrder.map((id) => (partialSet.has(id) ? partialOrder[next++] : id));
}

/** Validate that an adapter returned exactly the selected row IDs. */
export function validateSelectedRows<T extends Record<string, unknown>>(
  rows: T[],
  selectedIds: ReadonlySet<string>,
  idField: keyof T,
): T[] {
  const returnedIds = rows.map((row) => String(row[idField]));
  const returnedIdSet = new Set(returnedIds);
  const missingIds = [...selectedIds].filter((id) => !returnedIdSet.has(id));
  const unexpectedIds = [...returnedIdSet].filter((id) => !selectedIds.has(id));
  const counts = new Map<string, number>();
  for (const id of returnedIds) counts.set(id, (counts.get(id) ?? 0) + 1);
  const duplicateIds = [...counts]
    .filter(([, count]) => count > 1)
    .map(([id]) => id);
  if (missingIds.length || unexpectedIds.length || duplicateIds.length) {
    throw new Error(
      "Adapter returned an invalid selected-row set. " +
      `Missing IDs: ${missingIds.join(", ") || "none"}; ` +
      `unexpected IDs: ${unexpectedIds.join(", ") || "none"}; ` +
      `duplicate IDs: ${duplicateIds.join(", ") || "none"}`,
    );
  }
  return rows;
}

/** Render a TableCraft table with its TanStack Table v8 backend. */
export function DataTable<T extends Record<string, unknown>>(props: DataTableProps<T>) {
  return <DataTableView {...props} useTable={useReactTable} />;
}

interface DataTableViewProps<T extends Record<string, unknown>> extends DataTableProps<T> {
  useTable: typeof useReactTable<T>;
}

/** Render the shared table view with the backend selected by its entry point. */
export function DataTableView<T extends Record<string, unknown>>({
  useTable,
  adapter,
  columns: manualColumns,
  renderers,
  config: configOverrides,
  exportConfig,
  idField = "id" as keyof T,
  onRowClick,
  getRowClassName,
  hiddenColumns,
  defaultColumnOrder,
  startToolbarContent,
  startToolbarPlacement,
  endToolbarContent,
  endToolbarPlacement,
  toolbarContent,
  renderToolbar,
  className,
  pageSizeOptions: pageSizeOptionsProp,
  columnOverrides,
  actions,
  renderSubRow,
  getRowCanExpand,
  getSubRows,
  rowGrouping,
  rowGroupingConfig,
  onRowGroupExpand,
  onRowExpand,
  groupingRef,
}: DataTableViewProps<T>) {
  const tableConfig = useTableConfig(configOverrides);

  const tableId = tableConfig.columnResizingTableId || "tablecraft-default";

  // ─── Virtualization (opt-in) ───
  const virtualization = resolveVirtualization(tableConfig.virtualization);
  const isVirtualized = virtualization !== null;

  // ─── Core data hook ───
  const {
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
    columnVisibility: urlColumnVisibility,
    setPage,
    setPageSize,
    setSearch,
    setSortBy,
    setSortOrder,
    setDateRange,
    setColumnVisibility: setUrlColumnVisibility,
    resetColumnVisibility,
  } = useTableData(adapter, tableConfig, {
    // Groups and trees need the whole page before their rows can be laid out.
    progressive: Boolean(virtualization?.progressiveLoading) && !rowGrouping?.length && !getSubRows,
    idField,
  });

  // ─── Auto-columns from metadata ───
  const {
    columns: autoColumns,
    metadata,
    isLoadingMeta,
  } = useAutoColumns(adapter, manualColumns, renderers);

  // Dynamically determine if date filter should be enabled
  const dateFilterEnabled = useMemo(() => {
    // 1. Explicit override takes precedence
    if (configOverrides?.enableDateFilter !== undefined) {
      return configOverrides.enableDateFilter;
    }
    // 2. Fallback to metadata capability
    return !!metadata?.dateRangeColumn;
  }, [configOverrides?.enableDateFilter, metadata?.dateRangeColumn]);

  const effectiveConfig = useMemo(() => ({
    ...tableConfig,
    enableDateFilter: dateFilterEnabled,
  }), [tableConfig, dateFilterEnabled]);

  // ─── Table context ref (for column override & action closures) ───
  // Using a ref so memoized column cells always read the latest context
  // without needing to be in the dependency array.
  const tableContextRef = useRef<TableContext<T>>({
    selectedRows: [],
    selectedIds: [],
    totalSelected: 0,
    search: "",
    dateRange: { from: "", to: "" },
    allData: [],
  });

  // ─── Row grouping aggregation map ───
  const aggregationFns = useMemo(() => {
    if (!rowGrouping?.length || !rowGroupingConfig?.aggregations) return {} as Record<string, string>;
    return rowGroupingConfig.aggregations as Record<string, string>;
  }, [rowGrouping, rowGroupingConfig]);

  // ─── Apply column overrides & inject action column ───
  const resolvedColumns = useMemo(() => {
    // Start with auto-generated or manual columns
    let cols = [...autoColumns];

    // Prepend selection column if enabled
    if (tableConfig.enableRowSelection) {
      const selectColumn: ColumnDef<T, unknown> = {
        id: "select",
        size: 40,
        minSize: 40,
        maxSize: 40,
        header: ({ table }) => (
          <Checkbox
            checked={
              (table.getIsAllPageRowsSelected() && !!table.getRowModel().rows.length) ||
              (table.getIsSomePageRowsSelected() && "indeterminate")
            }
            onCheckedChange={(value) => {
              table.toggleAllPageRowsSelected(!!value);
              selectRestRef.current = value && !isPageCompleteRef.current
                ? new Set(table.getRowModel().rows.map((row) => row.id))
                : null;
            }}
            aria-label="Select all"
            className="translate-y-[2px]"
          />
        ),
        cell: ({ row }) => (
          row.getIsGrouped() ? null : (
            <Checkbox
              checked={row.getIsSelected()}
              onCheckedChange={(value) => row.toggleSelected(!!value)}
              aria-label="Select row"
              className="translate-y-[2px]"
            />
          )
        ),
        enableSorting: false,
        enableHiding: false,
        enableResizing: false,
      };
      cols = [selectColumn, ...cols];
    }

    // Prepend expand column if renderSubRow is provided
    // (Doing this after selectColumn ensures __expand is at index 0 and select is at index 1)
    if (renderSubRow) {
      const expandColumn: ColumnDef<T, unknown> = {
        id: "__expand",
        size: 40,
        minSize: 40,
        maxSize: 40,
        enableResizing: false,
        enableSorting: false,
        enableHiding: false,
        header: () => null,
        cell: ({ row }) => <ExpandIcon row={row} />,
      };
      cols = [expandColumn, ...cols];
    }

    // Inject aggregation functions for row grouping
    const aggKeys = Object.keys(aggregationFns);
    if (aggKeys.length > 0) {
      cols = cols.map((col) => {
        const accessorKeyForAgg = (col as { accessorKey?: string }).accessorKey;
        if (accessorKeyForAgg && aggregationFns[accessorKeyForAgg]) {
          col = { ...col, aggregationFn: aggregationFns[accessorKeyForAgg] } as typeof col;
        }
        return col;
      });
    }

    // Apply columnOverrides: replace cell renderer for matching columns
    if (columnOverrides) {
      cols = cols.map((col) => {
        const accessorKey = (col as { accessorKey?: string }).accessorKey;
        // Skip columns without accessorKey (e.g., selection, actions, group columns)
        if (!accessorKey || !(accessorKey in columnOverrides)) return col;
        const overrideFn = columnOverrides[accessorKey as keyof T];
        if (!overrideFn) return col;
        return {
          ...col,
          cell: ({ getValue, row }: { getValue: () => unknown; row: { original: T } }) => {
            return overrideFn({
              value: getValue() as T[keyof T],
              row: row.original,
              table: tableContextRef.current,
            });
          },
        };
      });
    }

    // Append action column if actions prop is provided
    if (actions) {
      const actionColumn: ColumnDef<T, unknown> = {
        id: "__actions",
        header: () => null,
        cell: ({ row }) => row.getIsGrouped() ? null :
          actions({
            row: row.original,
            table: tableContextRef.current,
          }),
        enableSorting: false,
        enableHiding: false,
        enableResizing: false,
        size: 48,
        maxSize: 48,
      };
      cols = [...cols, actionColumn];
    }

    return cols;
  }, [autoColumns, tableConfig.enableRowSelection, columnOverrides, actions, renderSubRow, aggregationFns]);

  // ─── Column resize ───
  const { columnSizing, setColumnSizing, resetColumnSizing } =
    useTableColumnResize(tableId, tableConfig.enableColumnResizing);

  // ─── Row selection ───
  const [rowSelection, setRowSelection] = useState<Record<string, boolean>>({});

  // "Select all" while the page is still loading also covers the rows that arrive later. Holds the
  // ids that were already there, so unticking one of those is respected; null when it is off.
  const selectRestRef = useRef<Set<string> | null>(null);
  const isPageCompleteRef = useRef(isPageComplete);
  isPageCompleteRef.current = isPageComplete;
  useEffect(() => {
    selectRestRef.current = null;
  }, [adapter, page, pageSize, search, sortBy, sortOrder, dateRange]);
  useEffect(() => {
    const known = selectRestRef.current;
    if (!known) return;
    const arrived = data.map((row) => String(row[idField])).filter((id) => !known.has(id));
    selectRestRef.current = isPageComplete ? null : new Set([...known, ...arrived]);
    if (arrived.length === 0) return;
    setRowSelection((current) => {
      const next = { ...current };
      for (const id of arrived) next[id] = true;
      return next;
    });
  }, [data, isPageComplete, idField]);

  // ─── Expanded state ───
  const [expanded, setExpanded] = useState<ExpandedState>(() => {
    // Only honour config.defaultExpanded when the consumer explicitly provided it.
    // defaultConfig.defaultExpanded is `false`, so checking the merged
    // tableConfig value would always shadow the rowGroupingConfig path below.
    if (configOverrides?.defaultExpanded !== undefined) {
      if (configOverrides.defaultExpanded === false) return {};
      return configOverrides.defaultExpanded as ExpandedState;
    }
    // Row grouping default
    if (rowGroupingConfig?.defaultExpanded) return true;
    return {};
  });

  // ─── Row grouping state ───
  const [grouping, setGrouping] = useState<GroupingState>(
    () => rowGrouping ?? []
  );
  const previousGroupingPropRef = useRef<readonly string[]>(rowGrouping ?? []);

  // Sync grouping state if rowGrouping prop changes
  useEffect(() => {
    const next = rowGrouping ?? [];
    const previous = previousGroupingPropRef.current;
    if (
      previous.length === next.length &&
      previous.every((column, index) => column === next[index])
    ) {
      return;
    }
    previousGroupingPropRef.current = [...next];
    setGrouping(next);
    setExpanded({});
    prevExpandedIdsRef.current = new Set();
  });

  // ─── Dev warning: manualPagination + rowGrouping conflict ───
  // The table internally sets manualPagination:true, so the adapter returns
  // one page of rows at a time.  Client-side grouping (getGroupedRowModel)
  // then groups ONLY those rows, so any group whose members span multiple
  // pages will appear as separate partial groups with wrong leaf counts on
  // each page.
  useEffect(() => {
    const NODE_ENV = (globalThis as { process?: { env?: { NODE_ENV?: string } } })
      .process?.env?.NODE_ENV;
    if (
      NODE_ENV !== "production" &&
      rowGrouping?.length &&
      tableConfig.enablePagination
    ) {
      console.warn(
        "[TableCraft] Row grouping + pagination: groups may be split across pages. " +
        "Consider setting config={{ enablePagination: false }} or using a large pageSize when rowGrouping is active."
      );
    }
  }, [rowGrouping, tableConfig.enablePagination]);

  // ─── Fire onRowGroupExpand / onRowExpand callbacks ───
  const prevExpandedIdsRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    const wantsGroup = !!onRowGroupExpand && !!rowGrouping?.length;
    const wantsTree = !!onRowExpand;
    if ((!wantsGroup && !wantsTree) || !tableRef.current) {
      prevExpandedIdsRef.current = new Set();
      return;
    }
    const tableInstance = tableRef.current;
    const candidateRows = rowGrouping?.length
      ? tableInstance.getGroupedRowModel().flatRows
      : tableInstance.getCoreRowModel().flatRows;
    const candidates = new Map(candidateRows.map((row) => [row.id, row]));
    const currentIds = new Set<string>();
    if (expanded === true) {
      for (const row of candidateRows) {
        if (row.getCanExpand()) currentIds.add(row.id);
      }
    } else {
      for (const [rowId, isOpen] of Object.entries(expanded)) {
        if (isOpen && candidates.has(rowId)) currentIds.add(rowId);
      }
    }
    const previousIds = prevExpandedIdsRef.current;

    const fire = (rowId: string, isExpanded: boolean) => {
      try {
        const row = candidates.get(rowId) ?? tableInstance.getRow(rowId);
        if (!row) return;
        if (row.getIsGrouped()) {
          if (wantsGroup) {
            onRowGroupExpand!({
              columnId: row.groupingColumnId ?? "",
              value: row.groupingValue,
              isExpanded,
              depth: row.depth,
            });
          }
        } else if (wantsTree) {
          onRowExpand!({
            row: row.original,
            rowId: row.id,
            depth: row.depth,
            isExpanded,
          });
        }
      } catch { /* row may not exist */ }
    };

    for (const rowId of currentIds) {
      if (!previousIds.has(rowId)) fire(rowId, true);
    }
    for (const rowId of previousIds) {
      if (!currentIds.has(rowId) && candidates.has(rowId)) fire(rowId, false);
    }
    prevExpandedIdsRef.current = currentIds;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [expanded]);

  // ─── Column order ───
  const [columnOrder, setColumnOrder] = useState<string[]>([]);
  const columnOrderRef = useRef<string[]>(columnOrder);
  columnOrderRef.current = columnOrder;
  const savedColumnOrderRef = useRef<string[] | null>(null);
  const loadedOrderTableIdRef = useRef<string | null>(null);

  const dataColumnIds = useMemo(() => {
    const ids: string[] = [];
    for (const col of resolvedColumns) {
      const id = getColumnDefId(col);
      if (id && !SYSTEM_COLUMN_IDS.has(id)) {
        ids.push(id);
      }
    }
    return ids;
  }, [resolvedColumns]);
  const dataColumnIdsRef = useRef<string[]>(dataColumnIds);
  dataColumnIdsRef.current = dataColumnIds;
  const dataColumnIdsKey = dataColumnIds.join("\0");

  /**
   * Pins system columns to fixed positions regardless of what order is stored or passed:
   * - '__expand' always first (if renderSubRow is provided)
   * - 'select' always second (if row selection is enabled)
   * - '__actions' always last (if actions column is present)
   * Reconciles stale/removed columns and appends newly introduced columns before '__actions'.
   */
  const normalizeColumnOrder = useCallback((order: readonly string[]): string[] => {
    return reconcileColumnOrder(order, dataColumnIdsRef.current, {
      hasExpand: Boolean(renderSubRow),
      hasSelect: Boolean(tableConfig.enableRowSelection),
      hasActions: Boolean(actions),
    });
  }, [tableConfig.enableRowSelection, actions, renderSubRow]);

  // Load saved column order once per tableId and reconcile whenever columns load/change.
  useEffect(() => {
    if (loadedOrderTableIdRef.current !== tableId) {
      loadedOrderTableIdRef.current = tableId;
      savedColumnOrderRef.current = null;
      try {
        const saved = localStorage.getItem(`tablecraft-column-order-${tableId}`);
        if (saved) {
          const parsed = JSON.parse(saved);
          if (Array.isArray(parsed) && parsed.every((item: unknown) => typeof item === "string")) {
            savedColumnOrderRef.current = parsed;
          }
        }
      } catch {
        // ignore invalid saved JSON
      }
    }

    if (isPendingColumnsOnly(dataColumnIdsRef.current)) {
      return;
    }

    const base = savedColumnOrderRef.current
      ?? (defaultColumnOrder && defaultColumnOrder.length > 0 ? defaultColumnOrder : null);
    const next = base ? normalizeColumnOrder(base) : [];
    const prev = columnOrderRef.current;
    if (prev.length !== next.length || prev.some((id, idx) => id !== next[idx])) {
      columnOrderRef.current = next;
      setColumnOrder(next);
    }
  }, [tableId, dataColumnIdsKey, defaultColumnOrder, normalizeColumnOrder]);

  // ─── Sorting state for TanStack ───
  const sorting: SortingState = useMemo(
    () => (sortBy ? [{ id: sortBy, desc: sortOrder === "desc" }] : []),
    [sortBy, sortOrder]
  );

  // ─── Merge hiddenColumns with column visibility ───
  const effectiveColumnVisibility = useMemo(() => {
    const base = { ...urlColumnVisibility };
    if (hiddenColumns?.length) {
      for (const col of hiddenColumns) {
        base[String(col)] = false;
      }
    }
    return base;
  }, [urlColumnVisibility, hiddenColumns]);

  // ─── Selection helpers ───
  const totalSelectedItems = useMemo(
    () => Object.keys(rowSelection).length,
    [rowSelection]
  );

  const clearSelection = useCallback(() => {
    selectRestRef.current = null;
    setRowSelection({});
  }, []);

  const handleSetSearch = useCallback(
    (v: string | ((prev: string) => string)) => {
      setRowSelection({});
      setSearch(v);
    },
    [setSearch]
  );

  // When getSubRows is provided, flatten the tree so export and selection
  // can reach every node, not just the top-level rows the adapter returned.
  const flattenTree = useCallback((rows: T[]): T[] => {
    if (!getSubRows) return rows;
    const result: T[] = [];
    const walk = (nodes: T[]) => {
      for (const node of nodes) {
        result.push(node);
        const children = getSubRows(node);
        if (children?.length) walk(children as T[]);
      }
    };
    walk(rows);
    return result;
  }, [getSubRows]);

  const getSelectedItems = useCallback(async () => {
    if (totalSelectedItems === 0) return [];

    const selectedIds = new Set(Object.keys(rowSelection));
    let pageRows = data;
    const known = selectRestRef.current;
    if (known) {
      // "Select all" was used before the page finished loading: wait for the rest of it.
      pageRows = await getPageData();
      for (const row of pageRows) {
        const id = String(row[idField]);
        if (!known.has(id)) selectedIds.add(id);
      }
    }
    const allRows = flattenTree(pageRows);
    const itemsOnPage = allRows.filter((item) => selectedIds.has(String(item[idField])));
    const idsOnPage = new Set(itemsOnPage.map((item) => String(item[idField])));
    const idsToFetch = [...selectedIds].filter((id) => !idsOnPage.has(id));

    if (idsToFetch.length === 0) {
      return itemsOnPage;
    }

    if (!adapter.queryByIds) {
      throw new Error(
        `Cannot export ${selectedIds.size} selected rows: ${idsToFetch.length} ` +
        "rows are not loaded and this adapter does not support queryByIds",
      );
    }

    // Cross-page export: fetch ALL selected IDs sorted via the backend.
    const fetchedAllSorted = await adapter.queryByIds([...selectedIds], { sortBy, sortOrder });
    return validateSelectedRows(fetchedAllSorted, selectedIds, idField);
  }, [data, rowSelection, totalSelectedItems, adapter, idField, sortBy, sortOrder, flattenTree, getPageData]);

  const getAllItems = useCallback((): T[] => flattenTree(data), [data, flattenTree]);
  // Export waits for the page being loaded, so it never saves half a page or the previous one.
  const getPageItems = useCallback(
    async (): Promise<T[]> => flattenTree(await getPageData()),
    [getPageData, flattenTree]
  );

  // ─── Pagination state for TanStack ───
  const pagination = useMemo(
    () => ({ pageIndex: page - 1, pageSize }),
    [page, pageSize]
  );

  // ─── Event handlers ───
  const handleSortingChange = useCallback(
    (updaterOrValue: SortingState | ((prev: SortingState) => SortingState)) => {
      const newSorting =
        typeof updaterOrValue === "function"
          ? updaterOrValue(sorting)
          : updaterOrValue;

      if (newSorting.length > 0) {
        setSortBy(newSorting[0].id);
        setSortOrder(newSorting[0].desc ? "desc" : "asc");
      }
    },
    [sorting, setSortBy, setSortOrder]
  );

  const handlePaginationChange = useCallback(
    (
      updaterOrValue:
        | { pageIndex: number; pageSize: number }
        | ((prev: { pageIndex: number; pageSize: number }) => {
          pageIndex: number;
          pageSize: number;
        })
    ) => {
      const newPagination =
        typeof updaterOrValue === "function"
          ? updaterOrValue({ pageIndex: page - 1, pageSize })
          : updaterOrValue;

      if (newPagination.pageSize !== pageSize) {
        setPageSize(newPagination.pageSize);
        setPage(1);
        return;
      }

      if (newPagination.pageIndex + 1 !== page) {
        setPage(newPagination.pageIndex + 1);
      }
    },
    [page, pageSize, setPage, setPageSize]
  );

  const handleColumnSizingChange = useCallback(
    (
      updaterOrValue:
        | ColumnSizingState
        | ((prev: ColumnSizingState) => ColumnSizingState)
    ) => {
      if (typeof updaterOrValue === "function") {
        setColumnSizing((current: ColumnSizingState) => updaterOrValue(current));
      } else {
        setColumnSizing(updaterOrValue);
      }
    },
    [setColumnSizing]
  );

  const handleColumnOrderChange = useCallback(
    (updaterOrValue: string[] | ((prev: string[]) => string[])) => {
      const raw =
        typeof updaterOrValue === "function"
          ? updaterOrValue(columnOrderRef.current)
          : updaterOrValue;
      // An empty current order means "natural order"; expand it so a partial
      // order from the View menu can be merged slot by slot.
      const currentOrder =
        columnOrderRef.current.length > 0
          ? columnOrderRef.current
          : normalizeColumnOrder(dataColumnIdsRef.current);
      const newOrder = normalizeColumnOrder(
        applyPartialColumnOrder(currentOrder, raw)
      );
      savedColumnOrderRef.current = newOrder;
      columnOrderRef.current = newOrder;
      setColumnOrder(newOrder);
      try {
        if (newOrder.length > 0) {
          localStorage.setItem(
            `tablecraft-column-order-${tableId}`,
            JSON.stringify(newOrder)
          );
        } else {
          localStorage.removeItem(`tablecraft-column-order-${tableId}`);
        }
      } catch {
        // ignore
      }
    },
    [tableId, normalizeColumnOrder]
  );

  // Note: Consumers must pass a stable reference for defaultColumnOrder
  // (hoist to module scope, use useMemo, or use the provided defaultColumnOrder<C>() helper)
  // so resetColumnOrder and downstream children are not recreated every render.
  const resetColumnOrder = useCallback(() => {
    savedColumnOrderRef.current = null;
    const resetTo =
      defaultColumnOrder && defaultColumnOrder.length > 0
        ? normalizeColumnOrder(defaultColumnOrder)
        : [];
    columnOrderRef.current = resetTo;
    setColumnOrder(resetTo);
    try {
      localStorage.removeItem(`tablecraft-column-order-${tableId}`);
    } catch {
      // ignore
    }
  }, [tableId, defaultColumnOrder, normalizeColumnOrder]);

  const resetColumnWidths = useCallback(() => {
    const defaults = extractDefaultColumnSizes(resolvedColumns as ColumnDef<T, unknown>[]);
    resetColumnSizing(defaults);
    setTimeout(() => window.dispatchEvent(new Event("resize")), 100);
  }, [resolvedColumns, resetColumnSizing]);

  // Pins are set up further down; the ref lets the layout reset clear them too.
  const resetPinsRef = useRef<(() => void) | null>(null);
  const resetTableLayout = useCallback(() => {
    resetColumnOrder();
    resetColumnVisibility();
    resetColumnWidths();
    resetPinsRef.current?.();
  }, [resetColumnOrder, resetColumnVisibility, resetColumnWidths]);

  // ─── Row click handler ───
  const handleRowClick = useCallback(
    (event: React.MouseEvent, rowData: T, rowIndex: number) => {
      const target = event.target as HTMLElement;
      if (
        target.closest(
          'button, a, input, select, textarea, [role="button"], [role="link"], ' +
          '[contenteditable="true"]'
        )
      ) {
        return;
      }
      onRowClick?.(rowData, rowIndex);
    },
    [onRowClick]
  );

  const isInteractiveTarget = useCallback((target: EventTarget | null) =>
    target instanceof HTMLElement && !!target.closest(
      'button, a, input, select, textarea, [role="button"], [role="link"], ' +
      '[contenteditable="true"]'
    ), []);

  // ─── Table container ref ───
  const tableContainerRef = useRef<HTMLDivElement>(null);

  // A new page, sort, search or date range starts at the top.
  const scrollKey = JSON.stringify([page, pageSize, search, sortBy, sortOrder, dateRange]);

  // ─── Table instance ref (for keyboard navigation) ───
  const tableRef = useRef<ReturnType<typeof useReactTable<T>> | null>(null);

  // ─── Keyboard navigation ───
  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent) => {
      if (!tableRef.current) return;
      const table = tableRef.current;
      if (
        (e.key === " " || e.key === "Enter") &&
        !(e.target as HTMLElement).matches(
          'input, button, [role="button"], [contenteditable="true"]'
        )
      ) {
        e.preventDefault();

        const focusedElement = document.activeElement;
        if (focusedElement) {
          // <tr> has *implicit* role="row" — getAttribute returns null for it,
          // so we match by tagName as well as an explicit role attribute.
          let rowElement: Element | null = null;
          if (
            focusedElement.tagName === "TR" ||
            focusedElement.getAttribute("role") === "row"
          ) {
            rowElement = focusedElement;
          } else if (focusedElement.getAttribute("role") === "gridcell") {
            rowElement =
              focusedElement.closest("tr") ??
              focusedElement.closest('[role="row"]');
          }

          if (rowElement) {
            const rowId =
              rowElement.getAttribute("data-row-index") || rowElement.id;
            if (rowId) {
              const rowIndex = Number.parseInt(rowId.replace(/^row-/, ""), 10);
              const row = table.getRowModel().rows[rowIndex];
              if (row) {
                if (row.getIsGrouped()) {
                  // Group rows toggle expansion; they are never selectable.
                  row.toggleExpanded();
                } else if (e.key === " ") {
                  row.toggleSelected();
                } else if (e.key === "Enter" && onRowClick) {
                  onRowClick(row.original as T, rowIndex);
                }
              }
            }
          }
        }
      }
    },
    [onRowClick]
  );

  // ─── Column pinning (opt-in, chosen from the View menu) ───
  // One data column left and one right. The checkbox stays first on the left, Actions last on the right.
  const pinningEnabled = Boolean(tableConfig.enableColumnPinning);
  const defaultPins = tableConfig.defaultPins;
  const defaultPinsKey = JSON.stringify(defaultPins ?? {});
  const defaultPinsRef = useRef(defaultPins);
  defaultPinsRef.current = defaultPins;
  // Saved choices win over the configured starting pins.
  const readPins = useCallback(
    (id: string): UserPins => ({ ...(defaultPins ?? {}), ...readUserPins(id) }),
    [defaultPinsKey]
  );
  const [userPins, setUserPins] = useState<UserPins>(() => (pinningEnabled ? readPins(tableId) : {}));
  const userPinsRef = useRef<UserPins>(userPins);
  userPinsRef.current = userPins;
  // The table whose saved pins are loaded; null while pinning is off.
  const pinTableIdRef = useRef(pinningEnabled ? tableId : null);
  useEffect(() => {
    // A different table id (route change without a remount), or pinning turned on later, loads the saved pins.
    const loadedId = pinningEnabled ? tableId : null;
    if (pinTableIdRef.current === loadedId) return;
    pinTableIdRef.current = loadedId;
    if (loadedId !== null) setUserPins(readPins(loadedId));
  }, [tableId, pinningEnabled, readPins]);

  // Opt-in colours, exposed as CSS variables that styles.css reads.
  const theme = tableConfig.theme;
  const themeVars = useMemo(() => {
    if (!theme) return undefined;
    const vars: Record<string, string> = {};
    if (theme.headerBackground) vars["--tc-header-bg"] = theme.headerBackground;
    if (theme.headerForeground) vars["--tc-header-fg"] = theme.headerForeground;
    if (theme.headerHoverBackground) vars["--tc-header-hover"] = theme.headerHoverBackground;
    if (theme.rowHoverBackground) vars["--tc-row-hover"] = theme.rowHoverBackground;
    if (theme.pinnedBackground) vars["--tc-pinned-bg"] = theme.pinnedBackground;
    return vars as React.CSSProperties;
  }, [theme]);

  // Pinning ignores every system column, including a user-defined "actions" column.
  const pinDataColumnIds = useMemo(
    () => dataColumnIds.filter((id) => !isSystemColumnId(id)),
    [dataColumnIds]
  );
  const orderedDataIds = useMemo(
    () => orderedVisibleDataIds(pinDataColumnIds, columnOrder, effectiveColumnVisibility),
    [pinDataColumnIds, columnOrder, effectiveColumnVisibility]
  );
  // The first data column in the table's own order (not the order a user dragged to): a code column styled by the app.
  const firstDataId = useMemo(() => {
    const visible = pinDataColumnIds.filter((id) => effectiveColumnVisibility[id] !== false);
    return defaultColumnOrder?.map(String).find((id) => visible.includes(id)) ?? visible[0];
  }, [pinDataColumnIds, effectiveColumnVisibility, defaultColumnOrder]);

  // Actions is the `actions` prop or a column the page added (id `__actions` or `actions`): always pinned right and last.
  const actionsColumnId = useMemo(
    () =>
      resolvedColumns.map((col) => col.id).find((id): id is string => typeof id === "string" && isActionsColumnId(id)) ??
      (actions ? "__actions" : undefined),
    [resolvedColumns, actions]
  );
  const columnPinning = useMemo<ColumnPinningState>(
    () =>
      resolveColumnPinning({
        dataIds: orderedDataIds,
        user: userPins,
        hasExpand: Boolean(renderSubRow),
        hasSelect: Boolean(tableConfig.enableRowSelection),
        hasActions: Boolean(actions),
        actionsId: actionsColumnId,
        pinSelect: tableConfig.pinSelectColumn ?? true,
        pinActions: tableConfig.pinActionsColumn ?? true,
      }),
    [
      orderedDataIds,
      userPins,
      renderSubRow,
      tableConfig.enableRowSelection,
      actions,
      actionsColumnId,
      tableConfig.pinSelectColumn,
      tableConfig.pinActionsColumn,
    ]
  );
  // A right data pin nobody chose (the default last column): phones may release it (`data-pin-default`).
  const defaultRightId = useMemo(() => {
    const id = columnPinning.right?.find((pinned) => !isSystemColumnId(pinned));
    return id !== undefined && userPins.right !== id ? id : undefined;
  }, [columnPinning, userPins]);
  const columnPinningRef = useRef(columnPinning);
  columnPinningRef.current = columnPinning;

  const commitUserPins = useCallback(
    (next: UserPins) => {
      userPinsRef.current = next;
      setUserPins(next);
      writeUserPins(tableId, next);
    },
    [tableId]
  );
  const handleColumnPinningChange = useCallback(
    (updaterOrValue: ColumnPinningState | ((prev: ColumnPinningState) => ColumnPinningState)) => {
      const previous = columnPinningRef.current;
      const next = typeof updaterOrValue === "function" ? updaterOrValue(previous) : updaterOrValue;
      commitUserPins(applyPinningChange(previous, next, userPinsRef.current));
    },
    [commitUserPins]
  );
  const releaseColumnPin = useCallback(
    (columnId: string) => {
      const next = releaseUserPin(userPinsRef.current, columnId);
      // The freed slot goes back to the configured starting pin, if any. When that is the hidden
      // column itself it is kept, so the pin returns once the column is shown again.
      for (const side of ["left", "right"] as const) {
        const configured = defaultPinsRef.current;
        if (!(side in next) && configured && side in configured) {
          next[side] = configured[side];
        }
      }
      if (next.left !== userPinsRef.current.left || next.right !== userPinsRef.current.right) commitUserPins(next);
    },
    [commitUserPins]
  );
  // Read lazily: `table` is created further down, so reading it here at render start would hit its temporal dead zone.
  resetPinsRef.current = pinningEnabled
    ? () => {
        const next: UserPins = { ...(defaultPinsRef.current ?? {}) };
        userPinsRef.current = next;
        setUserPins(next);
        writeUserPins(tableId, {});
      }
    : null;
  const pinColumn = useCallback(
    (columnId: string, side: "left" | "right" | false) => {
      commitUserPins(pinUserChoice(userPinsRef.current, columnPinningRef.current, columnId, side));
    },
    [commitUserPins]
  );
  const getPinnedSide = useCallback(
    (columnId: string): "left" | "right" | false =>
      columnPinningRef.current.left?.includes(columnId)
        ? "left"
        : columnPinningRef.current.right?.includes(columnId)
          ? "right"
          : false,
    []
  );
  const pinSizeOf = (columnId: string) => {
    const column = table.getColumn(columnId);
    return column && column.getIsVisible() ? column.getSize() : undefined;
  };
  // Every cell of a column gets the same props, so work them out once per render.
  const pinPropsCache = new Map<string, ReturnType<typeof getPinnedCellProps>>();
  const pinProps = (column: { id: string }) => {
    const cached = pinPropsCache.get(column.id);
    if (cached) return cached;
    const props = getPinnedCellProps(column, {
      enabled: pinningEnabled,
      pinning: columnPinning,
      sizeOf: pinSizeOf,
      firstDataId,
      defaultRightId,
      actionsSize: pinningEnabled && actionsColumnId ? (table.getColumn(actionsColumnId)?.getSize() ?? 48) : undefined,
    });
    pinPropsCache.set(column.id, props);
    return props;
  };

  // ─── Table instance ───
  const tableOptions = useMemo(
    () => ({
      data,
      columns: resolvedColumns,
      state: {
        sorting,
        columnVisibility: effectiveColumnVisibility,
        rowSelection,
        columnFilters: [] as ColumnFiltersState,
        pagination,
        columnSizing,
        columnOrder,
        expanded,
        grouping,
        ...(pinningEnabled ? { columnPinning } : {}),
      },
      meta: {
        isLoadingColumns: isLoadingMeta,
        releaseColumnPin: pinningEnabled ? releaseColumnPin : undefined,
        pinColumn: pinningEnabled ? pinColumn : undefined,
        getPinnedSide: pinningEnabled ? getPinnedSide : undefined,
      },
      enableColumnPinning: pinningEnabled,
      onColumnPinningChange: handleColumnPinningChange,
      columnResizeMode: "onChange" as ColumnResizeMode,
      onColumnSizingChange: handleColumnSizingChange,
      onColumnOrderChange: handleColumnOrderChange,
      pageCount: meta.totalPages ?? 0,
      enableRowSelection: (row: Row<T>) =>
        tableConfig.enableRowSelection && !row.getIsGrouped(),
      enableColumnResizing: tableConfig.enableColumnResizing,
      getRowId: (row: T) => String(row[idField]),
      manualPagination: true,
      manualSorting: true,
      manualFiltering: true,
      groupedColumnMode: false as const,
      getSubRows: getSubRows ? (row: T) => getSubRows(row) : undefined,
      onRowSelectionChange: setRowSelection,
      onSortingChange: handleSortingChange,
      onColumnVisibilityChange: setUrlColumnVisibility as (updater: VisibilityState | ((prev: VisibilityState) => VisibilityState)) => void,
      onPaginationChange: handlePaginationChange,
      // Row model pipeline — must follow TanStack v8 order:
      // Core → Filtered → Grouped → Sorted → Expanded → Pagination
      getCoreRowModel: getCoreRowModel<T>(),
      getFilteredRowModel: getFilteredRowModel<T>(),
      getGroupedRowModel: rowGrouping?.length ? getGroupedRowModel() : undefined,
      getSortedRowModel: getSortedRowModel<T>(),
      getFacetedRowModel: getFacetedRowModel<T>(),
      getFacetedUniqueValues: getFacetedUniqueValues<T>(),
      onExpandedChange: setExpanded,
      getExpandedRowModel: getExpandedRowModel(),
      getPaginationRowModel: getPaginationRowModel<T>(),
      onGroupingChange: setGrouping,
      getRowCanExpand: (row: Row<T>) => {
        // Group rows created by getGroupedRowModel MUST always be expandable,
        // regardless of the host's getRowCanExpand prop or the presence of
        // renderSubRow.  Without this guard, getCanExpand() returns false for
        // every group row which breaks getToggleExpandedHandler() and any
        // other caller that respects canExpand (keyboard nav, expand-all, etc).
        if (row.getIsGrouped()) return true;
        if (getRowCanExpand) return getRowCanExpand(row.original);
        return row.subRows.length > 0 || !!renderSubRow;
      },
    }),
    [
      data,
      resolvedColumns,
      expanded,
      sorting,
      effectiveColumnVisibility,
      rowSelection,
      pagination,
      columnSizing,
      columnOrder,
      handleColumnSizingChange,
      handleColumnOrderChange,
      meta.totalPages,
      tableConfig.enableRowSelection,
      tableConfig.enableColumnResizing,
      handleSortingChange,
      setUrlColumnVisibility,
      handlePaginationChange,
      idField,
      isLoadingMeta,
      getRowCanExpand,
      renderSubRow,
      getSubRows,
      grouping,
      setGrouping,
      pinningEnabled,
      columnPinning,
      releaseColumnPin,
      pinColumn,
      getPinnedSide,
      handleColumnPinningChange,
    ]
  );

  const table = useTable(tableOptions);

  // Update table ref for keyboard navigation
  tableRef.current = table;

  // ─── Column sizing init ───
  useEffect(() => {
    initializeColumnSizes(
      resolvedColumns as ColumnDef<T, unknown>[],
      tableId,
      setColumnSizing
    );
  }, [resolvedColumns, tableId, setColumnSizing]);

  // ─── Track resize state on body ───
  useEffect(() => {
    const isResizingAny = table
      .getHeaderGroups()
      .some((hg) => hg.headers.some((h) => h.column.getIsResizing()));
    trackColumnResizing(isResizingAny);
    return () => cleanupColumnResizing();
  }, [table]);

  // ─── Sync sorting with table ───
  useEffect(() => {
    table.setSorting(sorting);
  }, [table, sorting]);

  // ─── Skeleton headers (for preserving column widths during loading) ───
  const skeletonHeaders = table.getHeaderGroups()[0]?.headers ?? [];

  const hasDataHeaders = skeletonHeaders.some(
    ({ column }) => !["select", "__expand", "__actions"].includes(column.id)
  );
  const isTableLoading = isLoading || (isLoadingMeta && !hasDataHeaders);

  // ─── Render toolbar content ───
  const selectedRows = useMemo(
    () => flattenTree(data).filter((item) => rowSelection[String(item[idField])]),
    [data, rowSelection, idField, flattenTree]
  );
  const selectedIds = useMemo(
    () => Object.keys(rowSelection),
    [rowSelection]
  );

  const toolbarContext = {
    selectedRows,
    selectedIds,
    totalSelected: totalSelectedItems,
    clearSelection,
    search,
    setSearch: handleSetSearch,
    dateRange,
    setDateRange,
  };

  // ─── Row grouping depth helpers ───
  const collectGroupRowsAtDepth = useCallback(
    (rows: Row<T>[], targetDepth: number, acc: Row<T>[] = []): Row<T>[] => {
      for (const row of rows) {
        if (!row.getIsGrouped()) continue;
        if (row.depth === targetDepth) {
          acc.push(row);
        } else if (row.depth < targetDepth && row.subRows?.length) {
          collectGroupRowsAtDepth(row.subRows, targetDepth, acc);
        }
      }
      return acc;
    },
    [] // no deps — pure function over its arguments
  );

  const expandDepth = useCallback(
    (depth: number) => {
      if (!rowGrouping?.length) return;
      const groupedRows = table.getGroupedRowModel().rows;
      const targets = collectGroupRowsAtDepth(groupedRows, depth);
      if (!targets.length) return;
      setExpanded((prev) => {
        // prev === true means "all rows expanded" already includes our targets.
        // Returning a fresh object would collapse every other depth — preserve
        // the boolean state instead.
        if (prev === true) return prev;
        const base =
          typeof prev === "boolean" ? {} : { ...(prev as Record<string, boolean>) };
        for (const row of targets) base[row.id] = true;
        return base;
      });
    },
    [rowGrouping, table, collectGroupRowsAtDepth]
  );

  const collapseDepth = useCallback(
    (depth: number) => {
      if (!rowGrouping?.length) return;
      const groupedRows = table.getGroupedRowModel().rows;
      const targets = collectGroupRowsAtDepth(groupedRows, depth);
      if (!targets.length) return;
      const targetIds = new Set(targets.map((r) => r.id));
      setExpanded((prev) => {
        if (typeof prev === "boolean") {
          const allGroupIds = new Set<string>();
          const collectAll = (rows: Row<T>[]) => {
            for (const r of rows) {
              if (r.getIsGrouped()) {
                allGroupIds.add(r.id);
                if (r.subRows?.length) collectAll(r.subRows);
              }
            }
          };
          collectAll(table.getGroupedRowModel().rows);
          const map: Record<string, boolean> = {};
          for (const id of allGroupIds) map[id] = !targetIds.has(id);
          return map;
        }
        const next = { ...(prev as Record<string, boolean>) };
        for (const id of targetIds) delete next[id];
        return next;
      });
    },
    [rowGrouping, table, collectGroupRowsAtDepth]
  );

  const toggleDepth = useCallback(
    (depth: number) => {
      if (!rowGrouping?.length) return;
      const groupedRows = table.getGroupedRowModel().rows;
      const targets = collectGroupRowsAtDepth(groupedRows, depth);
      if (!targets.length) return;
      const expandedState =
        typeof expanded === "boolean"
          ? targets.map(() => expanded)
          : targets.map((r) => !!(expanded as Record<string, boolean>)[r.id]);
      const allExpanded = expandedState.every(Boolean);
      if (allExpanded) {
        collapseDepth(depth);
      } else {
        expandDepth(depth);
      }
    },
    [rowGrouping, table, collectGroupRowsAtDepth, expanded, expandDepth, collapseDepth]
  );

  const setExpandedDepths = useCallback(
    (depths: Set<number>) => {
      if (!rowGrouping?.length) return;
      const newExpanded: Record<string, boolean> = {};
      const visit = (rows: Row<T>[]) => {
        for (const row of rows) {
          if (!row.getIsGrouped()) continue;
          newExpanded[row.id] = depths.has(row.depth);
          if (row.subRows?.length) visit(row.subRows);
        }
      };
      visit(table.getGroupedRowModel().rows);
      setExpanded(newExpanded);
    },
    [rowGrouping, table]
  );

  const getExpandedDepths = useCallback((): Set<number> => {
    if (!rowGrouping?.length) return new Set();
    const depths = new Set<number>();
    if (typeof expanded === "boolean") {
      if (expanded) {
        const visit = (rows: Row<T>[]) => {
          for (const row of rows) {
            if (row.getIsGrouped()) {
              depths.add(row.depth);
              if (row.subRows?.length) visit(row.subRows);
            }
          }
        };
        visit(table.getGroupedRowModel().rows);
      }
      return depths;
    }
    const expandedMap = expanded as Record<string, boolean>;
    for (const [id, isOpen] of Object.entries(expandedMap)) {
      if (!isOpen) continue;
      try {
        const row = table.getRow(id);
        if (row?.getIsGrouped()) depths.add(row.depth);
      } catch { /* row may not exist in current model */ }
    }
    return depths;
  }, [rowGrouping, expanded, table]);

  const getGroupingProperty = useCallback(
    (depth: number): string | undefined => rowGrouping?.[depth],
    [rowGrouping]
  );

  const getGroupingDepth = useCallback(
    (property: string): number => rowGrouping?.indexOf(property) ?? -1,
    [rowGrouping]
  );

  // ─── Keep tableContextRef in sync every render ───
  // This runs synchronously before render, so column cells always see fresh values.
  tableContextRef.current = {
    selectedRows,
    selectedIds,
    totalSelected: totalSelectedItems,
    search,
    dateRange,
    allData: data,
    expandAllGroups: () => table.toggleAllRowsExpanded(true),
    collapseAllGroups: () => table.toggleAllRowsExpanded(false),
    expandDepth,
    collapseDepth,
    toggleDepth,
    getGroupingProperty,
    getGroupingDepth,
    isRowGroupingActive: !!(grouping.length),
  };

  // ─── Expose grouping API via groupingRef (imperative handle) ───
  // Re-publish the handle whenever any of the captured helpers change identity
  // (each helper is a useCallback that updates when its own deps change, so
  // this effect runs only when the closure's behaviour actually changes —
  // not on every render, which previously nulled the ref between renders).
  const publishedGroupingRef = useRef(groupingRef);
  useEffect(() => {
    if (publishedGroupingRef.current !== groupingRef) {
      const previous = publishedGroupingRef.current;
      if (previous) {
        (previous as React.MutableRefObject<
          import("./types").TableGroupingAPI | null
        >).current = null;
      }
      publishedGroupingRef.current = groupingRef;
    }
    if (!groupingRef) return;
    const handle: import("./types").TableGroupingAPI = {
      expandAll: () => table.toggleAllRowsExpanded(true),
      collapseAll: () => table.toggleAllRowsExpanded(false),
      expandDepth,
      collapseDepth,
      toggleDepth,
      setExpandedDepths,
      getExpandedDepths,
      getGroupingProperty,
      getGroupingDepth,
    };
    (groupingRef as React.MutableRefObject<import("./types").TableGroupingAPI | null>).current = handle;
    // No cleanup: the parent owns the ref's lifecycle.  Nulling on every
    // dep change opened a brief null window that broke consumers reading
    // `ref.current` synchronously across renders.
  }, [
    groupingRef,
    table,
    expandDepth,
    collapseDepth,
    toggleDepth,
    setExpandedDepths,
    getExpandedDepths,
    getGroupingProperty,
    getGroupingDepth,
  ]);

  useEffect(() => () => {
    const owner = publishedGroupingRef.current;
    if (owner) {
      (owner as React.MutableRefObject<import("./types").TableGroupingAPI | null>)
        .current = null;
    }
  }, []);

  const customToolbar = renderToolbar
    ? renderToolbar(toolbarContext)
    : toolbarContent;

  const resolvedStartToolbarContent =
    typeof startToolbarContent === "function"
      ? startToolbarContent(toolbarContext)
      : startToolbarContent;

  const resolvedEndToolbarContent =
    typeof endToolbarContent === "function"
      ? endToolbarContent(toolbarContext)
      : endToolbarContent;

  // ─── Error state ───
  if (isError) {
    return (
      <div
        className="my-4 rounded-md border border-destructive/50 bg-destructive/10 p-4"
        role="alert"
      >
        <div className="flex items-center gap-2">
          <AlertCircle className="h-4 w-4 text-destructive" />
          <h5 className="font-medium text-destructive">Error</h5>
        </div>
        <p className="mt-1 text-sm text-destructive/80">
          Failed to load data:{" "}
          {error instanceof Error ? error.message : "Unknown error"}
        </p>
      </div>
    );
  }

  const pageSizeOpts =
    pageSizeOptionsProp ??
    tableConfig.pageSizeOptions ?? [10, 20, 30, 40, 50];

  // Virtualized tables have fixed column widths too, so they need the same filler column.
  const resizePlaceholderColumnCount = tableConfig.enableColumnResizing || isVirtualized ? 1 : 0;

  const getVisibleColumnCount = (columnCount: number) =>
    columnCount + resizePlaceholderColumnCount;

  const renderResizePlaceholderCell = (cellTag: "th" | "td") => {
    if (!resizePlaceholderColumnCount) {
      return null;
    }

    return React.createElement(cellTag, {
      "aria-hidden": true,
      role: "presentation",
    });
  };

  const totalVisibleColumns = getVisibleColumnCount(
    table.getVisibleLeafColumns().length
  );

  const renderSkeletonRow = (rowProps?: VirtualRowProps) => (
    <tr
      {...rowProps}
      data-slot="table-row"
      className="hover:bg-muted/50 data-[state=selected]:bg-muted border-b transition-colors"
    >
      {!hasDataHeaders ? (
        <td colSpan={Math.max(1, skeletonHeaders.length)} className="p-2">
          <div className="grid grid-cols-4 gap-4">
            {[0, 1, 2, 3].map((column) => (
              <div key={column} data-slot="table-skeleton" aria-hidden="true" />
            ))}
          </div>
        </td>
      ) : skeletonHeaders.map((header) => {
        const pin = pinProps(header.column);
        return (
          <td
            key={`skeleton-${header.id}`}
            data-slot="table-cell"
            {...pin.attrs}
            className={cn(
              "align-middle whitespace-nowrap text-left",
              header.column.id === "select" || header.column.id === "__expand"
                ? "px-2 py-2"
                : "px-4 py-2"
            )}
            style={{ ...pin.style, width: header.getSize() }}
          >
            <div data-slot="table-skeleton" aria-hidden="true" />
          </td>
        );
      })}
      {renderResizePlaceholderCell("td")}
    </tr>
  );

  const bodyRows = table.getRowModel().rows;
  const headerRowCount = table.getHeaderGroups().length;
  const hasDetail = (row: Row<T>) =>
    Boolean(renderSubRow) && !row.getIsGrouped() && row.getIsExpanded();
  const virtualRowCount = isVirtualized && !isTableLoading
    ? headerRowCount + bodyRows.length + bodyRows.filter(hasDetail).length +
      pendingRows
    : undefined;

  const tableScrollBox = (
    <div
      ref={tableContainerRef}
      className={cn(
        // One box scrolls both ways when virtualized, so header and pinned columns both stick.
        isVirtualized ? "overflow-auto" : "overflow-y-auto",
        !tableConfig.removeOuterBorder && "rounded-md border"
      )}
      style={virtualization ? { ...themeVars, maxHeight: virtualization.height } : themeVars}
      data-tc-virtualized={isVirtualized ? "" : undefined}
      data-tc-header-theme={theme?.headerBackground || theme?.headerForeground || theme?.headerHoverBackground ? "" : undefined}
      data-tc-row-hover={tableConfig.theme?.rowHoverBackground ? "" : undefined}
      aria-label="Data table"
      onKeyDown={
        tableConfig.enableKeyboardNavigation ? handleKeyDown : undefined
      }
    >
      <div
        data-slot="table-container"
        className={cn("relative w-full", !isVirtualized && "overflow-x-auto")}
      >
        <table
          data-slot="table"
          aria-busy={isTableLoading}
          aria-rowcount={virtualRowCount}
          className={cn(
            "w-full caption-bottom text-sm",
            tableConfig.enableColumnResizing && "resizable-table"
          )}
        >
          <thead data-slot="table-header" className="[&_tr]:border-b">
            {table.getHeaderGroups().map((headerGroup) => (
              <tr
                key={headerGroup.id}
                data-slot="table-row"
                className={cn(
                  "hover:bg-muted/50 data-[state=selected]:bg-muted border-b transition-colors",
                  tableConfig.removeOuterBorder && "bg-muted/50"
                )}
              >
                {headerGroup.headers.map((header) => {
                  const pin = pinProps(header.column);
                  return (
                  <th
                    key={header.id}
                    {...pin.attrs}
                    data-slot="table-head"
                    colSpan={header.colSpan}
                    scope="col"
                    className={cn(
                      "text-foreground h-10 text-left align-middle font-medium whitespace-nowrap relative group/th",
                      header.column.id === "select" || header.column.id === "__expand"
                        ? "px-2"
                        : "px-4"
                    )}
                    style={{ ...pin.style, width: header.getSize() }}
                    data-column-resizing={header.column.getIsResizing() ? "true" : undefined}
                  >
                    {header.isPlaceholder
                      ? null
                      : flexRender(
                        header.column.columnDef.header,
                        header.getContext()
                      )}
                    {tableConfig.enableColumnResizing &&
                      header.column.getCanResize() && (
                        <DataTableResizer header={header} table={table} />
                      )}
                  </th>
                  );
                })}
                {renderResizePlaceholderCell("th")}
              </tr>
            ))}
          </thead>

          <tbody data-slot="table-body" className="[&>tr:last-child]:border-0">
            {isTableLoading ? (
              Array.from({ length: skeletonRowCount(pageSize, virtualization) }).map((_, i) => (
                <React.Fragment key={`loading-${i}`}>{renderSkeletonRow()}</React.Fragment>
              ))
            ) : bodyRows.length ? (
              <BodyRows
                rows={bodyRows}
                pendingRows={pendingRows}
                renderPending={renderSkeletonRow}
                virtualization={virtualization}
                scrollRef={tableContainerRef}
                scrollKey={scrollKey}
                columnCount={totalVisibleColumns}
                headerRowCount={headerRowCount}
                hasDetail={hasDetail}
                // Master-detail sub-row, only for non-group leaf rows
                renderDetail={(row, rowProps) => (
                  <tr {...rowProps} className="bg-muted/30 hover:bg-muted/30 border-b">
                    <td
                      colSpan={getVisibleColumnCount(row.getVisibleCells().length)}
                      className="p-0"
                    >
                      {renderSubRow?.({ row: row.original, table: tableContextRef.current })}
                    </td>
                  </tr>
                )}
                renderRow={(row, rowIndex, rowProps) => {
                const isGroupRow = row.getIsGrouped();
                const visibleCells = row.getVisibleCells();

                // Group label always renders in the first non-system column so the
                // chevron + value appear at column 0 regardless of grouping key.
                const firstDataCellId = isGroupRow
                  ? (visibleCells.find(
                      c => c.column.id !== "select" && c.column.id !== "__expand" && c.column.id !== "__actions"
                    )?.id ?? null)
                  : null;

                // First data cell of leaf rows — only this cell gets depth indentation.
                const firstLeafDataCellId = !isGroupRow
                  ? (visibleCells.find(
                      c => c.column.id !== "select" && c.column.id !== "__expand" && c.column.id !== "__actions"
                    )?.id ?? null)
                  : null;

                const customRowClass = isGroupRow
                  ? undefined
                  : getRowClassName?.({ row: row.original, index: rowIndex, rows: data });
                return (
                    <tr
                      {...rowProps}
                      id={`row-${rowIndex}`}
                      data-slot="table-row"
                      data-tc-row-class={customRowClass ? "" : undefined}
                      data-row-index={rowIndex}
                      data-state={row.getIsSelected() ? "selected" : undefined}
                      data-group-row={isGroupRow ? "true" : undefined}
                      data-depth={isGroupRow ? String(row.depth) : undefined}
                      tabIndex={isGroupRow ? -1 : 0}
                      aria-selected={isGroupRow ? undefined : row.getIsSelected()}
                      aria-expanded={undefined}
                      className={cn(
                        "border-b transition-colors",
                        isGroupRow
                          ? "hover:bg-muted/60 cursor-pointer"
                          : "hover:bg-muted/50 data-[state=selected]:bg-muted",
                        onRowClick && !isGroupRow ? "cursor-pointer" : undefined,
                        customRowClass,
                      )}
                      onClick={(event) => {
                        if (isGroupRow) {
                          return;
                        }
                        if (isInteractiveTarget(event.target)) {
                          return;
                        }
                        if (tableConfig.enableClickRowSelect) {
                          row.toggleSelected();
                        }
                        if (onRowClick) {
                          handleRowClick(event, row.original, rowIndex);
                        }
                      }}
                      style={{
                        cursor: isGroupRow || onRowClick ? "pointer" : undefined,
                      }}
                    >
                      {visibleCells.map((cell) => {
                        const isSystemCol =
                          cell.column.id === "select" ||
                          cell.column.id === "__expand" ||
                          cell.column.id === "__actions";

                        const isFirstDataCell =
                          cell.id === firstDataCellId || cell.id === firstLeafDataCellId;
                        const pin = pinProps(cell.column);

                        // \u2500\u2500 Group rows \u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500
                        if (isGroupRow) {
                          // Placeholder cells that are not the target first-data cell \u2192 empty
                          if (cell.getIsPlaceholder() && !isFirstDataCell) {
                            return (
                              <td
                                key={cell.id}
                                data-slot="table-cell"
                                {...pin.attrs}
                                style={{ ...pin.style, width: cell.column.getSize() }}
                              />
                            );
                          }

                          // First data cell \u2192 render the group label here, always
                          if (isFirstDataCell) {
                            const leafCount = row.getLeafRows().length;
                            const groupValue = row.groupingValue;
                            const defaultGroupContent = (
                              <>
                                <span className="font-medium text-foreground">
                                  {String(groupValue ?? "\u2014")}
                                </span>
                                <GroupRowBadge count={leafCount} />
                              </>
                            );
                            const customGroupContent = rowGroupingConfig?.renderGroupCell
                              ? rowGroupingConfig.renderGroupCell({
                                  columnId: row.groupingColumnId ?? "",
                                  value: groupValue,
                                  leafRowCount: leafCount,
                                })
                              : null;

                            return (
                              <td
                                key={cell.id}
                                data-slot="table-cell"
                                className="align-middle whitespace-nowrap text-left px-4 py-2 truncate max-w-0"
                                {...pin.attrs}
                                style={{
                                  ...pin.style,
                                  width: cell.column.getSize(),
                                  paddingLeft: `${16 + row.depth * 20}px`,
                                }}
                              >
                                <button
                                  type="button"
                                  className="flex items-center gap-1.5 text-left"
                                  aria-expanded={row.getIsExpanded()}
                                  aria-label={`${row.getIsExpanded() ? "Collapse" : "Expand"} group ${String(groupValue ?? "")}`}
                                  onClick={() => row.toggleExpanded()}
                                >
                                  <GroupRowChevron isExpanded={row.getIsExpanded()} />
                                  {customGroupContent != null ? customGroupContent : defaultGroupContent}
                                </button>
                              </td>
                            );
                          }

                          // Aggregated value cells (e.g. salary sum/mean)
                          if (cell.getIsAggregated()) {
                            return (
                              <td
                                key={cell.id}
                                data-slot="table-cell"
                                className={cn(
                                  "align-middle whitespace-nowrap text-left",
                                  isSystemCol ? "px-2 py-2" : "px-4 py-2 truncate max-w-0"
                                )}
                                {...pin.attrs}
                                style={{ ...pin.style, width: cell.column.getSize() }}
                              >
                                {flexRender(
                                  cell.column.columnDef.aggregatedCell ?? cell.column.columnDef.cell,
                                  cell.getContext()
                                )}
                              </td>
                            );
                          }

                          // System columns (select checkbox etc.) and remaining cells \u2192 render normally
                          return (
                            <td
                              key={cell.id}
                              data-slot="table-cell"
                              className={cn(
                                "align-middle whitespace-nowrap text-left",
                                cell.column.id === "select" || cell.column.id === "__expand"
                                  ? "px-2 py-2"
                                  : cell.column.id === "__actions"
                                    ? "w-12 px-2 py-2"
                                    : "px-4 py-2 truncate max-w-0"
                              )}
                              {...pin.attrs}
                              style={{ ...pin.style, width: cell.column.getSize() }}
                              data-table-copy-ignore={isSystemCol || cell.column.id === "actions" ? "" : undefined}
                              onClick={isSystemCol ? (e) => e.stopPropagation() : undefined}
                            >
                              {flexRender(cell.column.columnDef.cell, cell.getContext())}
                            </td>
                          );
                        }

                        // \u2500\u2500 Leaf rows \u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500
                        // Placeholder cells (grouped columns become empty in leaf rows)
                        if (cell.getIsPlaceholder()) {
                          return (
                            <td
                              key={cell.id}
                              data-slot="table-cell"
                              {...pin.attrs}
                              style={{ ...pin.style, width: cell.column.getSize() }}
                            />
                          );
                        }

                        // Tree-expandable rows: first data cell gets chevron + depth indent
                        if (isFirstDataCell && row.getCanExpand() && !renderSubRow) {
                          return (
                            <td
                              key={cell.id}
                              data-slot="table-cell"
                              className="align-middle whitespace-nowrap text-left px-4 py-2 truncate max-w-0"
                              {...pin.attrs}
                              style={{
                                ...pin.style,
                                width: cell.column.getSize(),
                                paddingLeft: `${16 + row.depth * 20}px`,
                              }}
                            >
                              <span className="flex items-center gap-1.5">
                                <ExpandIcon row={row} />
                                {flexRender(cell.column.columnDef.cell, cell.getContext())}
                              </span>
                            </td>
                          );
                        }

                        return (
                          <td
                            key={cell.id}
                            data-slot="table-cell"
                            className={cn(
                              "align-middle whitespace-nowrap text-left",
                              cell.column.id === "select" || cell.column.id === "__expand"
                                ? "px-2 py-2"
                                : cell.column.id === "__actions"
                                  ? "w-12 px-2 py-2"
                                  : "px-4 py-2 truncate max-w-0"
                            )}
                            {...pin.attrs}
                            style={{
                              ...pin.style,
                              width: cell.column.getSize(),
                              // Depth indent only on the first data cell of nested leaf rows
                              paddingLeft: isFirstDataCell && row.depth > 0
                                ? `${16 + row.depth * 20}px`
                                : undefined,
                            }}
                            data-table-copy-ignore={isSystemCol || cell.column.id === "actions" ? "" : undefined}
                            onClick={isSystemCol ? (e) => e.stopPropagation() : undefined}
                          >
                            {flexRender(cell.column.columnDef.cell, cell.getContext())}
                          </td>
                        );
                      })}
                      {renderResizePlaceholderCell("td")}
                    </tr>
                );
                }}
              />
            ) : (
              <tr data-slot="table-row">
                <td
                  data-slot="table-cell"
                  colSpan={totalVisibleColumns}
                  className="h-24 text-center text-muted-foreground"
                >
                  No results.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );

  return (
    <div className={cn("space-y-4", className)}>
      {tableConfig.enableToolbar && (
        <DataTableToolbar
          table={table as unknown as ReturnType<typeof useReactTable<ExportableData>>}
          search={search}
          dateRange={{ from: dateRange.from, to: dateRange.to }}
          setSearch={handleSetSearch}
          setDateRange={setDateRange}
          totalSelectedItems={totalSelectedItems}
          clearSelection={clearSelection}
          getSelectedItems={getSelectedItems as () => Promise<ExportableData[]>}
          getAllItems={getAllItems as () => ExportableData[]}
          getPageItems={getPageItems as unknown as () => Promise<ExportableData[]>}
          config={effectiveConfig}
          exportConfig={exportConfig as unknown as ExportConfig<ExportableData>}
          resetColumnSizing={resetColumnWidths}
          resetColumnOrder={resetColumnOrder}
          resetTableLayout={resetTableLayout}
          tableId={tableId}
          customToolbarContent={customToolbar}
          startToolbarContent={resolvedStartToolbarContent}
          startToolbarPlacement={startToolbarPlacement}
          endToolbarContent={resolvedEndToolbarContent}
          endToolbarPlacement={endToolbarPlacement}
          hiddenColumns={hiddenColumns as string[]}
          onExpandAllGroups={tableContextRef.current.expandAllGroups}
          onCollapseAllGroups={tableContextRef.current.collapseAllGroups}
          isRowGroupingActive={tableContextRef.current.isRowGroupingActive}
        />
      )}

      {isVirtualized ? (
        <div className="relative">
          {tableScrollBox}
          {!isPageComplete && !isTableLoading && !isError && (
            <LoadStatus
              loadedRows={data.length}
              pendingRows={pendingRows}
              error={loadMoreError}
              onRetry={retryLoad}
            />
          )}
        </div>
      ) : (
        tableScrollBox
      )}

      {tableConfig.enablePagination && (
        <DataTablePagination
          table={table}
          totalItems={meta.total ?? 0}
          totalSelectedItems={totalSelectedItems}
          pageSizeOptions={pageSizeOpts}
          size={tableConfig.size}
        />
      )}
    </div>
  );
}
