"use client";

// ** import core packages
import { Loader2 } from "lucide-react";

// ** import components
import { Button } from "./components/button";

export interface LoadStatusProps {
  /** Number of rows already loaded for the current page. */
  loadedRows: number;
  /** Number of remaining rows still loading; 0 when the total is unknown. */
  pendingRows: number;
  /** Error from loading the rest of the page, if any. */
  error: Error | null;
  /** Retry callback for recovering from `error`. */
  onRetry: () => void;
}

/**
 * Quiet floating status pill shown over the bottom of a virtualized table
 * while the rest of a large page loads in the background or after an error.
 */
export function LoadStatus({
  loadedRows,
  pendingRows,
  error,
  onRetry,
}: LoadStatusProps) {
  const totalRows = loadedRows + pendingRows;
  const loadingMessage = pendingRows > 0
    ? `Loading rows: ${loadedRows.toLocaleString()} of ${totalRows.toLocaleString()}`
    : "Loading more rows";

  return (
    <div className="pointer-events-none absolute inset-x-0 bottom-3 z-10 flex justify-center px-3">
      {error ? (
        <div
          role="alert"
          className="inline-flex items-center gap-2.5 rounded-full border border-border bg-background px-3 py-1 text-xs text-foreground shadow-md"
        >
          <span>Couldn&apos;t load the rest of this page.</span>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={onRetry}
            className="pointer-events-auto h-6 rounded-full px-2.5 text-xs"
          >
            Retry
          </Button>
        </div>
      ) : (
        <div
          role="status"
          aria-live="off"
          className="inline-flex items-center gap-2 rounded-full border border-border bg-background px-3 py-1 text-xs text-muted-foreground shadow-md"
        >
          <Loader2
            className="h-3.5 w-3.5 shrink-0 animate-spin motion-reduce:animate-none"
            aria-hidden="true"
          />
          <span>{loadingMessage}</span>
        </div>
      )}
    </div>
  );
}
