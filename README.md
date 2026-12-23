<p align="center">
  <img src="./assets/demo.png" alt="TableCraft - Complex table setup in 5 minutes" width="100%" />
</p>

# TableCraft

<div align="center">
  <a href="https://github.com/sponsors/jacksonkasi1">
    <img src="https://img.shields.io/badge/Sponsor-%E2%9D%A4-ff69b4?style=for-the-badge&logo=github" alt="Sponsor TableCraft" />
  </a>
</div>

🚀 Drizzle table query builder engine + Shadcn + Airtable = Complex table setup in 5 minutes instead of 1 hour.

🎉 **[Explore the Demo](https://tablecraft-demo.vercel.app/)** | 📚 **[Explore the Docs](https://jacksonkasi.gitbook.io/tablecraft)**

---

## ✨ Quick Example

### Backend (Hono)

```ts
import { Hono } from "hono";
import { createHonoApp } from "@tablecraft/adapter-hono";
import { defineTable } from "@tablecraft/engine";
import { db } from "./db";
import * as schema from "./db/schema";

const users = defineTable(schema.users).hide("password").search("email", "name").sort("-createdAt");

const app = createHonoApp({
  db,
  schema,
  configs: { users },
});

new Hono().route("/api/engine", app);
```

### Frontend (React)

```tsx
import { DataTable, createTableCraftAdapter } from "@tablecraft/table";

const adapter = createTableCraftAdapter({
  baseUrl: "/api/engine",
  table: "users",
});

export function UsersPage() {
  return <DataTable adapter={adapter} />;
}
```

> **Tailwind CSS v4:** Import the package styles and add the `@source` directive so Tailwind detects the utility classes:
>
> ```css
> @import "tailwindcss";
> @import "@tablecraft/table/styles.css";
> @source "../node_modules/@tablecraft/table/src";
> ```
>
> The `@source` path is relative to your CSS file — adjust based on how deep your CSS file is from the project root's `node_modules/`. See the [`@tablecraft/table` README](./packages/table/README.md#tailwind-css-v4-setup) for a full path reference table.

That's it! 🎉 No column definitions needed.

---

## 🔥 Features

| Feature                      | Description                                                   |
| ---------------------------- | ------------------------------------------------------------- |
| 🏗️ **Auto Columns**          | Columns generated from your Drizzle schema automatically      |
| 🔍 **Global Search**         | Full-text search across all columns with operator support     |
| 📅 **Date Filters**          | Smart date range picker (auto-detects date columns)           |
| 📤 **Export**                | CSV & Excel export with selected/all rows                     |
| 📊 **Sorting**               | Multi-column sorting with URL sync                            |
| 📑 **Pagination**            | Cursor or offset-based pagination                             |
| 🎨 **Column Resizing**       | Drag-to-resize columns with persistence                       |
| 👁️ **Column Visibility**     | Show/hide columns with URL state sync                         |
| 🔗 **URL State Sync**        | Search, filters, sort, page stored in URL for shareable links |
| ⌨️ **Keyboard Navigation**   | Full keyboard accessibility                                   |
| 🔐 **Role-based Visibility** | Control column visibility by user role                        |
| 🗑️ **Soft Delete Support**   | Built-in soft delete filtering                                |

**Plus:** Caching plugin, multiple backend adapters (Hono, Express, Next.js, SvelteKit, Elysia), computed columns, relationships & joins, type generation, OpenAPI spec, and more...

📚 **[Explore all features in the docs →](https://jacksonkasi.gitbook.io/tablecraft)**

---

## 📦 Packages

| Package                       | Description                                          |
| ----------------------------- | ---------------------------------------------------- |
| `@tablecraft/engine`          | Backend query engine for Drizzle ORM                 |
| `@tablecraft/table`           | React data table component (TanStack Table + Shadcn) |
| `@tablecraft/codegen`         | Generate types & adapters from schema                |
| `@tablecraft/client`          | Client utilities for API communication               |
| `@tablecraft/adapter-hono`    | Hono server adapter                                  |
| `@tablecraft/adapter-next`    | Next.js server adapter                               |
| `@tablecraft/adapter-sveltekit` | SvelteKit server adapter                           |
| `@tablecraft/adapter-express` | Express server adapter                               |
| `@tablecraft/adapter-elysia`  | Elysia server adapter                                |
| `@tablecraft/plugin-cache`    | Caching plugin                                       |

---

## 📚 Documentation

Using TanStack Table? See the [v8 and v9 compatibility guide](./docs/tanstack-compatibility.md)
for the install commands, imports, and migration notes.

For full guides, API reference, and examples:

👉 **[jacksonkasi.gitbook.io/tablecraft](https://jacksonkasi.gitbook.io/tablecraft)**

---

## 🌟 Related Projects

- [**tnks-data-table**](https://github.com/jacksonkasi1/tnks-data-table): An example application exploring the capabilities of TableCraft's data table component.

---

## 👥 Contributors

Thank you to everyone who has helped build TableCraft. A bigger circle means more changes.

<p align="center">
  <a href="https://github.com/jacksonkasi1" title="Jackson Kasi"><img src="https://wsrv.nl/?url=avatars.githubusercontent.com/u/109948871&amp;w=240&amp;h=240&amp;fit=cover&amp;mask=circle&amp;output=png" width="120" height="120" alt="Jackson Kasi" /></a>
  <a href="https://github.com/ExploreInsight" title="Chirag Chandel"><img src="https://wsrv.nl/?url=avatars.githubusercontent.com/u/151746267&amp;w=176&amp;h=176&amp;fit=cover&amp;mask=circle&amp;output=png" width="88" height="88" alt="Chirag Chandel" /></a>
  <a href="https://github.com/nikosgram" title="Nikolaos Grammatikos"><img src="https://wsrv.nl/?url=avatars.githubusercontent.com/u/3318873&amp;w=120&amp;h=120&amp;fit=cover&amp;mask=circle&amp;output=png" width="60" height="60" alt="Nikolaos Grammatikos" /></a>
  <a href="https://github.com/chiragpeacockindia" title="Chirag"><img src="https://wsrv.nl/?url=avatars.githubusercontent.com/u/247091466&amp;w=96&amp;h=96&amp;fit=cover&amp;mask=circle&amp;output=png" width="48" height="48" alt="Chirag" /></a>
</p>

---

## 📄 License

MIT

