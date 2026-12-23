# Changelog

All notable changes to TableCraft will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## Unreleased

## [0.2.30] - 2026-12-24

### Fixed

- `@tablecraft/table`: exporting after "Select all" while a large page is still loading waits for the remaining rows.
- `@tablecraft/table`: exporting right after a page, sort or search change saves the new rows, not the previous ones.
- `@tablecraft/table`: unticking a row while the page loads no longer stops the remaining rows from being selected.
- `@tablecraft/table`: background loading keeps rows without an id, works with page sizes that do not split evenly,
  does not wait forever for metadata, and shows nothing more once a request has failed.
- `@tablecraft/table`: `aria-rowcount` and `aria-rowindex` count open detail rows in virtualized tables.

## [0.2.29] - 2026-12-24

### Added

- `@tablecraft/table`: opt-in column pinning from the View menu (`enableColumnPinning`): one data column left, one
  right, the checkbox first and Actions last, saved per table. Works with TanStack Table v8 and v9.
  `pinSelectColumn`, `pinActionsColumn` and `defaultPins` control what is pinned by default.
- `@tablecraft/table`: `config.theme` for header, row hover and pinned cell colours (CSS variables in `styles.css`).
- `@tablecraft/table`: `persistColumnVisibility`, `defaultColumnVisibility`, `resetPageOnFilterChange`,
  `settingsContent`, `getRowClassName`, and **Reset Table Layout** / **Reset Column Widths** in the settings popover.
- `@tablecraft/table`: export `companionColumns` and `expandRows`.
- `@tablecraft/table`: `queryParams` on `createTableCraftAdapter`.
- `@tablecraft/table`: `config.virtualization` draws only the rows on screen, with a sticky header, for pages of 500+
  rows. The first 100 rows show at once and the rest load in the background, within the backend's page size limit
  (`progressiveLoading: false` turns this off).

### Fixed

- `@tablecraft/table`: Actions stays the last column after drag, reset, and newly added columns; stale column ids are
  dropped from the saved order.
- `@tablecraft/table`: Reset Column Widths restores the configured widths and is not overwritten by the debounced save;
  invalid saved widths are ignored and widths reload when `tableId` changes.
- `@tablecraft/table`: column toggles update the URL right away, and a literal `%` in a link no longer breaks the table.
- `@tablecraft/table`: search text is sent as typed (only trimmed); the request adapter encodes it once.
- `@tablecraft/table`: the toolbar wraps on narrow screens.
- `@tablecraft/table`: `adapter.export()` sends the adapter's `queryParams`.
- `@tablecraft/table`: saved column visibility reloads when `columnResizingTableId` changes without a remount.
- `@tablecraft/table`: `accessorFn` columns without an `id` can be pinned and keep their saved order.
- `@tablecraft/table`: adapter `queryParams` keep a relative URL relative, so an axios `baseURL` still applies.
- `@tablecraft/table`: fetching selected rows by id uses short URLs and at most 4 requests at a time.
- `@tablecraft/table`: an export with no rows after `expandRows`, or one that fails, says so instead of leaving
  "Preparing export..." on screen; `removeHeaders` also applies to `companionColumns`.
- `@tablecraft/table`: Reset Column Widths restores columns with a dotted `accessorKey`.

## [0.2.28] - 2026-10-22

Also releases `@tablecraft/adapter-sveltekit` 0.3.0.

### Added

- Timezone-aware CSV and XLSX exports via `timeZone` and `locale` on export
  config and `exportData()`, plus `createTimezoneExportTransform`.
- `@tablecraft/adapter-sveltekit`: SvelteKit 3 support (SvelteKit 2.57.1+ still
  supported) and an exported `Handle` type.

### Changed

- `react-day-picker` dependency upgraded to v10.
- Dev tooling upgraded to the latest majors: TypeScript 7 (TypeScript 6 for
  tools that need the compiler API), Vitest 5, Vite 8, ESLint 10, jsdom 30,
  tsup 9 and SvelteKit 3 in the examples. Local development needs Node.js
  24.15+ (or 22.22+).

### Fixed

- `@tablecraft/adapter-sveltekit` no longer imports `base` from `$app/paths`,
  which SvelteKit 3 removed; the base path is now derived from `resolve()`.

## [0.2.27] - 2026-07-12

### Added

- Row grouping with controlled and imperative expansion APIs.
- Static and lazy tree adapters backed by `useTreeAdapter` and `useStaticAdapter`.
- Lazy-tree `sourceKey` lifecycle handling for safe source-switch refetches.
- Cross-page selection and export support across paginated views.
- Custom static-tree ID and child resolvers for arbitrary client hierarchies.
- Toolbar placement APIs (`toolbar` and `toolbarPlacement` options).
- Retail hierarchy demonstration and PostgreSQL integration coverage for the
  end-to-end Hono example.

### Changed

- Stable lazy-tree adapter identity without unnecessary root refetches on
  re-render.
- Deterministic retail sorting and pagination in the integration demo.
- Exact selected-ID validation when persisting tree selection state.
- Improved grouping callback consistency for controlled and uncontrolled
  group expansion.
- Patched Next.js peer dependency floors to `>=15.5.18 <16` or `>=16.2.6`.

### Fixed

- Interactive cell controls no longer select or click rows on click or focus.
- Group rows are excluded from selection and row-action handlers.
- Stale tree requests and source-switch data are safely cancelled on unmount
  and re-source.
- CSV formula injection protection by prefixing dangerous cells with a tab.
- CSV download test harness behavior aligned with the production export flow.
- Tree URL query parameter cleanup when a tree adapter unmounts.
- Duplicate and cyclic tree handling in the static adapter.

### Security

- `@tablecraft/adapter-next` now requires Next.js `>=15.5.18 <16` or
  `>=16.2.6`, excluding releases affected by
  [GHSA-gx5p-jg67-6x7h](https://github.com/advisories/GHSA-gx5p-jg67-6x7h) and
  [GHSA-26hh-7cqf-hhc6](https://github.com/advisories/GHSA-26hh-7cqf-hhc6).
- Prevented unsafe CSV formula execution by neutralizing `=`, `+`, `-`, `@`,
  tab, and carriage-return prefixes.
- Disabled persisted checkout credentials in the CI checkout step.

See [#38](https://github.com/jacksonkasi1/TableCraft/pull/38) for the full
release pull request.

## [0.1.1] - 2026-04-30

### Security
- **CRITICAL**: Fixed supply chain attack in `axios` by forcing bump to `^1.15.2` globally (CVE-2026-34841).
- **HIGH**: Patched SQL Injection vulnerability in `@tablecraft/engine` by bumping `drizzle-orm` to `^0.45.2`.
- **HIGH**: Resolved Arbitrary File Read and Path Traversal in `vite` by bumping to `^6.4.3`.
- **HIGH**: Fixed BODY_SIZE_LIMIT bypass and DoS in SvelteKit by bumping `@sveltejs/kit` to `^2.58.0`.
- **HIGH**: Mitigated transitive `undici` WebSocket overflows in `@tablecraft/table` dev dependencies by bumping `jsdom` to `^29.1.1`.
- **HIGH**: Protected Next.js adapter from Server Component DoS by enforcing `next` peer dependency `>=16.2.3`.
- **MODERATE**: Upgraded `hono` (`^4.12.14`), `elysia` (`^1.4.28`), `tsup` (`^8.5.1`), and `postcss` (`^8.5.12`).

### Changed
- Published updated packages: `@tablecraft/client@0.1.12`, `@tablecraft/table@0.2.26`, `@tablecraft/codegen@0.0.11`, `@tablecraft/plugin-cache@0.1.0-beta.6`, and all framework adapters.

## [0.1.0] - 2026-02-18

### Added
- **Core Engine:** Drizzle-based table query builder engine (`@tablecraft/engine`).
- **Pagination Strategies:** Cursor and Offset pagination.
- **Client SDK:** Type-safe Client SDK (`@tablecraft/client`).
- **Axios Adapter:** Built-in adapter (`createAxiosFetchAdapter`).
- **React Hooks:** Hooks (`useTableQuery`, `useTableMeta`).
- **Server Adapters:** Native adapters for Hono, Next.js, Express, and Elysia.
- **UI Components:** `DataTable` built on Shadcn UI (`@tablecraft/table`).
- **Documentation:** Initial release.

[0.1.1]: https://github.com/jacksonkasi1/TableCraft/releases/tag/v0.1.1
[0.1.0]: https://github.com/jacksonkasi1/TableCraft/releases/tag/v0.1.0
