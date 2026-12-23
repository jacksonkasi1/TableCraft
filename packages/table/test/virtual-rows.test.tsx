// @vitest-environment jsdom

// ** import types
import type { ColumnDef } from "@tanstack/react-table-v8";
import type { DataAdapter, TableConfig } from "../src/types";

// ** import core packages
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// ** import components
import { DataTable as V8DataTable } from "../src/data-table";
import { DataTable as V9DataTable } from "../src/v9";
import { resolveVirtualization, skeletonRowCount } from "../src/virtual-rows";

// ** import utils
import { createStaticAdapter } from "../src/auto/static-adapter";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

interface TestRow extends Record<string, unknown> {
  id: string;
  group: string;
  name: string;
}

const VIEW_HEIGHT = 400;
const ROW_HEIGHT = 40;
const ROWS: TestRow[] = Array.from({ length: 1000 }, (_, index) => ({
  id: String(index),
  group: index < 500 ? "A" : "B",
  name: `Row ${index}`,
}));
const COLUMNS = [
  { accessorKey: "group", header: "Group" },
  { accessorKey: "name", header: "Name" },
] satisfies ColumnDef<TestRow>[];
const CONFIG: Partial<TableConfig> = {
  defaultPageSize: 1000,
  enableToolbar: false,
  enableUrlState: false,
  virtualization: { height: VIEW_HEIGHT, estimateRowHeight: ROW_HEIGHT, overscan: 5 },
};

let root: Root | undefined;

beforeEach(() => {
  localStorage.clear();
  // jsdom has no layout: give the scroll area and the rows a size.
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(VIEW_HEIGHT);
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(800);
  vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(ROW_HEIGHT);
});

afterEach(() => {
  act(() => root?.unmount());
  root = undefined;
  document.body.innerHTML = "";
  vi.restoreAllMocks();
});

const settle = () => act(async () => {
  await new Promise((resolve) => setTimeout(resolve, 0));
});

async function render(node: React.ReactNode): Promise<HTMLElement> {
  const container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => root?.render(node));
  await settle();
  await settle();
  return container;
}

const drawnRows = (container: HTMLElement) =>
  [...container.querySelectorAll<HTMLElement>("tbody > [data-row-index]")];
const scroller = (container: HTMLElement) =>
  container.querySelector("[data-tc-virtualized]") as HTMLElement;

async function scrollTo(container: HTMLElement, top: number) {
  await act(async () => {
    scroller(container).scrollTop = top;
    scroller(container).dispatchEvent(new Event("scroll"));
  });
  await settle();
}

describe("virtualization settings", () => {
  it("is off unless enabled", () => {
    expect(resolveVirtualization(undefined)).toBeNull();
    expect(resolveVirtualization(false)).toBeNull();
    expect(resolveVirtualization({ enabled: false, height: 300 })).toBeNull();
    expect(resolveVirtualization(true))
      .toEqual({ height: 600, estimateRowHeight: 41, overscan: 10, progressiveLoading: true });
  });

  it("draws only enough skeleton rows to fill the scroll area", () => {
    expect(skeletonRowCount(1000, null)).toBe(1000);
    const settings = {
      height: 400,
      estimateRowHeight: 40,
      overscan: 5,
      progressiveLoading: true,
    };
    expect(skeletonRowCount(1000, settings)).toBe(10);
    expect(skeletonRowCount(5, settings)).toBe(5);
    expect(skeletonRowCount(1000, { ...settings, height: "70vh" })).toBe(20);
  });
});

describe.each([
  ["v8", V8DataTable],
  ["v9", V9DataTable],
] as const)("DataTable %s virtualization", (_version, DataTable) => {
  const adapter = createStaticAdapter(ROWS);

  it("draws every row when it is off", async () => {
    const container = await render(
      <DataTable
        adapter={adapter}
        columns={COLUMNS}
        config={{ ...CONFIG, virtualization: undefined }}
      />,
    );
    expect(drawnRows(container)).toHaveLength(1000);
    expect(container.querySelector("[data-slot='table-spacer']")).toBeNull();
    expect(container.querySelector("table")?.hasAttribute("aria-rowcount")).toBe(false);
  });

  it("draws only the rows near the scroll position", async () => {
    const container = await render(
      <DataTable adapter={adapter} columns={COLUMNS} config={CONFIG} />,
    );
    expect(drawnRows(container).length).toBeGreaterThan(5);
    expect(drawnRows(container).length).toBeLessThan(40);
    expect(container.querySelector("table")?.getAttribute("aria-rowcount")).toBe("1001");
    expect(drawnRows(container)[0]?.getAttribute("aria-rowindex")).toBe("2");

    await scrollTo(container, 500 * ROW_HEIGHT);
    const indexes = drawnRows(container).map((row) => Number(row.dataset.rowIndex));
    expect(indexes).toContain(500);
    expect(indexes).not.toContain(0);
    expect(indexes.length).toBeLessThan(40);
  });

  it("selects every row on the page, not only the drawn ones", async () => {
    const onSelection = vi.fn();
    const container = await render(
      <DataTable
        adapter={adapter}
        columns={COLUMNS}
        config={{ ...CONFIG, enableToolbar: true, enableRowSelection: true }}
        renderToolbar={({ totalSelected }) => {
          onSelection(totalSelected);
          return null;
        }}
      />,
    );
    await act(async () => {
      (container.querySelector('[aria-label="Select all"]') as HTMLElement).click();
    });
    expect(onSelection).toHaveBeenLastCalledWith(1000);
  });

  it("shows the first rows while the rest of the page loads", async () => {
    let finish: () => void = () => undefined;
    let fail = false;
    const onSelection = vi.fn();
    const slowAdapter: DataAdapter<TestRow> = {
      ...adapter,
      async query(params, options) {
        if (params.pageSize > 100) {
          await new Promise<void>((resolve) => { finish = resolve; });
          if (fail) throw new Error("offline");
        }
        return adapter.query(params, options);
      },
    };
    const container = await render(
      <DataTable
        adapter={slowAdapter}
        columns={COLUMNS}
        config={{ ...CONFIG, enableToolbar: true, enableRowSelection: true }}
        renderToolbar={({ totalSelected }) => {
          onSelection(totalSelected);
          return null;
        }}
      />,
    );
    expect(drawnRows(container)[0]?.textContent).toContain("Row 0");
    // The rows still loading already have their place in the scroll area.
    expect(container.querySelector("table")?.getAttribute("aria-rowcount")).toBe("1001");
    expect(container.querySelector("[role='status']")?.textContent).toContain("100");

    await act(async () => {
      (container.querySelector('[aria-label="Select all"]') as HTMLElement).click();
    });
    expect(onSelection).toHaveBeenLastCalledWith(100);

    fail = true;
    await act(async () => finish());
    await settle();
    expect(drawnRows(container)[0]?.textContent).toContain("Row 0");
    const retry = container.querySelector("[role='alert'] button") as HTMLElement;
    expect(retry).not.toBeNull();

    fail = false;
    await act(async () => retry.click());
    await settle();
    await act(async () => finish());
    await settle();
    expect(container.querySelector("[role='alert']")).toBeNull();
    expect(onSelection).toHaveBeenLastCalledWith(1000);
    await scrollTo(container, 500 * ROW_HEIGHT);
    expect(drawnRows(container).some((row) => row.textContent?.includes("Row 500"))).toBe(true);
  });

  it("exports and selects rows that are still loading", async () => {
    let finish: () => void = () => undefined;
    const slowAdapter: DataAdapter<TestRow> = {
      ...adapter,
      async query(params, options) {
        if (params.pageSize > 100) await new Promise<void>((resolve) => { finish = resolve; });
        return adapter.query(params, options);
      },
    };
    const exported = vi.fn((rows: TestRow[]) => rows);
    const onSelection = vi.fn();
    const container = await render(
      <DataTable
        adapter={slowAdapter}
        columns={COLUMNS}
        config={{ ...CONFIG, enableToolbar: true, enableExport: true, enableRowSelection: true }}
        exportConfig={{ entityName: "rows", expandRows: exported }}
        renderToolbar={({ totalSelected }) => {
          onSelection(totalSelected);
          return null;
        }}
      />,
    );
    vi.stubGlobal("URL", Object.assign(URL, {
      createObjectURL: () => "blob:test",
      revokeObjectURL: () => undefined,
    }));
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => undefined);
    const click = async (element: Element | null | undefined) => {
      await act(async () => (element as HTMLElement).click());
    };
    const buttonNamed = (name: string) =>
      [...document.querySelectorAll("button")].find((el) => el.textContent?.includes(name));

    await click(container.querySelector('[aria-label="Select all"]'));
    await click(container.querySelectorAll('[aria-label="Select row"]')[1]);
    expect(onSelection).toHaveBeenLastCalledWith(99);
    await click(buttonNamed("Export"));
    await click(buttonNamed("CSV"));
    expect(exported).not.toHaveBeenCalled();

    await act(async () => finish());
    await settle();
    // Everything but the unticked row, both in the file and in the selection.
    expect(exported.mock.calls[0]?.[0]).toHaveLength(999);
    expect(exported.mock.calls[0]?.[0].some((row) => row.id === "1")).toBe(false);
    expect(onSelection).toHaveBeenLastCalledWith(999);
  });

  it("exports the page being loaded, not the previous one", async () => {
    let finish: () => void = () => undefined;
    const slowAdapter: DataAdapter<TestRow> = {
      ...adapter,
      async query(params, options) {
        if (params.page === 2) await new Promise<void>((resolve) => { finish = resolve; });
        return adapter.query(params, options);
      },
    };
    const exported = vi.fn((_rows: TestRow[]): TestRow[] => []);
    const container = await render(
      <DataTable
        adapter={slowAdapter}
        columns={COLUMNS}
        config={{
          ...CONFIG,
          defaultPageSize: 50,
          enableToolbar: true,
          enableExport: true,
          keepPreviousData: true,
        }}
        exportConfig={{ entityName: "rows", expandRows: exported }}
      />,
    );
    const click = async (element: Element | null | undefined) => {
      await act(async () => (element as HTMLElement).click());
    };
    const buttonNamed = (name: string) =>
      [...document.querySelectorAll("button")].find((el) => el.textContent?.includes(name));
    await click(container.querySelector('[aria-label="Go to next page"]'));
    await click(buttonNamed("Export"));
    await click(buttonNamed("CSV"));
    await act(async () => finish());
    await settle();
    expect(exported.mock.calls[0]?.[0][0]?.id).toBe("50");
  });

  it("opens a detail row as its own measured row", async () => {
    const container = await render(
      <DataTable
        adapter={adapter}
        columns={COLUMNS}
        config={CONFIG}
        renderSubRow={({ row }) => <p>Detail {row.name}</p>}
      />,
    );
    await act(async () => {
      (drawnRows(container)[0]?.querySelector("button") as HTMLElement).click();
    });
    const rows = [...container.querySelectorAll("tbody > tr[data-index]")];
    expect(rows[0]?.textContent).toContain("Row 0");
    expect(rows[1]?.textContent).toBe("Detail Row 0");
    expect(rows[1]?.getAttribute("data-index")).toBe("1");
    expect(rows[2]?.getAttribute("aria-rowindex")).toBe("4");
    expect(container.querySelector("table")?.getAttribute("aria-rowcount")).toBe("1002");
  });

  it("works with row grouping", async () => {
    const container = await render(
      <DataTable
        adapter={adapter}
        columns={COLUMNS}
        config={CONFIG}
        rowGrouping={["group"]}
      />,
    );
    expect(drawnRows(container)).toHaveLength(2);
    await act(async () => {
      (container.querySelector('[aria-label="Expand group A"]') as HTMLElement).click();
    });
    await settle();
    expect(drawnRows(container).length).toBeGreaterThan(5);
    expect(drawnRows(container).length).toBeLessThan(40);
  });

  it("goes back to the top when the page changes", async () => {
    const container = await render(
      <DataTable
        adapter={adapter}
        columns={COLUMNS}
        config={{ ...CONFIG, defaultPageSize: 500 }}
      />,
    );
    await scrollTo(container, 4000);
    expect(scroller(container).scrollTop).toBe(4000);
    await act(async () => {
      (container.querySelector('[aria-label="Go to next page"]') as HTMLElement).click();
    });
    await settle();
    expect(scroller(container).scrollTop).toBe(0);
    // Browsers fire this on their own when scrollTop changes; jsdom does not.
    await scrollTo(container, 0);
    expect(drawnRows(container)[0]?.textContent).toContain("Row 500");
  });
});
