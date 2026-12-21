import { Readable } from "node:stream";
import { expect, it } from "vitest";
import { dumpLines, readCopyRows } from "../../src/db/dump-lines.js";

it("preserves Unicode separators inside COPY fields across byte boundaries", async () => {
  const row = "id\tstory\u2028continued\u2029end\ten";
  const bytes = Buffer.from(row + "\n\n\\.\n");
  const input = Readable.from([...bytes].map(byte => Buffer.from([byte])), { objectMode: false });
  const rows = [];
  for await (const line of dumpLines(input)) rows.push(line);
  expect(rows).toEqual([row, "", "\\."]);
});

it("keeps large COPY records intact in flowing mode and rejects truncated rows", async () => {
  const hash = "a".repeat(64);
  const data = "id\t" + "x".repeat(160000) + "\u2028text\ten";
  const rows = new Map<string, string>();
  await readCopyRows(Readable.from([hash + "\t", data, "\n"]), rows);
  expect(rows.get(hash)).toBe(data);
  await expect(readCopyRows(Readable.from([hash]), rows)).rejects.toThrow("Truncated");
});
