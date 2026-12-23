import { describe, expect, test } from "vitest";
import {
  applyPinningChange,
  columnPinningStorageKey,
  getPinnedCellProps,
  isActionsColumnId,
  orderedVisibleDataIds,
  pinUserChoice,
  readUserPins,
  releaseUserPin,
  resolveColumnPinning,
  writeUserPins,
  type UserPins,
} from "../src/utils/column-pinning";
import { createTable, getCoreRowModel, type ColumnDef, type ColumnPinningState } from "@tanstack/react-table-v8";

class MemoryStorage {
  private map = new Map<string, string>();
  getItem(key: string) {
    return this.map.get(key) ?? null;
  }
  setItem(key: string, value: string) {
    this.map.set(key, value);
  }
  removeItem(key: string) {
    this.map.delete(key);
  }
}

const DATA = ["code", "name", "status", "region"];
const resolve = (user: UserPins, overrides: Partial<Parameters<typeof resolveColumnPinning>[0]> = {}) =>
  resolveColumnPinning({ dataIds: DATA, user, hasSelect: true, hasActions: true, ...overrides });

const sizeIn = (table: { getColumn: (id: string) => { getSize: () => number } | undefined }) =>
  (id: string) => table.getColumn(id)?.getSize();

describe("resolveColumnPinning", () => {
  test("default: checkbox and first data column left, only Actions right", () => {
    expect(resolve({})).toEqual({ left: ["select", "code"], right: ["__actions"] });
  });

  test("a chosen left and right column, Actions last, checkbox first", () => {
    expect(resolve({ left: "status", right: "region" })).toEqual({
      left: ["select", "status"],
      right: ["region", "__actions"],
    });
  });

  test("null means the user unpinned that side", () => {
    expect(resolve({ left: null })).toEqual({ left: ["select"], right: ["__actions"] });
  });

  test("a pin on a hidden or missing column falls back to the default", () => {
    expect(resolve({ left: "gone", right: "gone" })).toEqual({ left: ["select", "code"], right: ["__actions"] });
    expect(resolve({ left: "name" }, { dataIds: ["code", "status"] })).toEqual({
      left: ["select", "code"],
      right: ["__actions"],
    });
  });

  test("the default left skips the column pinned right", () => {
    expect(resolve({ right: "code" })).toEqual({ left: ["select", "name"], right: ["code", "__actions"] });
  });

  test("no Actions column: the right pin is last; no selection: nothing before the left pin", () => {
    expect(resolve({ right: "region" }, { hasActions: false, hasSelect: false })).toEqual({
      left: ["code"],
      right: ["region"],
    });
  });

  describe("a table without Actions", () => {
    const plain = (user: UserPins, dataIds: string[] = DATA) =>
      resolveColumnPinning({ dataIds, user, hasSelect: true });

    test("default: first data column left, last data column right", () => {
      expect(plain({})).toEqual({ left: ["select", "code"], right: ["region"] });
    });

    test("hiding the last column moves the right default to the next last visible one", () => {
      expect(plain({}, ["code", "name", "status"])).toEqual({ left: ["select", "code"], right: ["status"] });
    });

    test("hiding the first column moves the left default", () => {
      expect(plain({}, ["name", "status", "region"])).toEqual({ left: ["select", "name"], right: ["region"] });
    });

    test("one data column is only pinned left", () => {
      expect(plain({}, ["code"])).toEqual({ left: ["select", "code"], right: [] });
    });

    test("the user's choice wins: a chosen right, an unpinned right (null), a chosen left that is the last column", () => {
      expect(plain({ right: "name" })).toEqual({ left: ["select", "code"], right: ["name"] });
      expect(plain({ right: null })).toEqual({ left: ["select", "code"], right: [] });
      expect(plain({ left: "region" })).toEqual({ left: ["select", "region"], right: ["status"] });
    });

    test("a saved right pin on a hidden column falls back to the default", () => {
      expect(plain({ right: "gone" })).toEqual({ left: ["select", "code"], right: ["region"] });
    });
  });

  test("a table with an `actions` column id has no data column on the right by default", () => {
    expect(resolve({}, { hasActions: false, actionsId: "actions" })).toEqual({
      left: ["select", "code"],
      right: ["actions"],
    });
  });

  test("expand column comes before the checkbox", () => {
    expect(resolve({}, { hasExpand: true }).left).toEqual(["__expand", "select", "code"]);
  });

  test("nothing to pin yet (columns still loading)", () => {
    expect(resolve({}, { dataIds: [] })).toEqual({ left: ["select"], right: ["__actions"] });
  });
});

describe("pinning through TanStack column.pin()", () => {
  type Row = Record<string, string>;
  const columns: ColumnDef<Row>[] = [
    { id: "select", size: 40, enableHiding: false },
    ...DATA.map((id) => ({ id, accessorKey: id }) as ColumnDef<Row>),
    { id: "__actions", size: 48, enableHiding: false },
  ];

  function setup(initial: UserPins = {}) {
    let user = initial;
    let state: ColumnPinningState = resolve(user);
    const table = createTable<Row>({
      data: [],
      columns,
      state: { columnPinning: state } as never,
      onStateChange: () => undefined,
      renderFallbackValue: null,
      getCoreRowModel: getCoreRowModel(),
      enableColumnPinning: true,
      onColumnPinningChange: (updater) => {
        const next = typeof updater === "function" ? updater(state) : updater;
        user = applyPinningChange(state, next, user);
        state = resolve(user);
        table.setOptions((old) => ({ ...old, state: { ...table.initialState, columnPinning: state } }));
      },
    });
    // The React adapter does this on every render: the table needs the full state, not only the pinning part.
    table.setOptions((old) => ({ ...old, state: { ...table.initialState, columnPinning: state } }));
    return { table, get user() { return user; }, get state() { return state; } };
  }

  test("Pin left on another column releases the previous left pin", () => {
    const t = setup();
    t.table.getColumn("status")!.pin("left");
    expect(t.user).toEqual({ left: "status" });
    expect(t.state).toEqual({ left: ["select", "status"], right: ["__actions"] });
  });

  test("Pin right keeps the default left pin and replaces the previous right pin", () => {
    const t = setup();
    t.table.getColumn("name")!.pin("right");
    expect(t.user).toEqual({ right: "name" });
    expect(t.state).toEqual({ left: ["select", "code"], right: ["name", "__actions"] });
    t.table.getColumn("region")!.pin("right");
    expect(t.state).toEqual({ left: ["select", "code"], right: ["region", "__actions"] });
  });

  test("Unpin on the default left leaves the slot empty", () => {
    const t = setup();
    t.table.getColumn("code")!.pin(false);
    expect(t.user).toEqual({ left: null });
    expect(t.state.left).toEqual(["select"]);
  });

  test("moving a column from left to right empties the left slot", () => {
    const t = setup({ left: "status" });
    t.table.getColumn("status")!.pin("right");
    expect(t.state).toEqual({ left: ["select"], right: ["status", "__actions"] });
  });

  test("sticky offsets: left and right from the pinned column widths, edge flags on the inner columns", () => {
    const t = setup({ left: "status", right: "region" });
    const opts = { enabled: true, firstDataId: "code", actionsSize: 48, pinning: t.state, sizeOf: sizeIn(t.table) };
    const status = getPinnedCellProps(t.table.getColumn("status")!, opts);
    expect(status.style).toEqual({ position: "sticky", left: 40 });
    expect(status.attrs).toMatchObject({ "data-pinned": "left", "data-pin-edge": "left", "data-pin-data": "true" });
    const select = getPinnedCellProps(t.table.getColumn("select")!, opts);
    expect(select.style).toEqual({ position: "sticky", left: 0 });
    expect(select.attrs["data-pin-edge"]).toBeUndefined();
    expect(select.attrs["data-pin-data"]).toBeUndefined();
    const region = getPinnedCellProps(t.table.getColumn("region")!, opts);
    expect(region.style.right).toBe("calc(0px + var(--table-actions-width, 48px))");
    expect(region.attrs).toMatchObject({ "data-pinned": "right", "data-pin-edge": "right" });
    const actions = getPinnedCellProps(t.table.getColumn("__actions")!, opts);
    expect(actions.style).toEqual({ position: "sticky", right: 0 });
    expect(actions.attrs["data-pin-edge"]).toBeUndefined();
  });

  test("Actions is the right edge when nothing else is pinned right", () => {
    const t = setup();
    const actions = getPinnedCellProps(t.table.getColumn("__actions")!, { enabled: true, actionsSize: 48, pinning: t.state, sizeOf: sizeIn(t.table) });
    expect(actions.attrs["data-pin-edge"]).toBe("right");
  });

  test("a table without pinning gets no sticky props", () => {
    const t = setup();
    expect(getPinnedCellProps(t.table.getColumn("code")!, { enabled: false })).toEqual({ attrs: {}, style: {} });
  });

  test("the first data column is marked even when it is not pinned", () => {
    const t = setup({ left: "status" });
    const code = getPinnedCellProps(t.table.getColumn("code")!, { enabled: true, firstDataId: "code" });
    expect(code.attrs).toEqual({ "data-pin-first": "true" });
    expect(code.style).toEqual({});
  });
});

describe("applyPinningChange / releaseUserPin", () => {
  test("only the side that changed is saved", () => {
    const before = { left: ["select", "code"], right: ["__actions"] };
    const after = { left: ["select", "code"], right: ["__actions", "name"] };
    expect(applyPinningChange(before, after, {})).toEqual({ right: "name" });
  });

  test("hiding a pinned column drops that choice only", () => {
    expect(releaseUserPin({ left: "a", right: "b" }, "a")).toEqual({ right: "b" });
    expect(releaseUserPin({ left: null, right: "b" }, "x")).toEqual({ left: null, right: "b" });
  });
});

describe("persistence", () => {
  test("round trip per table id, next to the saved hidden columns", () => {
    const storage = new MemoryStorage();
    writeUserPins("/trucks", { left: "name", right: null }, storage);
    expect(readUserPins("/trucks", storage)).toEqual({ left: "name", right: null });
    expect(readUserPins("/bookings", storage)).toEqual({});
    expect(columnPinningStorageKey("/trucks")).toBe("tablecraft-column-pinning-/trucks");
  });

  test("nothing chosen removes the entry", () => {
    const storage = new MemoryStorage();
    writeUserPins("t", { left: "a" }, storage);
    writeUserPins("t", {}, storage);
    expect(storage.getItem(columnPinningStorageKey("t"))).toBeNull();
  });

  test("bad or system values are ignored", () => {
    const storage = new MemoryStorage();
    storage.setItem(columnPinningStorageKey("t"), "not json");
    expect(readUserPins("t", storage)).toEqual({});
    storage.setItem(columnPinningStorageKey("t"), JSON.stringify({ left: "select", right: 3 }));
    expect(readUserPins("t", storage)).toEqual({});
    storage.setItem(columnPinningStorageKey("t"), JSON.stringify(["a"]));
    expect(readUserPins("t", storage)).toEqual({});
  });
});

describe("orderedVisibleDataIds", () => {
  test("follows the saved column order and skips hidden and system columns", () => {
    expect(
      orderedVisibleDataIds(["select", "a", "b", "c", "__actions"], ["select", "c", "a", "b", "__actions"], { b: false }),
    ).toEqual(["c", "a"]);
    expect(orderedVisibleDataIds(["a", "b"], [], {})).toEqual(["a", "b"]);
  });
});

describe.each(["__actions", "actions"])("Actions added as a column with id %s", (actionsId) => {
  type Row = Record<string, string>;
  const columns: ColumnDef<Row>[] = [
    { id: "select", size: 40, enableHiding: false },
    ...DATA.map((id) => ({ id, accessorKey: id }) as ColumnDef<Row>),
    { id: actionsId, size: 96, enableHiding: false },
  ];
  const resolveById = (user: UserPins) =>
    resolveColumnPinning({ dataIds: DATA, user, hasSelect: true, actionsId });

  test("is recognised as Actions and never a data pin", () => {
    expect(isActionsColumnId(actionsId)).toBe(true);
    expect(isActionsColumnId("status")).toBe(false);
    expect(readUserPins("t", { getItem: () => JSON.stringify({ right: actionsId }), setItem() {}, removeItem() {} })).toEqual({});
  });

  test("order is [select][left][...][right][actions], Actions pinned right and last", () => {
    expect(resolveById({})).toEqual({ left: ["select", "code"], right: [actionsId] });
    expect(resolveById({ left: "status", right: "region" })).toEqual({
      left: ["select", "status"],
      right: ["region", actionsId],
    });
  });

  test("the sticky offset of the user's right pin clears the real Actions width", () => {
    const state = resolveById({ right: "region" });
    const table = createTable<Row>({
      data: [],
      columns,
      state: { columnPinning: state } as never,
      onStateChange: () => undefined,
      renderFallbackValue: null,
      getCoreRowModel: getCoreRowModel(),
      enableColumnPinning: true,
    });
    table.setOptions((old) => ({ ...old, state: { ...table.initialState, columnPinning: state } }));
    const opts = { enabled: true, actionsSize: table.getColumn(actionsId)!.getSize(), pinning: state, sizeOf: sizeIn(table) };
    const region = getPinnedCellProps(table.getColumn("region")!, opts);
    expect(region.style.right).toBe("calc(0px + var(--table-actions-width, 96px))");
    const actions = getPinnedCellProps(table.getColumn(actionsId)!, opts);
    expect(actions.style).toEqual({ position: "sticky", right: 0 });
    expect(actions.attrs["data-pinned"]).toBe("right");
    expect(actions.attrs["data-pin-data"]).toBeUndefined();
  });
});

describe("lists with no Actions column", () => {
  test("the last data column is pinned right by default, and not when the user unpinned it", () => {
    expect(resolveColumnPinning({ dataIds: DATA, user: {}, hasSelect: false })).toEqual({ left: ["code"], right: ["region"] });
    expect(resolveColumnPinning({ dataIds: DATA, user: { right: null }, hasSelect: false })).toEqual({ left: ["code"], right: [] });
  });
});

describe("pinUserChoice (View menu)", () => {
  const current = { left: ["select", "code"], right: ["__actions"] };
  test("pin left replaces the left slot", () => {
    expect(pinUserChoice({}, current, "status", "left")).toEqual({ left: "status" });
  });
  test("moving the left column to the right empties the left slot", () => {
    expect(pinUserChoice({}, current, "code", "right")).toEqual({ left: null, right: "code" });
  });
  test("unpin leaves the slot empty on purpose", () => {
    expect(pinUserChoice({}, current, "code", false)).toEqual({ left: null });
  });
});

describe("pinSelect / pinActions options", () => {
  const base = { dataIds: DATA, hasSelect: true, hasActions: true };
  test("Actions and the checkbox can be left unpinned", () => {
    expect(resolveColumnPinning({ ...base, user: { left: null }, pinSelect: false, pinActions: false })).toEqual({
      left: [],
      right: [],
    });
  });
  test("a data pin still pins the checkbox / Actions so they stay first / last", () => {
    expect(resolveColumnPinning({ ...base, user: { left: "status", right: "region" }, pinSelect: false, pinActions: false }))
      .toEqual({ left: ["select", "status"], right: ["region", "__actions"] });
  });
});

describe("Actions pin from the View menu", () => {
  const base = { dataIds: DATA, hasSelect: true, hasActions: true };
  const current = { left: ["select", "code"], right: ["__actions"] };
  test("unpin Actions saves the choice and Actions is no longer pinned", () => {
    const user = pinUserChoice({}, current, "__actions", false);
    expect(user).toEqual({ actions: false });
    expect(resolveColumnPinning({ ...base, user }).right).toEqual([]);
  });
  test("unpinning Actions also frees a right data pin, so nothing stays pinned right", () => {
    const user = pinUserChoice({ right: "region" }, { left: ["select"], right: ["region", "__actions"] }, "__actions", false);
    expect(resolveColumnPinning({ ...base, user }).right).toEqual([]);
  });
  test("pin Actions back on the right", () => {
    expect(pinUserChoice({ actions: false }, current, "__actions", "right")).toEqual({ actions: true });
  });
  test("the Actions choice is saved and read back", () => {
    const storage = new MemoryStorage();
    writeUserPins("t", { actions: false }, storage);
    expect(readUserPins("t", storage)).toEqual({ actions: false });
  });
});
