// @vitest-environment jsdom

/**
 * Tests for export-utils.ts
 *
 * The CSV conversion logic is pure/synchronous and fully testable.
 * The DOM download path is verified via mocking document.createElement.
 * exportToExcel is not tested here since it requires the optional exceljs peer dep.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
	createTimezoneExportTransform,
	exportData,
	exportToCSV,
} from "../src/utils/export-utils";
import { insertCompanionColumns } from "../src/export";

// ─── helpers ─────────────────────────────────────────────────────────────────

/** Capture the CSV blob that would have been downloaded. */
function captureDownload() {
	const blobs: Blob[] = [];
	const filenames: string[] = [];

	const origCreate = document.createElement.bind(document);
	document.createElement = ((tag: string, options?: ElementCreationOptions) => {
		const element = origCreate(tag, options);
		if (tag === "a") {
			(element as HTMLAnchorElement).click = vi.fn();
		}
		return element;
	}) as typeof document.createElement;

	const origCreateObjectURL = URL.createObjectURL;
	URL.createObjectURL = (blob: Blob) => {
		blobs.push(blob);
		return "blob:mock-url";
	};

	const origRevokeObjectURL = URL.revokeObjectURL;
	URL.revokeObjectURL = vi.fn();

	const origAppendChild = document.body.appendChild.bind(document.body);
	document.body.appendChild = (node: Node) => {
		if (node instanceof HTMLAnchorElement) {
			filenames.push(node.getAttribute("download") ?? "");
		}
		return origAppendChild(node);
	};

	const origRemoveChild = document.body.removeChild.bind(document.body);
	document.body.removeChild = (node: Node) => {
		try {
			return origRemoveChild(node);
		} catch {
			return node;
		}
	};

	return {
		blobs,
		filenames,
		restore() {
			document.createElement = origCreate;
			URL.createObjectURL = origCreateObjectURL;
			URL.revokeObjectURL = origRevokeObjectURL;
			document.body.appendChild = origAppendChild;
			document.body.removeChild = origRemoveChild;
		},
	};
}

// ─── tests ───────────────────────────────────────────────────────────────────

describe("exportToCSV — basic", () => {
	let restore: () => void;

	beforeEach(() => {
		const cap = captureDownload();
		restore = cap.restore;
	});

	afterEach(() => restore());

	it("returns true and initiates download for valid data", () => {
		const data = [
			{ id: 1, name: "Alice" },
			{ id: 2, name: "Bob" },
		];
		const ok = exportToCSV(data, "test-export");
		expect(ok).toBe(true);
	});

	it("returns false for empty data", () => {
		const ok = exportToCSV([], "empty");
		expect(ok).toBe(false);
	});

	it("uses default headers from first row keys", async () => {
		const cap = captureDownload();
		const data = [{ id: 1, name: "Alice" }];
		exportToCSV(data, "auto-headers");

		// Read the blob text to verify CSV content
		const blob = cap.blobs[0];
		expect(blob).toBeDefined();
		const text = await blob.text();
		expect(text.split("\n")[0].trim()).toBe("id,name");

		cap.restore();
	});

	it("respects explicit headers — only those columns appear", async () => {
		const cap2 = captureDownload();
		const data = [{ id: 1, name: "Alice", secret: "x" }];
		exportToCSV(data, "partial", ["id", "name"]);

		const blob = cap2.blobs[0];
		expect(blob).toBeDefined();
		const text = await blob.text();
		expect(text).toContain("id");
		expect(text).toContain("name");
		expect(text).not.toContain("secret");
		cap2.restore();
	});

	it("applies columnMapping to headers", async () => {
		const cap3 = captureDownload();
		const data = [{ id: 1, name: "Alice" }];
		exportToCSV(data, "mapped", ["id", "name"], {
			id: "ID",
			name: "Full Name",
		});

		const blob = cap3.blobs[0];
		const text = await blob.text();
		expect(text.startsWith("ID,Full Name")).toBe(true);
		cap3.restore();
	});

	it("applies transformFunction before writing rows", async () => {
		const cap4 = captureDownload();
		const data = [{ id: 1, name: "alice" }];
		exportToCSV(data, "transform", ["id", "name"], undefined, (row) => ({
			...row,
			name: row.name.toUpperCase(),
		}));

		const blob = cap4.blobs[0];
		const text = await blob.text();
		expect(text).toContain("ALICE");
		cap4.restore();
	});

	it("escapes commas in cell values with double-quotes", async () => {
		const cap5 = captureDownload();
		const data = [{ id: 1, note: "hello, world" }];
		exportToCSV(data, "escaping", ["id", "note"]);

		const blob = cap5.blobs[0];
		const text = await blob.text();
		expect(text).toContain('"hello, world"');
		cap5.restore();
	});

	it("escapes double-quotes in cell values", async () => {
		const cap6 = captureDownload();
		const data = [{ id: 1, note: 'say "hello"' }];
		exportToCSV(data, "quote-escape", ["id", "note"]);

		const blob = cap6.blobs[0];
		const text = await blob.text();
		expect(text).toContain('"say ""hello"""');
		cap6.restore();
	});

	it("neutralizes CSV-formula-injection prefixes (=, +, -, @, tab, CR)", async () => {
		const cap = captureDownload();
		const data = [
			{ a: "=cmd|' /C calc'!A1", b: "+SUM(1)", c: "-2+3", d: "@SUM(1)", e: "\thidden", f: "\rsneaky" },
		];
		exportToCSV(data, "injection", ["a", "b", "c", "d", "e", "f"]);
		const text = await cap.blobs[0].text();
		// Each dangerous value must be prefixed with a single quote so
		// spreadsheet apps treat it as plain text rather than a formula.
		expect(text).toContain("'=cmd|' /C calc'!A1");
		expect(text).toContain("'+SUM(1)");
		expect(text).toContain("'-2+3");
		expect(text).toContain("'@SUM(1)");
		expect(text).toContain("'\thidden");
		expect(text).toContain("'\rsneaky");
		// And benign values are *not* prefixed:
		const benign = [{ a: "hello", b: "world" }];
		const cap2 = captureDownload();
		exportToCSV(benign, "benign", ["a", "b"]);
		const text2 = await cap2.blobs[0].text();
		expect(text2).toContain("hello,world");
		expect(text2).not.toContain("'hello");
		cap.restore();
		cap2.restore();
	});

	it("renders null/undefined cells as empty strings", async () => {
		const cap7 = captureDownload();
		const data = [{ id: 1, name: null, extra: undefined }] as unknown as Array<
			Record<string, unknown>
		>;
		exportToCSV(data as never, "nulls", ["id", "name", "extra"]);

		const blob = cap7.blobs[0];
		const text = await blob.text();
		// Row should be "1,,"
		expect(text).toContain("1,,");
		cap7.restore();
	});

	it("escapes LF (\\n) in cell values with double-quotes", async () => {
		const cap = captureDownload();
		const data = [{ id: 1, note: "line1\nline2" }];
		exportToCSV(data, "lf", ["id", "note"]);

		const text = await cap.blobs[0].text();
		expect(text).toContain('"line1\nline2"');
		cap.restore();
	});

	it("escapes CR (\\r) in cell values with double-quotes", async () => {
		const cap = captureDownload();
		const data = [{ id: 1, note: "line1\rline2" }];
		exportToCSV(data, "cr", ["id", "note"]);

		const text = await cap.blobs[0].text();
		expect(text).toContain('"line1\rline2"');
		cap.restore();
	});

	it("escapes CRLF (\\r\\n) in cell values with double-quotes", async () => {
		const cap = captureDownload();
		const data = [{ id: 1, note: "line1\r\nline2" }];
		exportToCSV(data, "crlf", ["id", "note"]);

		const text = await cap.blobs[0].text();
		expect(text).toContain('"line1\r\nline2"');
		cap.restore();
	});

	it("escapes newlines in column-mapping header names", async () => {
		const cap = captureDownload();
		const data = [{ id: 1, label: "x" }];
		exportToCSV(
			data,
			"header-newline",
			["id", "label"],
			{ id: "id", label: "label\nwith\nnewline" },
		);

		const text = await cap.blobs[0].text();
		expect(text.startsWith("id,\"label\nwith\nnewline\"\n")).toBe(true);
		cap.restore();
	});

	it("neutralizes formula-injection prefix that bypasses via leading space", async () => {
		const cap = captureDownload();
		const data = [{ formula: " =SUM(1)" }];
		exportToCSV(data, "leading-space", ["formula"]);

		const text = await cap.blobs[0].text();
		// After sanitization, the value must start with a single quote so
		// spreadsheet apps treat it as plain text, not a formula. The original
		// leading whitespace is preserved in the written cell.
		expect(text).toContain("' =SUM(1)");
		cap.restore();
	});

	it("neutralizes formula injection in raw and mapped headers", async () => {
		const raw = captureDownload();
		exportToCSV([{ "=raw": "value" }], "raw-header", ["=raw"]);
		expect(await raw.blobs[0].text()).toBe("'=raw\nvalue\n");

		const mapped = captureDownload();
		exportToCSV(
			[{ safe: "value", other: "value" }],
			"mapped-header",
			["safe", "other"],
			{ safe: "  @mapped", other: "\tformula" },
		);
		const text = await mapped.blobs[0].text();
		expect(text.startsWith("'  @mapped,'\tformula\n")).toBe(true);
		raw.restore();
		mapped.restore();
	});

	it("preserves tab characters within cell values", async () => {
		const cap = captureDownload();
		const data = [{ id: 1, note: "hello\tworld" }];
		exportToCSV(data, "tab", ["id", "note"]);

		const text = await cap.blobs[0].text();
		// The first char is 'h' (not a formula trigger), and tab is not in
		// the RFC 4180 escape rule (only CR/LF/quote/comma are). The tab is
		// preserved verbatim. Sanitize only acts on the leading char.
		expect(text).toContain("hello\tworld");
		// And the row is written as-is (no double-quote wrap):
		expect(text).toContain("1,hello\tworld\n");
		cap.restore();
	});

	it("keeps a multi-line cell as one logical CSV row", async () => {
		const cap = captureDownload();
		const data = [{ id: 1, body: "para one\n\npara two" }];
		exportToCSV(data, "multiline", ["id", "body"]);

		const text = await cap.blobs[0].text();
		// The cell contains embedded \n, so the escape rule wraps the cell
		// in double-quotes. The embedded newlines are preserved verbatim
		// inside the quoted cell — the parser sees ONE logical row.
		expect(text).toContain('"para one\n\npara two"');
		// The header row is followed by a single data row, terminated by a
		// single trailing \n (the only unquoted row separator at the end).
		expect(text).toBe('id,body\n1,"para one\n\npara two"\n');
		cap.restore();
	});
});

describe("createTimezoneExportTransform", () => {
	it("formats UTC timestamps in the supplied timezone", () => {
		const transform = createTimezoneExportTransform("Asia/Kolkata", "en-US");
		const row = transform?.({ createdAt: "2026-01-01T00:00:00Z" });

		expect(row?.createdAt).toContain("5:30:00 AM");
		expect(row?.createdAt).toContain("GMT+5:30");
	});

	it("includes offsets that distinguish repeated daylight-saving local times", () => {
		const transform = createTimezoneExportTransform("America/Los_Angeles", "en-US");
		const row = transform?.({
			beforeFallback: "2026-11-01T08:30:00Z",
			afterFallback: "2026-11-01T09:30:00Z",
		});

		expect(row?.beforeFallback).toContain("GMT-7");
		expect(row?.afterFallback).toContain("GMT-8");
	});

	it("preserves date-only and ordinary string values", () => {
		const transform = createTimezoneExportTransform("Asia/Kolkata", "en-US");
		const row = transform?.({ date: "2026-01-01", name: "Alice" });

		expect(row).toEqual({ date: "2026-01-01", name: "Alice" });
	});

	it("throws before export when the timezone or locale is invalid", () => {
		expect(() => createTimezoneExportTransform("Not/A-Timezone")).toThrow(
			"Invalid export timeZone or locale",
		);
		expect(() => createTimezoneExportTransform("Asia/Kolkata", "not_a_locale")).toThrow(
			"Invalid export timeZone or locale",
		);
	});

	it("runs a custom transform with original timestamps before formatting", () => {
		const rawTimestamp = "2026-01-01T00:00:00Z";
		const transform = createTimezoneExportTransform(
			"Asia/Kolkata",
			"en-US",
			(row) => ({
				...row,
				customTransformSaw: row.createdAt === rawTimestamp ? "raw" : "formatted",
			}),
		);
		const row = transform?.({ createdAt: rawTimestamp });

		expect(row?.customTransformSaw).toBe("raw");
		expect(row?.createdAt).toContain("5:30:00 AM");
	});

	it("formats Date instances returned by a custom transform", () => {
		const transform = createTimezoneExportTransform(
			"Asia/Kolkata",
			"en-US",
			(row) => ({ ...row, createdAt: new Date(String(row.createdAt)) }),
		);
		const row = transform?.({ createdAt: "2026-01-01T00:00:00Z" });

		expect(row?.createdAt).toContain("5:30:00 AM");
		expect(row?.createdAt).toContain("GMT+5:30");
	});

	it("parses offsets written without a colon", () => {
		const transform = createTimezoneExportTransform("UTC", "en-US");
		const row = transform?.({ createdAt: "2026-01-01T05:30:00+0530" });

		expect(row?.createdAt).toContain("12:00:00 AM");
	});

	it("keeps seconds so events within the same minute stay distinct", () => {
		const transform = createTimezoneExportTransform("UTC", "en-US");
		const row = transform?.({
			first: "2026-01-01T00:00:01Z",
			last: "2026-01-01T00:00:59Z",
		});

		expect(row?.first).toContain("12:00:01 AM");
		expect(row?.last).toContain("12:00:59 AM");
	});

	it("preserves impossible calendar dates instead of rolling them over", () => {
		const transform = createTimezoneExportTransform("UTC", "en-US");
		const row = transform?.({ createdAt: "2026-02-30T00:00:00Z" });

		expect(row?.createdAt).toBe("2026-02-30T00:00:00Z");
	});

	it("reports the invalid locale in the error message", () => {
		expect(() => createTimezoneExportTransform("Asia/Kolkata", "not_a_locale")).toThrow(
			"locale=not_a_locale",
		);
	});

	it("returns the custom transform unchanged when no timezone is set", () => {
		const custom = (row: Record<string, unknown>) => row;
		expect(createTimezoneExportTransform(undefined, "en-US", custom)).toBe(custom);
		expect(createTimezoneExportTransform()).toBeUndefined();
	});
});

describe("exportData — csv wrapper", () => {
	let restore: () => void;

	beforeEach(() => {
		const cap = captureDownload();
		restore = cap.restore;
	});

	afterEach(() => restore());

	it("calls onLoadingStart and onLoadingEnd", async () => {
		const data = [{ id: 1, value: "x" }];
		const onStart = vi.fn();
		const onEnd = vi.fn();

		await exportData("csv", async () => data, onStart, onEnd);

		expect(onStart).toHaveBeenCalledOnce();
		expect(onEnd).toHaveBeenCalledOnce();
	});

	it("returns false when getData returns empty array", async () => {
		const result = await exportData("csv", async () => []);
		expect(result).toBe(false);
	});

	it("returns true when getData returns non-empty array", async () => {
		const result = await exportData("csv", async () => [{ id: 1, val: "a" }]);
		expect(result).toBe(true);
	});

	it("calls onLoadingEnd even when getData throws", async () => {
		const onEnd = vi.fn();
		const result = await exportData(
			"csv",
			async () => {
				throw new Error("fetch failed");
			},
			undefined,
			onEnd,
		);
		expect(result).toBe(false);
		expect(onEnd).toHaveBeenCalledOnce();
	});

	it("passes entityName to filename (via blob being created)", async () => {
		const cap8 = captureDownload();
		await exportData("csv", async () => [{ id: 1 }], undefined, undefined, {
			entityName: "orders",
		});
		expect(cap8.filenames[0]).toMatch(/^orders-export-/);
		cap8.restore();
	});

	it("applies timeZone and locale options to timestamps", async () => {
		const cap10 = captureDownload();
		await exportData(
			"csv",
			async () => [{ id: 1, createdAt: "2026-01-01T00:00:00Z" }],
			undefined,
			undefined,
			{ timeZone: "Asia/Kolkata", locale: "en-US" },
		);
		const text = await cap10.blobs[0].text();
		expect(text).toContain("5:30:00 AM");
		expect(text).toContain("GMT+5:30");
		cap10.restore();
	});

	it('uses "items" as default entityName when not provided', async () => {
		const cap9 = captureDownload();
		await exportData("csv", async () => [{ id: 1 }]);
		expect(cap9.filenames[0]).toMatch(/^items-export-/);
		cap9.restore();
	});
});

describe("exportData — excel fallback", () => {
	afterEach(() => {
		vi.resetModules();
		vi.doUnmock("exceljs");
	});

	it("returns false when exceljs is not available", async () => {
		vi.resetModules();
		vi.doMock("exceljs", () => {
			throw new Error("exceljs not found");
		});

		// Re-import the module under test so it picks up the mocked exceljs
		const { exportData: exportDataMocked } = await import(
			"../src/utils/export-utils"
		);

		await expect(
			exportDataMocked("excel", async () => [{ id: 1 }]),
		).resolves.toBe(false);
	});
});

describe("insertCompanionColumns", () => {
	it("keeps companions that share an anchor in their configured order", () => {
		const headers = ["id", "amount", "name"];
		const labels = insertCompanionColumns(headers, [
			{ key: "gst", label: "GST", after: ["amount"] },
			{ key: "cess", label: "Cess", after: ["amount"] },
		]);
		expect(headers).toEqual(["id", "amount", "gst", "cess", "name"]);
		expect(labels).toEqual({ gst: "GST", cess: "Cess" });
	});

	it("skips companions whose anchor is not exported", () => {
		const headers = ["id"];
		const labels = insertCompanionColumns(headers, [
			{ key: "gst", label: "GST", after: ["amount"] },
		]);
		expect(headers).toEqual(["id"]);
		expect(labels).toEqual({});
	});
});
