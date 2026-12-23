// ** import types
import type { ColumnDef } from "@tanstack/react-table";
import type { DataAdapter } from "@tablecraft/table";

// ** import core packages
import { DataTable, createStaticAdapter } from "@tablecraft/table";

interface Shipment extends Record<string, unknown> {
  id: number;
  code: string;
  customer: string;
  origin: string;
  destination: string;
  status: string;
  weight: number;
}

const CITIES = ["Chennai", "Mumbai", "Delhi", "Bengaluru", "Kolkata", "Hyderabad"];
const STATUSES = ["booked", "in transit", "delivered", "late"];

const SHIPMENTS: Shipment[] = Array.from({ length: 5000 }, (_, index) => ({
  id: index + 1,
  code: `SHP-${String(index + 1).padStart(5, "0")}`,
  customer: `Customer ${(index % 83) + 1}`,
  origin: CITIES[index % CITIES.length],
  destination: CITIES[(index + 2) % CITIES.length],
  status: STATUSES[index % STATUSES.length],
  weight: 500 + ((index * 37) % 9000),
}));

const COLUMNS: ColumnDef<Shipment, unknown>[] = [
  { accessorKey: "code", header: "Code", size: 160 },
  { accessorKey: "customer", header: "Customer", size: 220 },
  { accessorKey: "origin", header: "Origin", size: 220 },
  { accessorKey: "destination", header: "Destination", size: 220 },
  { accessorKey: "status", header: "Status", size: 180 },
  { accessorKey: "weight", header: "Weight (kg)", size: 180 },
];

const staticAdapter = createStaticAdapter(SHIPMENTS);

/** Answers like a real API: the more rows a request asks for, the longer it takes. */
const adapter: DataAdapter<Shipment> = {
  ...staticAdapter,
  async query(params, options) {
    await new Promise((resolve) => setTimeout(resolve, 150 + params.pageSize));
    return staticAdapter.query(params, options);
  },
};

/** 1,000 rows per page with only the visible rows in the DOM. */
export function VirtualizedPage() {
  return (
    <div className="container mx-auto space-y-4 px-4 py-8">
      <div>
        <h1 className="text-2xl font-bold">Virtualized table</h1>
        <p className="text-muted-foreground">
          Up to 5,000 rows on one page. The first 100 show at once, the rest load in the
          background, and only the rows on screen are drawn.
        </p>
      </div>
      <DataTable<Shipment>
        adapter={adapter}
        columns={COLUMNS}
        renderSubRow={({ row }) => (
          <div className="p-6">
            {row.code}: {row.origin} to {row.destination}
          </div>
        )}
        getRowClassName={({ row }) => (row.status === "late" ? "text-red-500" : undefined)}
        config={{
          virtualization: { height: "60vh" },
          defaultPageSize: 1000,
          pageSizeOptions: [50, 100, 500, 1000, 5000],
          enableColumnPinning: true,
          enableDateFilter: false,
          columnResizingTableId: "virtualized-demo",
        }}
      />
    </div>
  );
}
