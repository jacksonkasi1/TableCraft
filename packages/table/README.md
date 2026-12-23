# @tablecraft/table

Schema-driven data table for React — built on TanStack Table + Shadcn UI with native TableCraft engine support.

## Links

- [GitHub](https://github.com/jacksonkasi1/TableCraft)
- [Documentation](https://jacksonkasi.gitbook.io/tablecraft/)

## Install

```bash
bun add @tablecraft/table
# or
npm install @tablecraft/table
# or
yarn add @tablecraft/table
# or
pnpm add @tablecraft/table
```

## Peer Dependencies

```bash
bun add @tanstack/react-table@^8 react react-dom
```

The default `@tablecraft/table` import continues to use TanStack Table v8.

### TanStack Table v9

Use `@tanstack/react-table` 9.3.1 or later in the v9 series, then import
`DataTable` from `@tablecraft/table/v9`. The v9 entry point uses TanStack’s
`useLegacyTable` adapter and exports its `ColumnDef` type for manual columns.
The other TableCraft props, data adapters, and CSS import stay the same.
See the [TanStack compatibility guide][guide] for supported versions and
migration details.

[guide]: https://github.com/jacksonkasi1/TableCraft/blob/main/docs/tanstack-compatibility.md

```sh
bun add @tablecraft/table @tanstack/react-table@^9.3.1 react react-dom
```

```tsx
import { createStaticAdapter } from "@tablecraft/table";
import { DataTable, type ColumnDef } from "@tablecraft/table/v9";

type User = { id: string; name: string };

const columns: ColumnDef<User>[] = [{ accessorKey: "name", header: "Name" }];
const adapter = createStaticAdapter<User>([{ id: "1", name: "Erkka" }]);

export function UsersTable() {
  return <DataTable adapter={adapter} columns={columns} />;
}
```

## Optional Dependencies

For Excel export support, install `exceljs`:

```bash
bun add exceljs
```

> **Note:** Excel export is optional — if `exceljs` is not installed, the export feature will gracefully fall back to CSV/JSON formats.

## Tailwind CSS v4 Setup

`@tablecraft/table` uses Tailwind utility classes and ships a standalone CSS file for cursor, column-resizing, and interaction styles.

### 1. Import the styles

Add the following import to your main CSS file (e.g. `index.css`):

```css
@import "tailwindcss";
@import "@tablecraft/table/styles.css";
```

This gives you cursor pointers on interactive elements, column-resize handles, and other table-specific styles out of the box.

### 2. Add the `@source` directive

Tailwind CSS v4 needs to scan the package source to detect utility classes used by the table components. Add the `@source` directive pointing to the package's `src/` directory:

```css
@source "<path-to-root>/node_modules/@tablecraft/table/src";
```

The path is **relative to your CSS file**, not the project root. For example:

| CSS file location        | `@source` path                                           |
| ------------------------ | -------------------------------------------------------- |
| `src/index.css`          | `@source "../node_modules/@tablecraft/table/src";`       |
| `src/styles/global.css`  | `@source "../../node_modules/@tablecraft/table/src";`    |
| `apps/web/src/index.css` | `@source "../../../node_modules/@tablecraft/table/src";` |

> **Tip:** Count the directories between your CSS file and the project root's `node_modules/`. Each level up is one `../`.

### Full example

```css
@import "tailwindcss";
@import "@tablecraft/table/styles.css";
@import "tw-animate-css";

@source "../../../node_modules/@tablecraft/table/src";
```

## Features

- **Auto-generated columns** — Columns generated from your table config metadata
- **Built-in filtering** — Advanced filter UI with date presets, multi-select, and custom operators
- **Sorting & pagination** — Client-side or server-side with URL state sync
- **Export** — CSV, JSON, and Excel export built-in
- **Responsive** — Mobile-friendly with collapsible columns
- **Accessible** — WCAG compliant with keyboard navigation
- **Theming** — Dark mode support via Tailwind CSS

## Quick Example

```tsx
import { DataTable, useTablecraftAdapter } from "@tablecraft/table";
import { client } from "./client";

function UsersPage() {
  const adapter = useTablecraftAdapter({
    client,
    table: "users",
  });

  return (
    <DataTable
      adapter={adapter}
      columns={[
        { id: "name", header: "Name", sortable: true, searchable: true },
        { id: "email", header: "Email", sortable: true },
        { id: "status", header: "Status", filterable: true },
        { id: "createdAt", header: "Created", sortable: true },
      ]}
      features={{
        search: true,
        filters: true,
        sort: true,
        pagination: true,
        export: true,
        columnVisibility: true,
      }}
    />
  );
}
```

## Static Data Example

```tsx
import { DataTable, useStaticAdapter } from "@tablecraft/table";

function UsersTable({ users }: { users: User[] }) {
  const adapter = useStaticAdapter({
    data: users,
    pageSize: 25,
  });

  return (
    <DataTable
      adapter={adapter}
      columns={[
        { id: "name", header: "Name" },
        { id: "email", header: "Email" },
        { id: "status", header: "Status", filterable: true },
      ]}
      features={{
        search: true,
        filters: true,
        pagination: true,
      }}
    />
  );
}
```

## Column Renderers

Built-in renderers for common data types:

```tsx
import { renderers } from "@tablecraft/table";

const columns = [
  { id: "name", header: "Name", cell: renderers.text() },
  { id: "avatar", header: "Avatar", cell: renderers.image() },
  { id: "email", header: "Email", cell: renderers.link({ href: (row) => `mailto:${row.email}` }) },
  { id: "status", header: "Status", cell: renderers.badge({ variants: { active: "success" } }) },
  { id: "progress", header: "Progress", cell: renderers.progress() },
  { id: "createdAt", header: "Created", cell: renderers.date({ format: "MMM d, yyyy" }) },
  { id: "isActive", header: "Active", cell: renderers.boolean() },
];
```

## Opt-in Options

Everything below is off by default. Turn on only what you need.

```tsx
<DataTable
  adapter={adapter}
  getRowClassName={({ row }) => (row.isLate ? "bg-red-50" : undefined)}
  exportConfig={{
    entityName: "orders",
    // Export-only column, placed after the first of `after` that is exported
    companionColumns: [{ key: "gst", label: "GST", after: ["amount"] }],
    // One table row -> many file rows (e.g. one per stop)
    expandRows: (rows) => rows.flatMap((r) => r.stops.map((s) => ({ ...r, stop: s.name }))),
  }}
  config={{
    columnResizingTableId: "orders",    // storage key for the options below
    enableColumnPinning: true,          // pin one column left and one right from the View menu; Actions stays last
    pinSelectColumn: true,              // keep the checkbox pinned left (default true)
    pinActionsColumn: true,             // keep Actions pinned right (default true)
    defaultPins: { left: null },        // starting pins: a column id, or null for none
    persistColumnVisibility: true,      // remember hidden columns
    defaultColumnVisibility: { notes: false },
    resetPageOnFilterChange: true,      // back to page 1 when search or date changes
    settingsContent: <MyToggle />,      // your own controls in the settings popover
    theme: {
      headerBackground: "var(--primary)",
      headerForeground: "#fff",
      rowHoverBackground: "#fce8e6",
      pinnedBackground: "var(--card)",
    },
  }}
/>
```

The settings popover has **Reset Column Order**, **Reset Column Widths** and **Reset Table Layout** (order, hidden
columns and widths together).

### Large pages (virtualization)

Draw only the rows on screen, so pages of 500 or 1,000 rows stay smooth:

```tsx
<DataTable
  adapter={adapter}
  config={{
    virtualization: true,               // or { height: "70vh", estimateRowHeight: 41, overscan: 10 }
    pageSizeOptions: [50, 100, 500, 1000],
  }}
/>
```

- The table gets its own scroll area (`height`, default 600px) with a sticky header. Selection covers every row
  on the page, not only the rows drawn.
- The first 100 rows show at once and the rest load in the background, so nobody waits for the whole page. Turn it off
  with `virtualization: { progressiveLoading: false }`. It is not used with `rowGrouping` or `getSubRows`.
- The background rows come in one request when the backend allows that page size. Otherwise the page is split into
  requests of the backend's limit, at most 3 at a time. The TableCraft engine allows 100 rows per request unless you
  raise `maxPageSize` in the table's pagination config; raising it to your largest page size is fastest.
- A split page needs a stable order: sort by a unique column, or rows with equal values can move between requests.
- Export and select all wait for, or include, the rows that are still loading.
- Rows leave the DOM when scrolled away, so keep edit state outside the cell. The browser's own find (Ctrl/Cmd+F) only
  sees the rows drawn.

`createTableCraftAdapter({ ..., queryParams: { companyId: "123" } })` sends fixed query params with every table and
metadata request.

A data column pinned right sits next to Actions. If your Actions cell is wider than its column size (48px by default) and
column resizing is off, set `--table-actions-width` on a parent element to its real width.

Theme colours and pinned columns need `@import "@tablecraft/table/styles.css";`.

## URL State Sync

Automatic URL synchronization for filters, sorting, and pagination:

```tsx
import { DataTable, useTablecraftAdapter, useUrlState } from "@tablecraft/table";

function UsersPage() {
  const urlState = useUrlState();
  const adapter = useTablecraftAdapter({
    client,
    table: "users",
    initialState: urlState,
  });

  return <DataTable adapter={adapter} />;
}
```

## Troubleshooting

### "Invalid hook call" Error (Duplicate React)

If you see this error:

```
Invalid hook call. Hooks can only be called inside of the body of a function component.
You might have more than one copy of React in the same app.
```

**Why it happens:** `@tablecraft/table` depends on packages like `@radix-ui/react-popover` which also depend on React. Some package managers may install a separate copy of React inside the package's own `node_modules`, causing two React instances to run at the same time — which breaks React hooks.

**Fix for Vite:**

```ts
// vite.config.ts
import { defineConfig } from "vite";

export default defineConfig({
  resolve: {
    dedupe: ["react", "react-dom"],
  },
});
```

**Fix for Webpack / Next.js:**

```js
// next.config.js or webpack.config.js
module.exports = {
  webpack: (config) => {
    config.resolve.alias = {
      ...config.resolve.alias,
      react: require.resolve("react"),
      "react-dom": require.resolve("react-dom"),
    };
    return config;
  },
};
```

This forces your bundler to use a single copy of React across all dependencies.

## License

MIT
