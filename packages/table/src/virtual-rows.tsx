"use client";

// ** import types
import type { Row } from "@tanstack/react-table-v8";
import type { TableConfig, VirtualizationConfig } from "./types";

// ** import core packages
import React, { Fragment, useCallback, useLayoutEffect, useMemo } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";

/** Virtualization settings with every default filled in. */
export interface ResolvedVirtualization {
  height: number | string;
  estimateRowHeight: number;
  overscan: number;
  progressiveLoading: boolean;
}

const DEFAULT_HEIGHT = 600;
const DEFAULT_ROW_HEIGHT = 41;
const DEFAULT_OVERSCAN = 10;
/** Skeleton rows when `height` is a CSS string, so its pixel size is unknown. */
const FALLBACK_SKELETON_ROWS = 20;

function positiveOr(value: number | undefined, fallback: number): number {
  return typeof value === "number" && value > 0 ? value : fallback;
}

/** Turn `config.virtualization` into full settings, or `null` when it is off. */
export function resolveVirtualization(
  value: TableConfig["virtualization"],
): ResolvedVirtualization | null {
  if (!value) return null;
  const options: VirtualizationConfig = value === true ? {} : value;
  if (options.enabled === false) return null;
  return {
    height: options.height ?? DEFAULT_HEIGHT,
    estimateRowHeight: positiveOr(options.estimateRowHeight, DEFAULT_ROW_HEIGHT),
    overscan: Math.max(0, options.overscan ?? DEFAULT_OVERSCAN),
    progressiveLoading: options.progressiveLoading !== false,
  };
}

/** How many loading rows to draw: a full page, or just enough to fill the scroll area. */
export function skeletonRowCount(
  pageSize: number,
  virtualization: ResolvedVirtualization | null,
): number {
  if (!virtualization) return pageSize;
  const { height, estimateRowHeight } = virtualization;
  const visible = typeof height === "number"
    ? Math.ceil(height / estimateRowHeight)
    : FALLBACK_SKELETON_ROWS;
  return Math.min(pageSize, visible);
}

/** Props the virtualizer needs on a row's `<tr>`. */
export interface VirtualRowProps {
  ref?: React.Ref<HTMLTableRowElement>;
  "data-index"?: number;
  "aria-rowindex"?: number;
}

interface BodyRowsProps<T> {
  rows: Row<T>[];
  /** Render the row itself: one `<tr>` that spreads `rowProps`. */
  renderRow: (row: Row<T>, rowIndex: number, rowProps?: VirtualRowProps) => React.ReactNode;
  /** Whether the row currently shows a detail row below it. */
  hasDetail: (row: Row<T>) => boolean;
  /** Render the detail row: one `<tr>` that spreads `rowProps`. */
  renderDetail: (row: Row<T>, rowProps?: VirtualRowProps) => React.ReactNode;
  /** Rows still loading: they keep their place as skeletons, so the scrollbar does not jump. */
  pendingRows: number;
  /** Render a loading row: one `<tr>` that spreads `rowProps`. */
  renderPending: (rowProps: VirtualRowProps) => React.ReactNode;
  virtualization: ResolvedVirtualization | null;
  scrollRef: React.RefObject<HTMLDivElement | null>;
  /** When this changes, a virtualized body goes back to the top. */
  scrollKey: string;
  columnCount: number;
  headerRowCount: number;
}

/** Render the table's body rows: all of them, or only the visible ones when virtualized. */
export function BodyRows<T>(props: BodyRowsProps<T>) {
  if (props.virtualization) {
    // Remount on a new key: a live virtualizer can write its old scroll position back.
    return (
      <VirtualRows key={props.scrollKey} {...props} virtualization={props.virtualization} />
    );
  }
  return props.rows.map((row, rowIndex) => (
    <Fragment key={row.id}>
      {props.renderRow(row, rowIndex)}
      {props.hasDetail(row) && props.renderDetail(row)}
    </Fragment>
  ));
}

interface VirtualItemData<T> {
  row: Row<T>;
  rowIndex: number;
  isDetail: boolean;
}

/** Lives in its own component so scrolling re-renders the rows, not the whole table. */
function VirtualRows<T>({
  rows,
  renderRow,
  hasDetail,
  renderDetail,
  pendingRows,
  renderPending,
  virtualization,
  scrollRef,
  columnCount,
  headerRowCount,
}: BodyRowsProps<T> & { virtualization: ResolvedVirtualization }) {
  // Must stay above useVirtualizer, which reads the scroll position in its own layout effect.
  useLayoutEffect(() => {
    if (scrollRef.current) scrollRef.current.scrollTop = 0;
  }, [scrollRef]);

  // A detail row is its own item, so each item is exactly one measurable <tr>.
  // Scrolling re-renders with the same props, so this is only rebuilt when the table changes.
  const items = useMemo(() => {
    const list: VirtualItemData<T>[] = [];
    rows.forEach((row, rowIndex) => {
      list.push({ row, rowIndex, isDetail: false });
      if (hasDetail(row)) list.push({ row, rowIndex, isDetail: true });
    });
    return list;
  }, [rows, hasDetail]);

  const { height, estimateRowHeight, overscan } = virtualization;
  const initialRect = useMemo(
    () => ({ width: 0, height: typeof height === "number" ? height : 0 }),
    [height],
  );
  // Must be stable: a new function makes the virtualizer measure every row again.
  const getItemKey = useCallback(
    (index: number) => {
      const item = items[index];
      return item ? `${item.isDetail ? "detail" : "row"}-${item.row.id}` : `pending-${index}`;
    },
    [items],
  );
  const virtualizer = useVirtualizer<HTMLDivElement, HTMLTableRowElement>({
    count: items.length + pendingRows,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => estimateRowHeight,
    getItemKey,
    overscan,
    initialRect,
  });

  const virtualItems = virtualizer.getVirtualItems();
  const totalSize = virtualizer.getTotalSize();
  const before = virtualItems[0]?.start ?? 0;
  const after = totalSize - (virtualItems[virtualItems.length - 1]?.end ?? 0);

  return (
    <>
      <SpacerRow height={before} columnCount={columnCount} />
      {virtualItems.map((virtualItem) => {
        const item = items[virtualItem.index];
        const measureProps: VirtualRowProps = {
          ref: virtualizer.measureElement,
          "data-index": virtualItem.index,
        };
        return (
          <Fragment key={virtualItem.key}>
            {!item
              ? renderPending(measureProps)
              : item.isDetail
              ? renderDetail(item.row, measureProps)
              : renderRow(item.row, item.rowIndex, {
                ...measureProps,
                "aria-rowindex": headerRowCount + item.rowIndex + 1,
              })}
          </Fragment>
        );
      })}
      <SpacerRow height={after} columnCount={columnCount} />
    </>
  );
}

/** Stands in for the rows that are not drawn, so the scrollbar keeps its real size. */
function SpacerRow({ height, columnCount }: { height: number; columnCount: number }) {
  if (height <= 0) return null;
  return (
    <tr aria-hidden="true" data-slot="table-spacer">
      <td colSpan={columnCount} style={{ height, padding: 0, border: 0 }} />
    </tr>
  );
}
