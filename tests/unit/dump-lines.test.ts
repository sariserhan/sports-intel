import { Readable } from "node:stream";
import { expect, it } from "vitest";
import { dumpLines } from "../../src/db/dump-lines.js";

it("preserves Unicode separators inside COPY fields across byte boundaries", async () => {
  const row = "id\tstory\u2028continued\u2029end\ten";
  const bytes = Buffer.from(row + "\n\n\\.\n");
  const input = Readable.from([...bytes].map(byte => Buffer.from([byte])), { objectMode: false });
  const rows = [];
  for await (const line of dumpLines(input)) rows.push(line);
  expect(rows).toEqual([row, "", "\\."]);
});
