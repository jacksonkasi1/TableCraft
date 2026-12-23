import type { ColumnPinningState } from "@tanstack/react-table-v8";

/**
 * Column pinning that the user controls from the View menu: at most ONE data column on the left and ONE on the right.
 * The selection checkbox stays first on the left, the Actions column stays last on the right and is never unpinnable.
 *
 * `UserPins` is what the user chose. `undefined` = nothing chosen (left falls back to the first data column, right
 * to none); `null` = the user unpinned that side on purpose.
 */
export type UserPins = { left?: string | null; right?: string | null; /** `false` = Actions unpinned on purpose. */ actions?: boolean };

export const PIN_EXPAND_ID = "__expand";
export const PIN_SELECT_ID = "select";
export const PIN_ACTIONS_ID = "__actions";

/** Pages add Actions as a real column: id `__actions` (most apps) or `actions` (Booking). Both are the Actions column. */
const ACTIONS_IDS = new Set([PIN_ACTIONS_ID, "actions"]);
const SYSTEM_IDS = new Set([PIN_EXPAND_ID, PIN_SELECT_ID, ...ACTIONS_IDS]);

export function isActionsColumnId(id: string): boolean {
  return ACTIONS_IDS.has(id);
}

export function isSystemColumnId(id: string): boolean {
  return SYSTEM_IDS.has(id);
}

/** localStorage key of a table's saved pins (same table id as the saved hidden columns). */
export function columnPinningStorageKey(tableId: string): string {
  return `tablecraft-column-pinning-${tableId}`;
}

type StorageLike = Pick<Storage, "getItem" | "setItem" | "removeItem">;

function defaultStorage(): StorageLike | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

function cleanSide(value: unknown): string | null | undefined {
  if (value === null) return null;
  return typeof value === "string" && value.length > 0 && !isSystemColumnId(value) ? value : undefined;
}

/** Reads the saved pins. Anything unreadable gives "nothing chosen". */
export function readUserPins(tableId: string, storage: StorageLike | null = defaultStorage()): UserPins {
  if (!storage) return {};
  try {
    const saved: unknown = JSON.parse(storage.getItem(columnPinningStorageKey(tableId)) ?? "null");
    if (!saved || typeof saved !== "object" || Array.isArray(saved)) return {};
    const { left, right, actions } = saved as Record<string, unknown>;
    const pins: UserPins = {};
    const cleanLeft = cleanSide(left);
    const cleanRight = cleanSide(right);
    if (cleanLeft !== undefined) pins.left = cleanLeft;
    if (cleanRight !== undefined) pins.right = cleanRight;
    if (typeof actions === "boolean") pins.actions = actions;
    return pins;
  } catch {
    return {};
  }
}

/** Saves the pins; nothing chosen removes the entry. */
export function writeUserPins(tableId: string, pins: UserPins, storage: StorageLike | null = defaultStorage()): void {
  if (!storage) return;
  try {
    if (pins.left === undefined && pins.right === undefined && pins.actions === undefined) {
      storage.removeItem(columnPinningStorageKey(tableId));
    } else {
      storage.setItem(columnPinningStorageKey(tableId), JSON.stringify(pins));
    }
  } catch {
    // ignore (private mode, quota)
  }
}

/**
 * The pinning TanStack gets: `{ left: [expand?, select?, id?], right: [id?, actions?] }`.
 * `dataIds` are the visible data columns in their current order. A pin on a column that is hidden or no longer exists
 * counts as not chosen, so hiding a pinned column puts that slot back to its default.
 */
export function resolveColumnPinning({
  dataIds,
  user,
  hasExpand = false,
  hasSelect = false,
  hasActions = false,
  actionsId,
  pinSelect = true,
  pinActions = true,
}: {
  dataIds: readonly string[];
  user: UserPins;
  hasExpand?: boolean;
  hasSelect?: boolean;
  hasActions?: boolean;
  /** The id of the Actions column when the page added it as a column (`__actions` or `actions`). Implies `hasActions`. */
  actionsId?: string;
  /** Keep the expand and selection columns pinned on the left. Default `true`. */
  pinSelect?: boolean;
  /** Keep Actions pinned on the right. Default `true`. A right data pin still pins Actions so it stays last. */
  pinActions?: boolean;
}): { left: string[]; right: string[] } {
  const present = (id: string | null | undefined): id is string => typeof id === "string" && dataIds.includes(id);
  const leftChoice = user.left;
  const left = leftChoice === null ? undefined : present(leftChoice) ? leftChoice : dataIds.find((id) => id !== user.right);
  // Default right pin: Actions when the table has one (it is always last), otherwise the last visible data column.
  // The user's choice wins; `null` is "unpinned on purpose".
  let right: string | undefined;
  if (present(user.right)) right = user.right !== left ? user.right : undefined;
  else if (user.right !== null && !(hasActions || actionsId)) right = [...dataIds].reverse().find((id) => id !== left);
  const actionsPinned = Boolean(hasActions || actionsId) && ((user.actions ?? pinActions) || right !== undefined);
  // The checkbox stays first, so a left data pin pins it too.
  const selectPinned = pinSelect || left !== undefined;
  return {
    left: [
      ...(hasExpand && selectPinned ? [PIN_EXPAND_ID] : []),
      ...(hasSelect && selectPinned ? [PIN_SELECT_ID] : []),
      ...(left ? [left] : []),
    ],
    right: [...(right ? [right] : []), ...(actionsPinned ? [actionsId ?? PIN_ACTIONS_ID] : [])],
  };
}

function sameList(a: readonly string[] | undefined, b: readonly string[] | undefined): boolean {
  const x = a ?? [];
  const y = b ?? [];
  return x.length === y.length && x.every((id, i) => id === y[i]);
}

function newestDataId(ids: readonly string[] | undefined): string | null {
  const data = (ids ?? []).filter((id) => !isSystemColumnId(id));
  return data.length > 0 ? data[data.length - 1]! : null;
}

/**
 * Turns a TanStack pinning change (`column.pin(...)`) into the user's choice. TanStack appends the pinned column, so the
 * newest data id on a side wins and the previous one is released (one slot per side). Only a side that changed is
 * updated, so pinning on the right does not turn the default left pin into a saved choice.
 */
export function applyPinningChange(
  previous: ColumnPinningState,
  next: ColumnPinningState,
  user: UserPins,
): UserPins {
  const result: UserPins = { ...user };
  if (!sameList(previous.left, next.left)) result.left = newestDataId(next.left);
  if (!sameList(previous.right, next.right)) result.right = newestDataId(next.right);
  return result;
}

/** Hiding a pinned column returns that slot to its default (the saved choice is dropped). */
export function releaseUserPin(user: UserPins, columnId: string): UserPins {
  const result: UserPins = { ...user };
  if (result.left === columnId) delete result.left;
  if (result.right === columnId) delete result.right;
  return result;
}

/** The visible data column ids in display order (the View menu order), system columns excluded. */
export function orderedVisibleDataIds(
  ids: readonly string[],
  columnOrder: readonly string[],
  visibility: Record<string, boolean | undefined>,
): string[] {
  const data = ids.filter((id) => !isSystemColumnId(id) && visibility[id] !== false);
  if (columnOrder.length === 0) return data;
  return [...data].sort((a, b) => {
    const ai = columnOrder.indexOf(a);
    const bi = columnOrder.indexOf(b);
    if (ai === -1) return 1;
    if (bi === -1) return -1;
    return ai - bi;
  });
}

type PinnableColumn = { id: string };

/** The resolved pinning: column ids on each side, in display order. */
export type PinnedSides = { left?: readonly string[]; right?: readonly string[] };

export type PinnedCellProps = {
  attrs: {
    "data-pinned"?: "left" | "right";
    "data-pin-edge"?: "left" | "right";
    "data-pin-data"?: "true";
    "data-pin-first"?: "true";
    /** A right pin nobody chose (the default last data column): phones may release it. */
    "data-pin-default"?: "true";
  };
  style: { position?: "sticky"; left?: number; right?: number | string };
};

/**
 * Sticky position and styling hooks of one header or body cell. `position: sticky` with
 * `left: column.getStart("left")` / `right: column.getAfter("right")`; the theme draws the divider shadow on the inner
 * edge (`data-pin-edge`), the cell background and the phone width cap (`data-pin-data`).
 *
 * A right pin that sits before Actions must clear the Actions column's real width, which the app may fit to its buttons
 * after layout: the app publishes it as `--table-actions-width` on the table wrapper (48px = the column size until then).
 */
export function getPinnedCellProps(
  column: PinnableColumn,
  options: {
    enabled: boolean;
    /** The resolved pinning (see `resolveColumnPinning`). */
    pinning?: PinnedSides;
    /** Width of a rendered column, `undefined` when it is hidden or missing. */
    sizeOf?: (columnId: string) => number | undefined;
    firstDataId?: string;
    actionsSize?: number;
    defaultRightId?: string;
  },
): PinnedCellProps {
  if (!options.enabled) return { attrs: {}, style: {} };
  const attrs: PinnedCellProps["attrs"] = {};
  const style: PinnedCellProps["style"] = {};
  if (options.firstDataId !== undefined && column.id === options.firstDataId) attrs["data-pin-first"] = "true";
  // Worked out from the pinning state and column widths (not TanStack column methods), so v8 and v9 behave the same.
  const sizeOf = options.sizeOf ?? (() => undefined);
  const left = (options.pinning?.left ?? []).filter((id) => sizeOf(id) !== undefined);
  const right = (options.pinning?.right ?? []).filter((id) => sizeOf(id) !== undefined);
  const side = left.includes(column.id) ? "left" : right.includes(column.id) ? "right" : false;
  if (!side) return { attrs, style };
  attrs["data-pinned"] = side;
  if (!isSystemColumnId(column.id)) attrs["data-pin-data"] = "true";
  style.position = "sticky";
  const sum = (ids: readonly string[]) => ids.reduce((total, id) => total + (sizeOf(id) ?? 0), 0);
  if (side === "left") {
    const index = left.indexOf(column.id);
    style.left = sum(left.slice(0, index));
    if (index === left.length - 1) attrs["data-pin-edge"] = "left";
  } else {
    const index = right.indexOf(column.id);
    const after = sum(right.slice(index + 1));
    const actions = options.actionsSize;
    style.right =
      actions !== undefined && !isActionsColumnId(column.id) && after >= actions
        ? `calc(${after - actions}px + var(--table-actions-width, ${actions}px))`
        : after;
    if (index === 0) attrs["data-pin-edge"] = "right";
    if (options.defaultRightId !== undefined && column.id === options.defaultRightId) attrs["data-pin-default"] = "true";
  }
  return { attrs, style };
}

/**
 * The user's choice after "Pin left", "Pin right" or "Unpin" on one column. Moving a column to the other side empties
 * the side it left (`null` = unpinned on purpose), the same as a TanStack `column.pin()` change.
 */
export function pinUserChoice(
  user: UserPins,
  current: PinnedSides,
  columnId: string,
  side: "left" | "right" | false,
): UserPins {
  const result: UserPins = { ...user };
  if (isActionsColumnId(columnId)) {
    // Actions is always last: it is either pinned right or scrolls with the table.
    result.actions = side !== false;
    // Unpinning Actions also frees a right data pin, which would otherwise keep Actions pinned.
    if (side === false && result.right) result.right = null;
    return result;
  }
  const onLeft = (current.left ?? []).includes(columnId);
  const onRight = (current.right ?? []).includes(columnId);
  if (side === "left") {
    result.left = columnId;
    if (onRight || result.right === columnId) result.right = null;
  } else if (side === "right") {
    result.right = columnId;
    if (onLeft || result.left === columnId) result.left = null;
  } else {
    if (onLeft) result.left = null;
    if (onRight) result.right = null;
  }
  return result;
}
