"use client";

// ** import types
import type { Table, TableOptions } from "@tanstack/react-table-v8";
import type { LegacyColumnDef, LegacyTableOptions } from "@tanstack/react-table/legacy";
import type { DataTableProps as V8DataTableProps } from "./types";

// ** import core packages
import {
  getExpandedRowModel,
  getFacetedRowModel,
  getFacetedUniqueValues,
  getFilteredRowModel,
  getGroupedRowModel,
  getPaginationRowModel,
  getSortedRowModel,
  useLegacyTable,
} from "@tanstack/react-table/legacy";

// ** import components
import { DataTableView } from "./data-table";

/** Manual column definition for the TanStack Table v9 entry point. */
export type { LegacyColumnDef as ColumnDef } from "@tanstack/react-table/legacy";

/** Props for the TanStack Table v9 backend. */
export interface DataTableProps<T extends Record<string, unknown>>
  extends Omit<V8DataTableProps<T>, "columns"> {
  /** Manual columns using the TanStack Table v9 legacy feature set. */
  columns?: LegacyColumnDef<T, unknown>[];
}

function useV9Table<T extends Record<string, unknown>>(options: TableOptions<T>): Table<T> {
  // TableCraft supplies the options and uses the v8-shaped methods implemented
  // by TanStack's legacy adapter. Keep the incompatible upstream types here.
  const legacyOptions = options as unknown as LegacyTableOptions<T>;
  // TanStack v9 names the pinning sides start/end; TableCraft keeps left/right.
  const pinning = options.state?.columnPinning;
  const v9State = pinning
    ? { ...legacyOptions.state, columnPinning: { start: pinning.left ?? [], end: pinning.right ?? [] } }
    : legacyOptions.state;
  const onColumnPinningChange = options.onColumnPinningChange;
  type V9Pinning = { start?: string[]; end?: string[] };
  const toV8 = (value: V9Pinning) => ({ left: value.start ?? [], right: value.end ?? [] });
  const toV9 = (value: { left?: string[]; right?: string[] } | undefined): V9Pinning => ({
    start: value?.left ?? [],
    end: value?.right ?? [],
  });
  const table = useLegacyTable<T>({
    ...legacyOptions,
    state: v9State as LegacyTableOptions<T>["state"],
    ...(onColumnPinningChange
      ? {
          onColumnPinningChange: ((updater: V9Pinning | ((old: V9Pinning) => V9Pinning)) =>
            onColumnPinningChange((old) =>
              toV8(typeof updater === "function" ? updater(toV9(old)) : updater)
            )) as unknown as LegacyTableOptions<T>["onColumnPinningChange"],
        }
      : {}),
    getFilteredRowModel: getFilteredRowModel<T>(),
    getSortedRowModel: getSortedRowModel<T>(),
    getPaginationRowModel: getPaginationRowModel<T>(),
    getExpandedRowModel: getExpandedRowModel<T>(),
    // The legacy hook registers row models on mount. Grouping can be enabled later.
    getGroupedRowModel: getGroupedRowModel<T>(),
    getFacetedRowModel: getFacetedRowModel<T>(),
    getFacetedUniqueValues: getFacetedUniqueValues<T>(),
  });

  return table as unknown as Table<T>;
}

/** Render a TableCraft table with the TanStack Table v9 backend. */
export function DataTable<T extends Record<string, unknown>>(props: DataTableProps<T>) {
  return <DataTableView {...(props as unknown as V8DataTableProps<T>)} useTable={useV9Table} />;
}
